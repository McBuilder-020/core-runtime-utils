package com.ethernal.capes.agent;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executor;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import java.util.function.LongSupplier;

/**
 * Caché de capas por UUID: con capa 15 s, sin capa 15 s, error 3 s conservando la capa anterior. Una sola
 * consulta en vuelo por UUID.
 *
 * Los 15 s no son casuales: es lo que Minecraft guarda la skin ya resuelta de un jugador (SkinManager,
 * expireAfterAccess 15 s). Con más tiempo que eso, este agente tardaba más en enterarse que el propio juego. Antes
 * eran 2 min y 5 min, y un jugador que equipaba una capa Ethernal seguía viéndose con su capa de Mojang durante
 * minutos aunque saliera y entrara. Solo se consulta cuando el juego carga la skin de un jugador (al entrar), no por
 * fotograma, y el servidor responde con una sola SELECT: no hay límite que esto pueda tocar.
 *
 * Los UUID que llegan aquí los controla, en última instancia, el servidor al que se conecta el jugador (el
 * {@code profileId} del perfil), así que todo lo que crece con ellos está acotado: la caché es un LRU de
 * {@value #MAX_CACHE_ENTRIES} entradas y las consultas en segundo plano salen de un pool de
 * {@value #BACKGROUND_THREADS} hilos con una cola de {@value #BACKGROUND_QUEUE}; lo que no cabe se descarta en silencio
 * (se reintentará la próxima vez que se pida esa capa).
 */
final class CapeLookup {
    static final long HAS_CAPE_TTL = TimeUnit.SECONDS.toNanos(15);
    static final long NO_CAPE_TTL = TimeUnit.SECONDS.toNanos(15);
    static final long ERROR_TTL = TimeUnit.SECONDS.toNanos(3);

    static final int MAX_CACHE_ENTRIES = 4096;
    static final int BACKGROUND_THREADS = 4;
    static final int BACKGROUND_QUEUE = 64;
    /**
     * Cuánto espera como máximo quien se une a una consulta ya en vuelo: el plazo de la consulta (10 s) más un
     * timeout de lectura (8 s) de margen, véase {@link CapeApi}.
     */
    static final long MERGE_WAIT_NANOS = TimeUnit.SECONDS.toNanos(20);

    /** cape == null significa "sin capa". */
    private record Entry(CapeInfo cape, long expiresAt) {}

    private final Function<String, CapeApi.Result> fetcher;
    private final LongSupplier clock;
    private final Executor background;
    private final long mergeWaitNanos;
    private final Map<String, Entry> cache;
    private final ConcurrentHashMap<String, CompletableFuture<CapeApi.Result>> inFlight = new ConcurrentHashMap<>();
    private final Set<String> refreshing = ConcurrentHashMap.newKeySet();

    CapeLookup(Function<String, CapeApi.Result> fetcher) {
        this(fetcher, System::nanoTime, boundedBackgroundPool());
    }

    CapeLookup(Function<String, CapeApi.Result> fetcher, LongSupplier clock, Executor background) {
        this(fetcher, clock, background, MAX_CACHE_ENTRIES, MERGE_WAIT_NANOS);
    }

    CapeLookup(Function<String, CapeApi.Result> fetcher, LongSupplier clock, Executor background,
               int maxCacheEntries, long mergeWaitNanos) {
        this.fetcher = fetcher;
        this.clock = clock;
        this.background = background;
        this.mergeWaitNanos = mergeWaitNanos;
        // LRU por acceso: lo que se consulta a menudo (los jugadores de la partida) no se expulsa
        this.cache = Collections.synchronizedMap(new LinkedHashMap<String, CapeLookup.Entry>(256, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, CapeLookup.Entry> eldest) {
                return size() > maxCacheEntries;
            }
        });
    }

    /** Pool daemon de hilos acotado; al no caber en la cola rechaza (RejectedExecutionException). */
    private static Executor boundedBackgroundPool() {
        AtomicInteger n = new AtomicInteger();
        ThreadPoolExecutor pool = new ThreadPoolExecutor(BACKGROUND_THREADS, BACKGROUND_THREADS, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(BACKGROUND_QUEUE), r -> {
                Thread t = new Thread(r, "ethernal-cape-lookup-" + n.incrementAndGet());
                t.setDaemon(true);
                return t;
            }, new ThreadPoolExecutor.AbortPolicy());
        pool.allowCoreThreadTimeOut(true);
        return pool;
    }

    /** Entradas en caché (las pruebas comprueban que está acotada). */
    int cacheSize() {
        return cache.size();
    }

    /** Bloquea hasta tener resultado. NO llamar desde el hilo de render. */
    Optional<CapeInfo> resolve(String uuid) {
        Entry e = cache.get(uuid);
        if (e != null && clock.getAsLong() - e.expiresAt < 0) return Optional.ofNullable(e.cape);
        return Optional.ofNullable(store(uuid, fetchMerged(uuid)).cape);
    }

    /** Nunca bloquea: devuelve lo cacheado (aunque haya caducado) y refresca en segundo plano. */
    Optional<CapeInfo> peekAndRefresh(String uuid) {
        Entry e = cache.get(uuid);
        boolean fresh = e != null && clock.getAsLong() - e.expiresAt < 0;
        // refreshing se marca al ENCOLAR (inFlight solo existe cuando el hilo de fondo ya arrancó): así
        // dos llamadas seguidas no programan dos tareas para el mismo UUID.
        if (!fresh && refreshing.add(uuid)) {
            try {
                background.execute(() -> {
                    try {
                        resolve(uuid);
                    } finally {
                        refreshing.remove(uuid);
                    }
                });
            } catch (Throwable t) {
                // cola llena, o ni siquiera se pudo crear el hilo (OutOfMemoryError "unable to create native
                // thread"): se devuelve lo que haya y el UUID queda libre para reintentarlo más tarde
                refreshing.remove(uuid);
            }
        }
        return Optional.ofNullable(e == null ? null : e.cape);
    }

    private CapeApi.Result fetchMerged(String uuid) {
        CompletableFuture<CapeApi.Result> mine = new CompletableFuture<>();
        CompletableFuture<CapeApi.Result> existing = inFlight.putIfAbsent(uuid, mine);
        if (existing != null) return awaitMerged(existing);
        try {
            CapeApi.Result r = fetcher.apply(uuid);
            if (r == null) r = CapeApi.Result.error();
            mine.complete(r);
            return r;
        } catch (Throwable t) {
            CapeApi.Result r = CapeApi.Result.error();
            mine.complete(r);
            return r;
        } finally {
            inFlight.remove(uuid, mine);
        }
    }

    /** Espera acotada a la consulta de otro hilo; si no llega a tiempo cuenta como ERROR (se reintentará). */
    private CapeApi.Result awaitMerged(CompletableFuture<CapeApi.Result> existing) {
        try {
            CapeApi.Result r = existing.get(mergeWaitNanos, TimeUnit.NANOSECONDS);
            return r == null ? CapeApi.Result.error() : r;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return CapeApi.Result.error();
        } catch (TimeoutException | ExecutionException | RuntimeException e) {
            return CapeApi.Result.error();
        }
    }

    private Entry store(String uuid, CapeApi.Result r) {
        long now = clock.getAsLong();
        Entry previous = cache.get(uuid);
        Entry next;
        switch (r.status()) {
            case HAS_CAPE: next = new Entry(r.cape(), now + HAS_CAPE_TTL); break;
            case NO_CAPE: next = new Entry(null, now + NO_CAPE_TTL); break;
            default: next = new Entry(previous == null ? null : previous.cape(), now + ERROR_TTL); break;
        }
        cache.put(uuid, next);
        return next;
    }
}
