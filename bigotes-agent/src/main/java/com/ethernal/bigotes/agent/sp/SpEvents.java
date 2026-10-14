package com.ethernal.bigotes.agent.sp;

import java.lang.reflect.Array;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;

/**
 * Filtrado de los listeners de eventos de Fabric API pertenecientes a mods apagados. {@link EventPatch} hace que
 * cada {@code ArrayBackedEvent} construya, además de su invoker normal, uno alternativo SIN esos listeners, y que
 * {@code Event.invoker()} elija uno u otro según {@link SpGuard#vanilla()}.
 */
public final class SpEvents {
    private static volatile KeepList keep;
    private static volatile ModIndex index;

    private SpEvents() {}

    static void configure(KeepList k) {
        keep = k;
    }

    /** Fragmentos del nombre de la interfaz de callback de los eventos de ciclo de vida/estado de Fabric API. */
    private static final String[] STATE_EVENTS = {
            "ServerLifecycleEvents", "ClientLifecycleEvents", "CommonLifecycleEvents",
            "ServerWorldEvents", "ServerChunkEvents", "ClientChunkEvents",
            "ServerEntityEvents", "ClientEntityEvents", "ServerBlockEntityEvents", "ClientBlockEntityEvents",
            "ConnectionEvents", "CommandRegistrationCallback",
            "ServerPlayerEvents$CopyFrom", "ServerPlayerEvents$AfterRespawn", "ServerPlayerEvents$Join", "ServerPlayerEvents$Leave",
            "ItemGroupEvents", ".resource."};

    static boolean isStateEvent(String callbackInterface) {
        for (String f : STATE_EVENTS) {
            if (callbackInterface.contains(f)) return true;
        }
        return false;
    }

    /**
     * Invoker alternativo de un evento de ciclo de vida/estado: solo se usa en el modo estricto (mundo local armado desde
     * el principio con los datos de mods fuera), nunca en el modo normal.
     */
    public static final class Strict {
        final Object invoker;

        Strict(Object invoker) {
            this.invoker = invoker;
        }
    }

    /** Lo que devuelve {@code Event.invoker()}: el alternativo si estamos en modo singleplayer apagado y existe. */
    public static Object pick(Object normal, Object filtered) {
        if (filtered == null) return normal;
        if (filtered instanceof Strict) return SpGuard.strict() ? ((Strict) filtered).invoker : normal;
        return SpGuard.vanilla() ? filtered : normal;
    }

    /**
     * Invoker alternativo sin los listeners de mods apagados, o null si no hay nada que quitar (el normal vale).
     * Se llama desde {@code ArrayBackedEvent.update()} cada vez que cambian los listeners.
     */
    public static Object filtered(Function<Object[], Object> invokerFactory, Object[] handlers) {
        try {
            KeepList k = keep;
            if (k == null || handlers == null || handlers.length == 0) return null;
            ModIndex idx = index;
            if (idx == null) {
                ClassLoader cl = handlers[0].getClass().getClassLoader();
                if (cl == null) return null;
                synchronized (SpEvents.class) {
                    if (index == null) index = new ModIndex(cl);
                    idx = index;
                }
            }
            // Eventos de ciclo de vida y estado: solo se apagan en el modo estricto. Un mod que guarda aquí su estado (el
            // servidor, sus comandos, sus datos) lo necesita mientras el juego siga llamando a su otro código; en el modo
            // estricto TODO el mod está apagado desde antes de cargar el mundo, así que no hay nada a medias.
            boolean state = isStateEvent(handlers.getClass().getComponentType().getName());
            List<Object> kept = new ArrayList<>(handlers.length);
            boolean dropped = false;
            for (Object h : handlers) {
                if (k.isKept(idx.modOf(h.getClass().getName()))) kept.add(h);
                else dropped = true;
            }
            if (!dropped) return null;
            Object[] arr = (Object[]) Array.newInstance(handlers.getClass().getComponentType(), kept.size());
            kept.toArray(arr);
            Object alt = invokerFactory.apply(arr);
            return state ? new Strict(alt) : alt;
        } catch (Throwable t) {
            SpLog.log("SpEvents.filtered falló: " + t);
            return null;
        }
    }
}
