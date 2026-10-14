package com.ethernal.bigotes.agent.sp;

import java.io.File;
import java.lang.instrument.Instrumentation;

/**
 * Arranque del control de singleplayer (ya con el jar en el classpath de arranque):
 *  1. lee la política firmada si existe y la aplica,
 *  2. registra el transformador (si la versión del juego está soportada),
 *  3. deja un hilo que relee la política cada medio segundo para aplicar los cambios en vivo.
 *
 * Propiedades que pasa el launcher: {@code ethernal.sp.key} (clave HMAC hex), {@code ethernal.sp.instance},
 * {@code ethernal.mcversion}, y opcionalmente {@code ethernal.sp.keep}.
 */
public final class SpBootstrap {
    private static final long POLL_MS = 500L;

    private SpBootstrap() {}

    public static void install(Instrumentation inst, File stateDir) {
        SpLog.init(new File(stateDir, "bigotes-agent.log"));
        byte[] key = SpPolicy.fromHex(System.getProperty("ethernal.sp.key"));
        if (key == null || key.length < 16) {
            SpLog.log("clave de política inválida: control de singleplayer inactivo");
            return;
        }
        String instance = System.getProperty("ethernal.sp.instance", "");
        String mc = System.getProperty("ethernal.mcversion");
        McTable table = McTable.forVersion(mc);

        SpPolicy policy = new SpPolicy(stateDir, key, instance);
        policy.poll();

        if (table == null || !table.hasClient()) {
            SpLog.log("Minecraft " + mc + " no tiene tabla de nombres: el control de singleplayer NO puede aplicarse en esta versión");
        } else {
            SpGuard.setScreens(new ScreenKit(table));
            SpContent.configure(table);
            KeepList keep = new KeepList(System.getProperty("ethernal.sp.keep"));
            SpWorld.configure(table, keep);
            SpBackup.init(stateDir.toPath());
            SpEvents.configure(keep);
            SpTransformer tf = new SpTransformer(table, keep);
            inst.addTransformer(tf, false);
            SpLog.log("control de singleplayer instalado · Minecraft " + mc + " · instancia '" + instance + "' · " + table.capabilities());
            Runtime.getRuntime().addShutdownHook(new Thread(() -> SpLog.log("resumen · " + tf.stats() + " · " + SpWorld.summary()), "eth-bigotes-sp-stats"));
        }

        Thread t = new Thread(() -> {
            while (true) {
                try {
                    policy.poll();
                    Thread.sleep(POLL_MS);
                } catch (InterruptedException e) {
                    return;
                } catch (Throwable ignored) {
                    // seguir intentándolo
                }
            }
        }, "eth-bigotes-sp");
        t.setDaemon(true);
        t.setPriority(Thread.MIN_PRIORITY);
        t.start();
    }
}
