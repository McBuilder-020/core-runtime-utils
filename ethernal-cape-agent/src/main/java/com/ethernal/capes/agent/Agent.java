package com.ethernal.capes.agent;

import java.io.File;
import java.lang.instrument.Instrumentation;
import java.util.jar.JarFile;

/**
 * Punto de entrada del -javaagent. Esta clase la carga el classloader de sistema; lo primero que hace
 * es añadir el propio jar al classpath de ARRANQUE, para que CapeHook sea visible desde cualquier
 * classloader que cargue authlib (app loader o Knot). Por eso esta clase no referencia ninguna otra
 * del jar hasta después de ese paso, y el resto del jar solo puede usar java.base/java.instrument.
 */
public final class Agent {
    /** Lista de librerías (separadas por File.pathSeparator) que el Fabric Loader trata como "de sistema". */
    private static final String FABRIC_SYSTEM_LIBRARIES = "fabric.systemLibraries";

    private Agent() {}

    public static void premain(String args, Instrumentation inst) {
        try {
            if (Boolean.getBoolean("ethernal.capes.disable") || "1".equals(System.getenv("ETHERNAL_CAPES_DISABLE"))) return;
            File self = new File(Agent.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            inst.appendToBootstrapClassLoaderSearch(new JarFile(self));
            exposeToFabricLoader(self);
            AgentMain.start(inst);
        } catch (Throwable t) {
            // un agente que falla al arrancar no debe impedir que Minecraft arranque
            System.err.println("[ethernal-cape-agent] no arrancó: " + t);
        }
    }

    /**
     * Con Fabric, authlib la define el KnotClassLoader, que aísla el classpath: solo deja pasar al padre (donde está
     * este jar por el -javaagent) las librerías de la lista blanca que construye el Fabric Loader, y esa lista incluye
     * lo que haya en -Dfabric.systemLibraries (se lee al arrancar Knot, es decir, DESPUÉS de premain). Sin este paso
     * authlib parcheada no podría resolver CapeHook. Se añade sin pisar lo que ya hubiera en la propiedad.
     */
    private static void exposeToFabricLoader(File jar) {
        try {
            String path = jar.getAbsolutePath();
            // la propiedad es una lista separada por File.pathSeparator: una ruta que lo contenga se partiría en basura
            if (path.contains(File.pathSeparator)) {
                System.err.println("[ethernal-cape-agent] la ruta del jar contiene '" + File.pathSeparator + "', no se expone a Fabric: " + path);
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
        } catch (Throwable t) {
            // sin esto Knot rechazaría el hook, pero AuthlibTransformer lo detecta y no parchea: no se aborta el agente
            System.err.println("[ethernal-cape-agent] no se pudo exponer el jar a Fabric: " + t);
        }
    }
}
