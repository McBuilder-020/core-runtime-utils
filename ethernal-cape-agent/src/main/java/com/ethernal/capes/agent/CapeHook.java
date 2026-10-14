package com.ethernal.capes.agent;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Puntos de entrada que el bytecode parcheado de authlib invoca justo antes de devolver.
 * Invariante: nunca lanza y ante cualquier fallo devuelve el resultado ORIGINAL.
 * Público porque lo referencian clases de authlib de otro classloader.
 */
public final class CapeHook {
    private static final int LOG_FIRST = 20;
    private static final AtomicInteger LOGGED = new AtomicInteger();
    private static final AtomicBoolean FAILED_ONCE = new AtomicBoolean();
    private static final AtomicLong lastStamp = new AtomicLong(Long.MIN_VALUE);

    private static volatile Path statePath;
    private static volatile long stateMtime = Long.MIN_VALUE;
    private static volatile CapeState state = CapeState.empty();
    private static volatile CapeLookup lookup;
    /** Cuándo arrancó este juego: Minecraft pide el perfil a Mojang justo después. */
    private static volatile long gameStartedAt = System.currentTimeMillis();

    private CapeHook() {}

    static void init(Path path, CapeLookup l) {
        init(path, l, System.currentTimeMillis());
    }

    static void init(Path path, CapeLookup l, long startedAtMillis) {
        gameStartedAt = startedAtMillis;
        statePath = path;
        stateMtime = Long.MIN_VALUE;
        state = CapeState.empty();
        lookup = l;
        LOGGED.set(0);
        FAILED_ONCE.set(false);
        lastStamp.set(Long.MIN_VALUE);
        refreshState();
    }

    /** Estado del launcher; se relee si el fichero cambió (un stat por llamada). */
    static CapeState currentState() {
        refreshState();
        return state;
    }

    private static void refreshState() {
        Path p = statePath;
        if (p == null) return;
        long m;
        try {
            m = Files.exists(p) ? Files.getLastModifiedTime(p).toMillis() : -1L;
        } catch (IOException | RuntimeException e) {
            return;
        }
        if (m == stateMtime) return;
        synchronized (CapeHook.class) {
            if (m == stateMtime) return;
            state = CapeState.load(p);
            stateMtime = m;
        }
    }

    /**
     * authlib ≥ 6.x: se invoca antes de cada ARETURN de getPackedTextures(GameProfile).
     *
     * El juego guarda el resultado de unpackTextures en una caché de 15 s cuya clave es (UUID, esta propiedad). Si el
     * launcher cambia la capa y reentras al mundo antes de esos 15 s, la clave es la misma, el juego no vuelve a
     * llamar a unpackTextures y se queda con la capa anterior. Para el dueño se devuelve una copia con el nombre
     * marcado con el instante del último cambio del fichero de estado: mientras no cambie, la clave es estable y la
     * caché funciona igual; cuando cambia, la clave es otra y se vuelve a resolver (y a pasar por el hook).
     */
    public static Object rewritePacked(Object result, Object gameProfile) {
        try {
            if (result == null || gameProfile == null) return result;
            String uuid = AuthlibBridge.profileIdFromGameProfile(gameProfile);
            CapeState s = currentState();
            long stamp = stateMtime;
            if (uuid == null || !uuid.equals(s.ownerUuid()) || stamp < 0) return result;
            Object marked = AuthlibBridge.withNameSuffix(result, "@ethernal-" + stamp);
            if (marked == null) return result;
            if (lastStamp.getAndSet(stamp) != stamp) AgentLog.info("estado del launcher cambiado: se refresca la capa del dueño uuid=" + uuid);
            return marked;
        } catch (Throwable t) {
            return failed(t, result);
        }
    }

    /** authlib ≥ 6.x: se invoca antes de cada ARETURN de unpackTextures(Property). */
    public static Object rewriteTextures(Object result, Object property) {
        try {
            return rewrite(result, property, property == null ? null : AuthlibBridge.profileIdFromProperty(property));
        } catch (Throwable t) {
            return failed(t, result);
        }
    }

    /** authlib ≤ 5.x: se invoca antes de cada ARETURN de getTextures(GameProfile, boolean). */
    public static Object rewriteMap(Object result, Object gameProfile) {
        try {
            return rewrite(result, gameProfile, gameProfile == null ? null : AuthlibBridge.profileIdFromGameProfile(gameProfile));
        } catch (Throwable t) {
            return failed(t, result);
        }
    }

    private static Object failed(Throwable t, Object original) {
        if (FAILED_ONCE.compareAndSet(false, true)) {
            AgentLog.error("el hook falló; se devuelve el resultado original (no se repite este aviso)", t);
        }
        return original;
    }

    private static Object rewrite(Object result, Object authlibObject, String uuid) throws ReflectiveOperationException {
        CapeLookup l = lookup;
        if (result == null || authlibObject == null || uuid == null || l == null) return result;
        MojangChoice official = officialChoiceFor(uuid);
        if (official != null) {
            ClassLoader loader = authlibObject.getClass().getClassLoader();
            Object out = official.mode() == MojangChoice.Mode.CAPE
                ? AuthlibBridge.withCape(result, official.url(), loader)
                : AuthlibBridge.withoutCape(result, loader);
            if (out != result && LOGGED.getAndIncrement() < LOG_FIRST) {
                AgentLog.info("capa oficial del launcher uuid=" + uuid
                    + (official.mode() == MojangChoice.Mode.CAPE ? " url=" + official.url() : " sin capa"));
            }
            return out;
        }
        CapeInfo cape = capeFor(uuid, l);
        if (cape == null) return result;
        Object out = AuthlibBridge.withCape(result, cape.publicUrl(), authlibObject.getClass().getClassLoader());
        if (out != result && LOGGED.getAndIncrement() < LOG_FIRST) {
            AgentLog.info("capa aplicada uuid=" + uuid + " url=" + cape.publicUrl());
        }
        // La URL del primer frame ya quedo fijada arriba (AuthlibBridge.withCape) -- si esto
        // falla por cualquier motivo, el jugador se queda viendo ese primer frame fijo, igual
        // que una capa estatica. Nunca bloquea ni rompe el resultado ya resuelto.
        if (cape.isAnimated()) {
            CapeAnimator.ensureAnimating(authlibObject.getClass().getClassLoader(), cape);
        }
        return out;
    }

    /**
     * Capa oficial que el launcher fijó para el dueño, o null si no manda: otro jugador, hay una capa de
     * Ethernal equipada (esa gana), el launcher no opina, o el cambio es anterior al perfil que el juego
     * pidió a Mojang al arrancar (ese perfil ya lo refleja). Nunca usa la red.
     */
    static MojangChoice officialChoiceFor(String uuid) {
        CapeState s = currentState();
        if (!uuid.equals(s.ownerUuid()) || s.equippedCape() != null) return null;
        MojangChoice m = s.mojangChoice();
        return m != null && m.appliesTo(gameStartedAt) ? m : null;
    }

    static CapeInfo capeFor(String uuid, CapeLookup l) {
        CapeState s = currentState();
        if (uuid.equals(s.ownerUuid()) && s.equippedCape() != null) return s.equippedCape();
        return (isRenderThread() ? l.peekAndRefresh(uuid) : l.resolve(uuid)).orElse(null);
    }

    static boolean isRenderThread() {
        String n = Thread.currentThread().getName();
        return "Render thread".equals(n) || "Client thread".equals(n);
    }
}
