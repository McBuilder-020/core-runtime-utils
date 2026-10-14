package com.ethernal.bigotes.agent.sp;

import java.io.File;
import java.lang.instrument.Instrumentation;
import java.util.jar.JarFile;

/**
 * Primer paso del control de singleplayer. Esta clase la carga el classloader de sistema (junto a Agent) y SOLO
 * usa el JDK: lo primero que hace es añadir el propio jar al classpath de ARRANQUE, para que SpGuard y el resto
 * sean visibles desde cualquier classloader (Knot incluido). Después delega en {@link SpBootstrap}.
 */
public final class SpLauncher {
    private static final String FABRIC_SYSTEM_LIBRARIES = "fabric.systemLibraries";

    private SpLauncher() {}

    public static void install(Instrumentation inst, File stateDir) {
        try {
            if (Boolean.getBoolean("ethernal.sp.disable")) return;
            // Sin clave de política (instancia sin control) no hace falta engancharse a nada.
            if (System.getProperty("ethernal.sp.key") == null) return;
            File self = new File(SpLauncher.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            if (!self.isFile()) return;
            inst.appendToBootstrapClassLoaderSearch(new JarFile(self));
            exposeToFabricLoader(self);
            SpBootstrap.install(inst, stateDir);
        } catch (Throwable t) {
            // un fallo aquí no debe impedir que Minecraft arranque
            System.err.println("[bigotes-agent] control de singleplayer no arrancó: " + t);
        }
    }

    /** Knot solo deja pasar al padre las librerías de la lista blanca; -Dfabric.systemLibraries añade la nuestra. */
    private static void exposeToFabricLoader(File jar) {
        String path = jar.getAbsolutePath();
        if (path.contains(File.pathSeparator)) {
            System.err.println("[bigotes-agent] la ruta del jar contiene '" + File.pathSeparator + "', no se expone a Fabric: " + path);
            return;
        }
        String previous = System.getProperty(FABRIC_SYSTEM_LIBRARIES);
        if (previous != null && !previous.isEmpty()) {
            for (String entry : previous.split(java.util.regex.Pattern.quote(File.pathSeparator))) {
                if (entry.equals(path)) return;
            }
            path = previous + File.pathSeparator + path;
        }
        System.setProperty(FABRIC_SYSTEM_LIBRARIES, path);
    }
}
