package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;

class MojangChoiceTest {
    private static final String TEX = "https://textures.minecraft.net/texture/" + "a1b2c3d4".repeat(8);

    @Test
    void acceptsAMojangCapeTextureAndTheExplicitNoCapeMode() {
        MojangChoice cape = MojangChoice.validated("cape", TEX, 1_000.0);
        assertEquals(MojangChoice.Mode.CAPE, cape.mode());
        assertEquals(TEX, cape.url());
        assertEquals(1_000L, cape.changedAt());

        MojangChoice none = MojangChoice.validated("none", null, 2_000.0);
        assertEquals(MojangChoice.Mode.NONE, none.mode());
        assertNull(none.url());
        // "none" ignora una URL que llegue por error
        assertNull(MojangChoice.validated("none", TEX, 2_000.0).url());
        // Mojang entrega estas URLs también en http
        assertNotNull(MojangChoice.validated("cape", TEX.replace("https", "http"), 1.0));
    }

    @Test
    void rejectsAnythingThatIsNotAnOfficialTexture() {
        for (String bad : new String[] {
            null, "", "https://cdn.ethernalstudios.com/capes/x/texture-1.png",
            "https://textures.minecraft.net.evil.com/texture/" + "a".repeat(32),
            "https://evil.com/https://textures.minecraft.net/texture/" + "a".repeat(32),
            "https://textures.minecraft.net/texture/", "https://textures.minecraft.net/texture/XYZ",
            "https://textures.minecraft.net/texture/" + "a".repeat(32) + "/../x",
            "file:///c:/x", "javascript:alert(1)"}) {
            assertNull(MojangChoice.validated("cape", bad, 1_000.0), String.valueOf(bad));
        }
    }

    @Test
    void rejectsUnknownModesAndMissingOrNonPositiveTimes() {
        assertNull(MojangChoice.validated(null, TEX, 1_000.0));
        assertNull(MojangChoice.validated("CAPE", TEX, 1_000.0));
        assertNull(MojangChoice.validated("ethernal", TEX, 1_000.0));
        assertNull(MojangChoice.validated("cape", TEX, null));
        assertNull(MojangChoice.validated("cape", TEX, 0.0));
        assertNull(MojangChoice.validated("cape", TEX, -5.0));
        assertNull(MojangChoice.validated("none", null, Double.NaN));
    }

    @Test
    void aChoiceOlderThanTheGameStartIsLeftToMojang() {
        long start = 10_000_000L;
        long fence = MojangChoice.FRESHNESS_MS;
        // hecho con el juego abierto: manda el launcher (el perfil de arranque es anterior)
        assertTrue(MojangChoice.validated("none", null, (double) (start + 1)).appliesTo(start));
        // hecho justo antes de arrancar, dentro del margen de caché de Mojang: sigue mandando
        assertTrue(MojangChoice.validated("none", null, (double) (start - fence)).appliesTo(start));
        // mucho antes: el perfil que pidió el juego ya lo incluye, y manda Mojang (p. ej. cambios hechos en minecraft.net)
        assertFalse(MojangChoice.validated("none", null, (double) (start - fence - 1)).appliesTo(start));
    }
}
