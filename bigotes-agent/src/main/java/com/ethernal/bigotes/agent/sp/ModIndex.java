package com.ethernal.bigotes.agent.sp;

import java.lang.reflect.Method;
import java.nio.file.Path;
import java.util.Collection;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Averigua a qué mod pertenece una clase (un mixin, un listener de evento) preguntándoselo al Fabric Loader por
 * reflexión con el classloader de Knot. Sirve igual con mods en disco que con los que Bigotes sirve desde RAM,
 * porque usa la API del loader ({@code ModContainer.findPath}) y no mira rutas de archivo.
 */
final class ModIndex {
    private static final String UNKNOWN = "";

    private final ClassLoader loader;
    private final ConcurrentHashMap<String, String> cache = new ConcurrentHashMap<>();
    private Method getAllMods;
    private Method getMetadata;
    private Method getId;
    private Method findPath;
    private Object fabricLoader;
    private boolean ready;
    private boolean failed;

    ModIndex(ClassLoader loader) {
        this.loader = loader;
    }

    /** id del mod que contiene la clase, o null si no se pudo determinar. */
    String modOf(String className) {
        String name = canonical(className);
        String hit = cache.get(name);
        if (hit != null) return hit.isEmpty() ? null : hit;
        String id = lookup(name);
        cache.put(name, id == null ? UNKNOWN : id);
        return id;
    }

    /** Lambdas y clases ocultas ("a.B$$Lambda/0x1234") se atribuyen a su clase anfitriona. */
    static String canonical(String className) {
        String n = className.replace('/', '.');
        int i = n.indexOf("$$Lambda");
        if (i > 0) n = n.substring(0, i);
        int s = n.indexOf('/');
        if (s > 0) n = n.substring(0, s);
        return n;
    }

    private synchronized String lookup(String name) {
        if (!ensureReady()) return null;
        String resource = name.replace('.', '/') + ".class";
        try {
            Collection<?> mods = (Collection<?>) getAllMods.invoke(fabricLoader);
            for (Object mod : mods) {
                Optional<?> p = (Optional<?>) findPath.invoke(mod, resource);
                if (p.isPresent()) {
                    Object meta = getMetadata.invoke(mod);
                    return (String) getId.invoke(meta);
                }
            }
        } catch (Throwable t) {
            SpLog.log("ModIndex: error buscando " + name + ": " + t);
        }
        return null;
    }

    private boolean ensureReady() {
        if (ready) return true;
        if (failed) return false;
        try {
            Class<?> fl = Class.forName("net.fabricmc.loader.api.FabricLoader", false, loader);
            fabricLoader = fl.getMethod("getInstance").invoke(null);
            getAllMods = fl.getMethod("getAllMods");
            Class<?> container = Class.forName("net.fabricmc.loader.api.ModContainer", false, loader);
            getMetadata = container.getMethod("getMetadata");
            findPath = container.getMethod("findPath", String.class);
            Class<?> metadata = Class.forName("net.fabricmc.loader.api.metadata.ModMetadata", false, loader);
            getId = metadata.getMethod("getId");
            ready = true;
        } catch (Throwable t) {
            failed = true;
            SpLog.log("ModIndex: el Fabric Loader no está disponible por reflexión: " + t);
        }
        return ready;
    }
}
