package com.ethernal.capes.agent;

import java.lang.instrument.Instrumentation;
import java.nio.file.Path;

/**
 * Arranque real del agente (ya con el jar en bootstrap).
 *
 * Público a propósito: {@link Agent} la carga el app loader, pero tras añadir el jar al classpath de
 * arranque esta clase se resuelve desde bootstrap (delegación padre-primero). Mismo nombre de paquete en
 * dos classloaders son dos paquetes en tiempo de ejecución, así que el acceso package-private fallaría
 * con IllegalAccessError.
 */
public final class AgentMain {
    private AgentMain() {}

    public static void start(Instrumentation inst) {
        Path statePath = CapeState.resolvePath();
        AgentLog.init(statePath.resolveSibling("ethernal-cape-agent.log"));
        AgentLog.info("agente iniciado (java " + System.getProperty("java.version") + ", state=" + statePath + ")");
        CapeHook.init(statePath, new CapeLookup(uuid -> CapeApi.lookup(CapeHook.currentState().apiBaseUrl(), uuid)));
        AuthlibTransformer transformer = new AuthlibTransformer();
        inst.addTransformer(transformer, false);
        // si authlib carga pero ninguna clase encaja, que el log lo diga (la propiedad solo la usan las pruebas)
        transformer.startSilenceWatchdog(Long.getLong("ethernal.capes.silenceCheckMs", 60_000L), 5);
    }
}
