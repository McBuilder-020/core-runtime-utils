package com.ethernal.bigotes.agent.sp;

import java.lang.reflect.Constructor;
import java.lang.reflect.Method;

/**
 * Construye y muestra el aviso "singleplayer deshabilitado" por reflexión (esta clase vive en el
 * classloader de arranque y no puede referenciar clases de Minecraft). Los nombres salen de {@link McTable}.
 */
final class ScreenKit {
    private static final String TITLE = "Modo un jugador deshabilitado";
    private static final String REASON = "El modo un jugador está desactivado en esta instancia.\n"
            + "Singleplayer is disabled in this instance.";

    private final McTable table;

    ScreenKit(McTable table) {
        this.table = table;
    }

    boolean isWorldScreen(Object screen) {
        String n = screen.getClass().getName();
        return n.equals(table.selectWorldScreen) || n.equals(table.createWorldScreen);
    }

    boolean isTitleScreen(Object screen) {
        return screen.getClass().getName().equals(table.titleScreen);
    }

    /** Pantalla de aviso con botón de volver al título. null si no se pudo construir. */
    Object denyScreen(Object client) {
        try {
            ClassLoader cl = client.getClass().getClassLoader();
            Class<?> screenBase = Class.forName(table.screenType.replace('/', '.'), false, cl);
            Class<?> text = Class.forName(table.textClass, false, cl);
            Method literal = text.getMethod(table.textLiteralMethod, String.class);
            Class<?> title = Class.forName(table.titleScreen, true, cl);
            Object parent = title.getConstructor().newInstance();
            Class<?> disc = Class.forName(table.disconnectedScreen, true, cl);
            Constructor<?> ctor = disc.getConstructor(screenBase, text, text);
            return ctor.newInstance(parent, literal.invoke(null, TITLE), literal.invoke(null, REASON));
        } catch (Throwable t) {
            SpLog.log("no se pudo construir la pantalla de aviso: " + t);
            return null;
        }
    }

    void showDenied(Object client) {
        try {
            Object screen = denyScreen(client);
            if (screen == null) return;
            ClassLoader cl = client.getClass().getClassLoader();
            Class<?> screenBase = Class.forName(table.screenType.replace('/', '.'), false, cl);
            Method setScreen = client.getClass().getMethod(table.showScreenName, screenBase);
            setScreen.invoke(client, screen);
        } catch (Throwable t) {
            SpLog.log("no se pudo mostrar el aviso: " + t);
        }
    }
}
