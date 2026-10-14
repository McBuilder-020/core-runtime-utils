package com.ethernal.bigotes.agent.sp;

import java.lang.instrument.ClassFileTransformer;
import java.security.ProtectionDomain;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Transformador del control de singleplayer. Se ejecuta sobre los bytes FINALES de cada clase (ya con los
 * mixins aplicados por Knot), así que ve exactamente lo que va a cargar la JVM:
 *  - la clase cliente de Minecraft: se enganchan arranque/cierre de mundo local y cambio de pantalla;
 *  - cualquier clase con handlers de Mixin fusionados: se neutralizan, en modo singleplayer, los de mods apagados.
 * Nunca lanza: ante cualquier fallo devuelve null y la clase se carga tal cual.
 */
final class SpTransformer implements ClassFileTransformer {
    private final McTable table;
    private final KeepList keep;
    private volatile ModIndex index;
    private final java.util.Set<String> unknownMixins = java.util.concurrent.ConcurrentHashMap.newKeySet();

    private final AtomicInteger gatedHandlers = new AtomicInteger();
    private final AtomicInteger keptHandlers = new AtomicInteger();
    private final AtomicInteger classesGated = new AtomicInteger();
    private final AtomicInteger unsupported = new AtomicInteger();
    private final java.util.concurrent.atomic.AtomicLong nanos = new java.util.concurrent.atomic.AtomicLong();
    private final AtomicInteger seen = new AtomicInteger();
    private final AtomicInteger parsed = new AtomicInteger();

    /** Qué partes soporta la versión (ver McTable): los puntos de enganche de las demás no se tocan. */
    private final boolean content;
    private final boolean world;
    private final boolean deep;

    SpTransformer(McTable table, KeepList keep) {
        this.table = table;
        this.keep = keep;
        this.content = table.hasContent();
        this.world = table.hasWorld();
        this.deep = table.hasDeep();
    }

    @Override
    public byte[] transform(ClassLoader loader, String className, Class<?> redefined, ProtectionDomain pd, byte[] bytes) {
        if (className == null || bytes == null || loader == null || redefined != null) return null;
        long t0 = System.nanoTime();
        try {
            return transformImpl(loader, className, bytes);
        } finally {
            nanos.addAndGet(System.nanoTime() - t0);
            seen.incrementAndGet();
        }
    }

    private byte[] transformImpl(ClassLoader loader, String className, byte[] bytes) {
        byte[] patched = null;
        try {
            if (className.startsWith("java/") || className.startsWith("jdk/") || className.startsWith("sun/")
                    || className.startsWith("com/ethernal/bigotes/")) {
                return null;
            }
            // La clase cliente también lleva handlers de mixins (tick, pantallas...): primero se engancha y
            // sobre el resultado se neutralizan los handlers, para no perder ninguno de los dos pasos.
            boolean isClient = className.equals(table.client);
            boolean isScreens = className.equals(table.screenClass);
            if (isClient || isScreens) {
                patched = ClientPatch.apply(bytes, table, isClient, isScreens);
            } else if (content && className.equals(table.featureElement)) {
                return ContentPatch.patchIsEnabled(bytes, table);
            } else if (content && className.equals(ContentPatch.COMMAND_NODE)) {
                return ContentPatch.patchCanUse(bytes);
            } else if (content && table.suggestionClass != null && className.equals(table.suggestionClass)
                    && table.suggestionFilters != null) {
                patched = ContentPatch.patchSuggestions(bytes, table);
            } else if (content && table.idClass != null && className.equals(table.idClass) && table.idReaders != null) {
                patched = ContentPatch.patchIdReaders(bytes, table);
            } else if (world && className.equals(table.chunkAccess)) {
                patched = ContentPatch.patchDropBlockEntity(bytes, table);
            } else if (world && className.equals(table.levelChunk)) {
                patched = ContentPatch.patchPostLoad(bytes, table);
            } else if (deep && className.equals(table.sessionCreateClass)) {
                patched = ContentPatch.patchSessionCreate(bytes, table);
            } else if (deep && table.serverClass != null && className.equals(table.serverClass)
                    && table.configName != null && table.configDesc != null) {
                patched = ContentPatch.patchPackConfig(bytes, table);
            } else if (deep && className.equals(table.packManagerClass)) {
                patched = ContentPatch.patchPackManager(bytes, table);
            } else if (table.hasCreativeAdd() && className.equals(table.creativeAdd)) {
                patched = ContentPatch.patchCreativeAdd(bytes, table);
            } else if (world && className.equals(table.stackClass)) {
                patched = ContentPatch.patchStackCtors(bytes, table);
            } else if (className.equals(EventPatch.EVENT)) {
                patched = EventPatch.patchEvent(bytes);
                if (patched != null) SpLog.log("Event de Fabric API parcheado (invoker alternativo sin mods apagados)");
            } else if (className.equals(EventPatch.ARRAY_BACKED)) {
                patched = EventPatch.patchArrayBacked(bytes);
                if (patched != null) SpLog.log("ArrayBackedEvent de Fabric API parcheado");
            }
            if (patched != null) bytes = patched;
            if (!HandlerGating.hasMarker(bytes)) return patched;
            parsed.incrementAndGet();
            ModIndex idx = index;
            if (idx == null) {
                synchronized (this) {
                    idx = index;
                    if (idx == null) {
                        idx = new ModIndex(loader);
                        index = idx;
                    }
                }
            }
            final ModIndex finalIdx = idx;
            HandlerGating.Result r = HandlerGating.apply(bytes, mixin -> {
                String mod = finalIdx.modOf(mixin);
                if (mod == null && unknownMixins.add(mixin)) {
                    SpLog.log("origen desconocido del mixin " + mixin + ": sus handlers se conservan");
                }
                return !keep.isKept(mod);
            }, name -> readRaw(loader, name), table.stateTypes, table.stateMethods);
            keptHandlers.addAndGet(r.kept);
            if (!r.unsupported.isEmpty()) {
                unsupported.addAndGet(r.unsupported.size());
                for (String u : r.unsupported) {
                    SpLog.log("SIN neutralizar en " + className + ": " + u);
                }
            }
            if (r.bytes == null) return patched;
            gatedHandlers.addAndGet(r.gated);
            classesGated.incrementAndGet();
            SpLog.log("neutralizables: " + className + " · " + r.gated + " handler(s) de " + r.mixins + (r.added > 0 ? " · +" + r.added + " añadidos" : "") + (r.stateful > 0 ? " · " + r.stateful + " de estado (activos)" : ""));
            return r.bytes;
        } catch (Throwable t) {
            SpLog.log("transform falló en " + className + ": " + t);
            // lo ya parcheado (p. ej. los hooks del cliente) no se pierde porque falle un paso posterior
            return patched;
        }
    }

    /** Bytes de la clase tal como están en su jar, sin mixins (Knot sirve el recurso sin transformar). */
    private static byte[] readRaw(ClassLoader loader, String internalName) {
        try (java.io.InputStream in = loader.getResourceAsStream(internalName + ".class")) {
            if (in == null) return null;
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        } catch (Throwable t) {
            return null;
        }
    }

    String stats() {
        return "clases vistas=" + seen.get() + " con mixins=" + parsed.get() + " modificadas=" + classesGated.get()
                + " handlers neutralizables=" + gatedHandlers.get() + " conservados(infra)=" + keptHandlers.get()
                + " sin neutralizar=" + unsupported.get() + " · tiempo total del transformador=" + (nanos.get() / 1_000_000) + " ms";
    }
}
