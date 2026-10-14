package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.*;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;

class CapeLookupTest {
    private static final String U = "a".repeat(32);
    private static final Executor DIRECT = Runnable::run;

    private final AtomicLong now = new AtomicLong(1_000_000_000L);
    private final AtomicInteger calls = new AtomicInteger();
    private final Deque<CapeApi.Result> script = new ArrayDeque<>();

    private static CapeInfo cape(String tag) {
        return CapeInfo.validated("cape1", "s", "n", "a".repeat(64), "https://cdn.example/texture-" + tag + ".png");
    }

    private CapeLookup lookup() {
        return new CapeLookup(uuid -> { calls.incrementAndGet(); return script.removeFirst(); }, now::get, DIRECT);
    }

    @Test
    void hasCapeIsCachedForTwoMinutes() {
        script.add(CapeApi.Result.hasCape(cape("one")));
        CapeLookup l = lookup();
        assertEquals(cape("one"), l.resolve(U).orElseThrow());
        now.addAndGet(CapeLookup.HAS_CAPE_TTL - 1);
        assertEquals(cape("one"), l.resolve(U).orElseThrow());
        assertEquals(1, calls.get());
        script.add(CapeApi.Result.hasCape(cape("two")));
        now.addAndGet(2);
        assertEquals(cape("two"), l.resolve(U).orElseThrow());
        assertEquals(2, calls.get());
    }

    @Test
    void noCapeIsCachedForFiveMinutes() {
        script.add(CapeApi.Result.noCape());
        CapeLookup l = lookup();
        assertTrue(l.resolve(U).isEmpty());
        now.addAndGet(CapeLookup.NO_CAPE_TTL - 1);
        assertTrue(l.resolve(U).isEmpty());
        assertEquals(1, calls.get());
        script.add(CapeApi.Result.hasCape(cape("new")));
        now.addAndGet(2);
        assertEquals(cape("new"), l.resolve(U).orElseThrow());
    }

    @Test
    void errorKeepsTheOldCapeAndRetriesAfterThreeSeconds() {
        script.add(CapeApi.Result.hasCape(cape("old")));
        CapeLookup l = lookup();
        l.resolve(U);
        now.addAndGet(CapeLookup.HAS_CAPE_TTL + 1);            // caducó
        script.add(CapeApi.Result.error());
        assertEquals(cape("old"), l.resolve(U).orElseThrow());  // el error NO borra la capa
        assertEquals(2, calls.get());
        assertEquals(cape("old"), l.resolve(U).orElseThrow());  // dentro de los 3 s: sin nueva consulta
        assertEquals(2, calls.get());
        now.addAndGet(CapeLookup.ERROR_TTL + 1);
        script.add(CapeApi.Result.noCape());
        assertTrue(l.resolve(U).isEmpty());                     // ahora sí: el servidor dice que no hay
        assertEquals(3, calls.get());
    }

    @Test
    void errorWithoutPreviousCapeIsNoCapeForThreeSeconds() {
        script.add(CapeApi.Result.error());
        CapeLookup l = lookup();
        assertTrue(l.resolve(U).isEmpty());
        assertTrue(l.resolve(U).isEmpty());
        assertEquals(1, calls.get());
    }

    @Test
    void fetcherExceptionIsTreatedAsError() {
        CapeLookup l = new CapeLookup(uuid -> { throw new IllegalStateException("boom"); }, now::get, DIRECT);
        assertTrue(l.resolve(U).isEmpty());
    }

    @Test
    void concurrentResolvesShareOneFetch() throws Exception {
        CountDownLatch inFetch = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        AtomicInteger fetches = new AtomicInteger();
        CapeLookup l = new CapeLookup(uuid -> {
            fetches.incrementAndGet();
            inFetch.countDown();
            try { release.await(5, TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            return CapeApi.Result.hasCape(cape("shared"));
        }, now::get, DIRECT);

        CapeInfo[] out = new CapeInfo[2];
        Thread t1 = new Thread(() -> out[0] = l.resolve(U).orElse(null));
        Thread t2 = new Thread(() -> out[1] = l.resolve(U).orElse(null));
        t1.start();
        assertTrue(inFetch.await(5, TimeUnit.SECONDS));
        t2.start();
        Thread.sleep(150);            // t2 ya debe estar esperando al mismo fetch
        release.countDown();
        t1.join(5000);
        t2.join(5000);
        assertEquals(1, fetches.get());
        assertEquals(cape("shared"), out[0]);
        assertEquals(cape("shared"), out[1]);
    }

    @Test
    void peekAndRefreshNeverBlocksAndFillsTheCacheInBackground() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        Deque<Runnable> pending = new ArrayDeque<>();
        CapeLookup l = new CapeLookup(uuid -> {
            try { release.await(5, TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            return CapeApi.Result.hasCape(cape("bg"));
        }, now::get, pending::add);

        long t0 = System.nanoTime();
        assertTrue(l.peekAndRefresh(U).isEmpty());                       // sin caché: vacío, ya
        assertTrue(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t0) < 500);
        assertEquals(1, pending.size());                                  // y la consulta quedó encolada
        l.peekAndRefresh(U);
        assertEquals(1, pending.size(), "no se encola una segunda consulta para el mismo UUID");

        release.countDown();
        pending.removeFirst().run();                                      // el ejecutor de fondo corre
        assertEquals(cape("bg"), l.peekAndRefresh(U).orElseThrow());
    }

    // ---- TTL: valores absolutos (los tests de arriba se miden contra la propia constante y no verían un TTL a 0) ----

    @Test
    void ttlsAreExactlyTheDocumentedOnes() {
        assertEquals(TimeUnit.SECONDS.toNanos(15), CapeLookup.HAS_CAPE_TTL);
        assertEquals(TimeUnit.SECONDS.toNanos(15), CapeLookup.NO_CAPE_TTL);
        assertEquals(TimeUnit.SECONDS.toNanos(3), CapeLookup.ERROR_TTL);
    }

    @Test
    void cacheDurationsAreMeasuredInAbsoluteTime() {
        // sin usar las constantes: con un TTL a 0 cada carga de skin de un jugador sin capa (la mayoría) golpearía la API
        script.add(CapeApi.Result.noCape());
        CapeLookup l = lookup();
        l.resolve(U);
        now.addAndGet(TimeUnit.SECONDS.toNanos(10));
        l.resolve(U);
        assertEquals(1, calls.get(), "sin capa sigue en caché a los 10 s");

        script.add(CapeApi.Result.hasCape(cape("a")));
        now.addAndGet(TimeUnit.SECONDS.toNanos(5) + 1);      // 15 s + 1 ns: caducó
        l.resolve(U);
        assertEquals(2, calls.get());
        now.addAndGet(TimeUnit.SECONDS.toNanos(10));          // 10 s: aún en caché
        l.resolve(U);
        assertEquals(2, calls.get(), "con capa sigue en caché a los 10 s");
        now.addAndGet(TimeUnit.SECONDS.toNanos(5) + 1);      // 15 s desde la consulta: caducó otra vez
        script.add(CapeApi.Result.noCape());
        l.resolve(U);
        assertEquals(3, calls.get(), "y la capa nueva o la ausencia de capa se nota a los 15 s");
    }

    // ---- espera acotada al unirse a una consulta en vuelo ----

    @Test
    void waiterJoiningAnInFlightFetchGivesUpAfterTheMergeWait() throws Exception {
        CountDownLatch inFetch = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CapeLookup l = new CapeLookup(uuid -> {
            inFetch.countDown();
            try { release.await(10, TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            return CapeApi.Result.hasCape(cape("slow"));
        }, now::get, DIRECT, 100, TimeUnit.MILLISECONDS.toNanos(300));

        Thread owner = new Thread(() -> l.resolve(U));
        owner.setDaemon(true);
        owner.start();
        assertTrue(inFetch.await(5, TimeUnit.SECONDS));

        long t0 = System.nanoTime();
        assertTrue(l.resolve(U).isEmpty(), "quien se une y no recibe respuesta a tiempo cuenta como error, sin excepción");
        long ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t0);
        assertTrue(ms < 3_000, "la espera no puede ser indefinida (tardó " + ms + " ms)");

        release.countDown();
        owner.join(5_000);
        assertEquals(cape("slow"), l.resolve(U).orElseThrow(), "cuando el dueño de la consulta termina, la capa queda en caché");
    }

    @Test
    void theDefaultMergeWaitCoversTheApiDeadline() {
        assertTrue(CapeLookup.MERGE_WAIT_NANOS > TimeUnit.MILLISECONDS.toNanos(CapeApi.TOTAL_TIMEOUT_MS),
            "un waiter no debe rendirse antes de que pueda terminar la consulta del dueño");
    }

    // ---- crecimiento acotado: los UUID los controla el servidor al que se conecta el jugador ----

    private CapeLookup lookupWithCacheLimit(int max) {
        return new CapeLookup(uuid -> { calls.incrementAndGet(); return CapeApi.Result.noCape(); }, now::get, DIRECT, max, TimeUnit.SECONDS.toNanos(5));
    }

    private static String uuid(int i) {
        return String.format("%032x", i);
    }

    @Test
    void cacheIsAnLruWithAFixedLimit() {
        CapeLookup l = lookupWithCacheLimit(100);
        for (int i = 0; i < 150; i++) l.resolve(uuid(i));
        assertEquals(100, l.cacheSize());
        assertEquals(150, calls.get());

        l.resolve(uuid(149));                    // el más reciente sigue en caché
        assertEquals(150, calls.get());
        l.resolve(uuid(0));                      // el más antiguo fue expulsado: se vuelve a consultar
        assertEquals(151, calls.get());
    }

    @Test
    void cacheKeepsTheEntriesThatAreUsedOften() {
        CapeLookup l = lookupWithCacheLimit(100);
        l.resolve(uuid(0));
        for (int i = 1; i < 300; i++) {
            l.resolve(uuid(i));
            l.resolve(uuid(0));                  // el jugador de siempre se consulta en cada carga: LRU por acceso
        }
        int before = calls.get();
        l.resolve(uuid(0));
        assertEquals(before, calls.get(), "una entrada muy usada no debe salir de la caché");
    }

    @Test
    void defaultCacheIsBounded() {
        CapeLookup l = new CapeLookup(uuid -> CapeApi.Result.noCape(), now::get, DIRECT);
        for (int i = 0; i < 10_000; i++) l.resolve(uuid(i));
        assertTrue(l.cacheSize() < 10_000, "la caché por defecto no puede crecer sin límite (tiene " + l.cacheSize() + ")");
        assertTrue(l.cacheSize() >= 1_000, "pero tampoco ser minúscula (tiene " + l.cacheSize() + ")");
    }

    private static long lookupThreads() {
        return Thread.getAllStackTraces().keySet().stream()
            .filter(t -> t.getName().startsWith("ethernal-cape-lookup") && t.isAlive()).count();
    }

    @Test
    void defaultBackgroundExecutorIsABoundedDaemonPool() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        AtomicInteger started = new AtomicInteger();
        java.util.Map<String, AtomicInteger> perUuid = new java.util.concurrent.ConcurrentHashMap<>();
        CapeLookup l = new CapeLookup(uuid -> {
            started.incrementAndGet();
            perUuid.computeIfAbsent(uuid, k -> new AtomicInteger()).incrementAndGet();
            try { release.await(15, TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            return CapeApi.Result.noCape();
        });

        // hilos de consulta que ya hubiera de otras pruebas (el pool los mantiene 30 s en reposo)
        long threadsBefore = lookupThreads();
        long t0 = System.nanoTime();
        for (int i = 0; i < 1_500; i++) l.peekAndRefresh(uuid(i));
        long ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t0);
        assertTrue(ms < 5_000, "peekAndRefresh no puede bloquear aunque el pool esté saturado (tardó " + ms + " ms)");

        Thread.sleep(300);                                   // que arranquen los hilos del pool
        assertTrue(started.get() >= 1, "debe haberse lanzado alguna consulta en segundo plano");
        assertTrue(started.get() <= 4, "consultas concurrentes: " + started.get() + " (el pool tiene como máximo 4 hilos)");
        assertTrue(lookupThreads() - threadsBefore <= 4, "hilos de consulta nuevos: " + (lookupThreads() - threadsBefore));
        assertTrue(Thread.getAllStackTraces().keySet().stream()
            .filter(t -> t.getName().startsWith("ethernal-cape-lookup")).allMatch(Thread::isDaemon), "deben ser daemon");

        release.countDown();
        // lo que cupo en pool + cola (4 + 64) se consulta; el resto se descartó sin consultar
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline && started.get() < 68) Thread.sleep(20);
        Thread.sleep(300);
        assertTrue(started.get() <= 100, "consultas lanzadas: " + started.get() + " de 1500 UUID distintos (debe estar acotado)");

        // un UUID que se descartó por la cola llena no queda "en refresco" para siempre: se puede volver a pedir
        String dropped = null;
        for (int i = 0; i < 1_500 && dropped == null; i++) if (!perUuid.containsKey(uuid(i))) dropped = uuid(i);
        assertNotNull(dropped);
        long retryDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (!perUuid.containsKey(dropped) && System.nanoTime() < retryDeadline) {
            l.peekAndRefresh(dropped);
            Thread.sleep(20);
        }
        assertTrue(perUuid.containsKey(dropped), "el UUID descartado debe poder reintentarse");
    }

    @Test
    void anErrorWhileSchedulingTheBackgroundFetchDoesNotLeaveTheUuidStuck() {
        // p. ej. OutOfMemoryError "unable to create native thread" al arrancar el hilo: es un Error, no una RuntimeException
        java.util.concurrent.atomic.AtomicBoolean failing = new java.util.concurrent.atomic.AtomicBoolean(true);
        CapeLookup l = new CapeLookup(uuid -> { calls.incrementAndGet(); return CapeApi.Result.hasCape(cape("later")); }, now::get, r -> {
            if (failing.get()) throw new OutOfMemoryError("unable to create native thread");
            r.run();
        });

        try {
            assertTrue(l.peekAndRefresh(U).isEmpty());
        } catch (Throwable propagated) {
            // se captura aquí a propósito: JUnit trata un OutOfMemoryError que escapa del test como irrecuperable y aborta
            // toda la ejecución en lugar de marcar este test en rojo
            fail("peekAndRefresh no debe propagar el error del ejecutor: " + propagated);
        }
        assertEquals(0, calls.get());

        failing.set(false);
        l.peekAndRefresh(U);
        assertEquals(1, calls.get(), "el UUID no debe quedar marcado como 'en refresco' para siempre");
        assertEquals(cape("later"), l.peekAndRefresh(U).orElseThrow());
    }
}
