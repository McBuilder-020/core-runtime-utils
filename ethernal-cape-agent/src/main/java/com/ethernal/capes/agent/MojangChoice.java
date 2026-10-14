package com.ethernal.capes.agent;

import java.util.regex.Pattern;

/**
 * Decisión del launcher sobre la capa OFICIAL (de Mojang) del dueño: una capa concreta o "sin capa".
 *
 * Existe porque Minecraft pide el perfil del jugador a Mojang UNA sola vez, al arrancar, y en un mundo
 * de un jugador reutiliza ese perfil en cada entrada. Si se cambia la capa oficial con el juego abierto,
 * el juego sigue mostrando la anterior; el launcher la apunta aquí y el agente la pinta él.
 */
record MojangChoice(Mode mode, String url, long changedAt) {
    enum Mode { CAPE, NONE }

    /**
     * Margen antes del arranque del juego dentro del cual un cambio del launcher aún puede no verse en el
     * perfil que Mojang entregó al arrancar (su servidor de sesión cachea unos minutos).
     */
    static final long FRESHNESS_MS = 10 * 60_000L;

    private static final Pattern MOJANG_TEXTURE = Pattern.compile("https?://textures\\.minecraft\\.net/texture/[a-f0-9]{16,64}");

    /** null si el modo no es válido, si "cape" no trae una URL de textures.minecraft.net, o si falta la hora. */
    static MojangChoice validated(String mode, String url, Double changedAt) {
        if (changedAt == null || !(changedAt > 0)) return null;
        long at = changedAt.longValue();
        if ("none".equals(mode)) return new MojangChoice(Mode.NONE, null, at);
        if ("cape".equals(mode) && url != null && MOJANG_TEXTURE.matcher(url).matches()) {
            return new MojangChoice(Mode.CAPE, url, at);
        }
        return null;
    }

    /**
     * Si el perfil que el juego pidió a Mojang al arrancar puede ser anterior a este cambio. Si el cambio
     * es mucho más viejo que el arranque, ese perfil ya lo incluye (y cualquier cambio hecho fuera del
     * launcher entre medias, p. ej. en minecraft.net, también): manda Mojang, no este fichero.
     */
    boolean appliesTo(long gameStartedAt) {
        return changedAt >= gameStartedAt - FRESHNESS_MS;
    }
}
