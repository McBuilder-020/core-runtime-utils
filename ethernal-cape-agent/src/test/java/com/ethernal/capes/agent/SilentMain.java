package com.ethernal.capes.agent;

/**
 * Main de la prueba de "authlib cargó pero nada encajó": carga la clase {@code com.mojang.authlib.Unrelated}
 * (generada por la prueba, sin ningún método que el agente reconozca) y espera a que el vigilante del agente
 * tenga tiempo de avisar.
 */
public final class SilentMain {
    private SilentMain() {}

    public static void main(String[] a) throws Exception {
        Class.forName("com.mojang.authlib.Unrelated");
        Thread.sleep(Long.parseLong(a[0]));
        System.out.println("SILENT_DONE");
    }
}
