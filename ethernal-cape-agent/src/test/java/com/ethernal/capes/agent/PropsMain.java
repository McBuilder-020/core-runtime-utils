package com.ethernal.capes.agent;

/**
 * Main mínimo para las pruebas de {@code premain}: vuelca la propiedad que lee la lista de librerías de sistema del
 * Fabric Loader, una vez que el agente ya corrió. Línea de salida: {@code SYSLIBS=<valor o "null">}.
 */
public final class PropsMain {
    private PropsMain() {}

    public static void main(String[] a) {
        System.out.println("SYSLIBS=" + System.getProperty("fabric.systemLibraries"));
    }
}
