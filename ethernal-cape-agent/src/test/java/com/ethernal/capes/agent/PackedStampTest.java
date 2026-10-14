package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.util.stream.Stream;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

/**
 * El juego (authlib ≥ 6.x) cachea 15 s el resultado de unpackTextures con clave (UUID, propiedad "textures").
 * El agente marca el NOMBRE de esa propiedad con el estado del launcher para que un cambio fuerce volver a resolver.
 */
class PackedStampTest {
    @TempDir Path tmp;

    static Stream<Fixtures.Era> packedEras() { return Fixtures.ERAS.stream().filter(e -> !e.mapEra()); }

    private static final String OWNER = "1".repeat(32);
    private static final String OTHER = "2".repeat(32);

    private Path stateFile(String body) throws Exception {
        Path f = tmp.resolve("capes-state.json");
        Files.writeString(f, body);
        return f;
    }

    private void touch(Path f, long plusMillis) throws Exception {
        Files.setLastModifiedTime(f, FileTime.fromMillis(Files.getLastModifiedTime(f).toMillis() + plusMillis));
    }

    private static void startHook(Path state) {
        CapeHook.init(state, new CapeLookup(u -> CapeApi.Result.noCape(), System::nanoTime, Runnable::run));
    }

    private static Object call(Object target, String name) throws Exception {
        return target.getClass().getMethod(name).invoke(target);
    }

    @ParameterizedTest
    @MethodSource("packedEras")
    void ownerKeyIsStableWhileTheStateFileDoesNotChangeAndChangesWhenItDoes(Fixtures.Era era) throws Exception {
        Path f = stateFile("{\"ownerUuid\":\"" + OWNER + "\",\"equippedCape\":null}");
        Harness h = new Harness(era, true);
        startHook(f);
        Object original = h.packedProperty(OWNER);

        Object a = h.invokePacked(OWNER, original);
        Object b = h.invokePacked(OWNER, original);
        assertNotSame(original, a);
        assertEquals(a, b, "sin cambios en el estado la clave tiene que ser la misma para que la caché del juego siga funcionando");
        assertEquals(call(original, "value"), call(a, "value"), "el valor no se toca");
        assertEquals(call(original, "signature"), call(a, "signature"), "la firma no se toca");
        assertNotEquals(call(original, "name"), call(a, "name"));
        assertTrue(((String) call(a, "name")).startsWith("textures"));

        touch(f, 5_000);                                   // el launcher escribió el estado
        Object c = h.invokePacked(OWNER, original);
        assertNotEquals(a, c, "tras un cambio del launcher la clave debe ser otra: la caché falla y se vuelve a resolver");
        assertEquals(c, h.invokePacked(OWNER, original), "y vuelve a ser estable");
    }

    @ParameterizedTest
    @MethodSource("packedEras")
    void otherPlayersAndMissingStateAreLeftUntouched(Fixtures.Era era) throws Exception {
        Path f = stateFile("{\"ownerUuid\":\"" + OWNER + "\"}");
        Harness h = new Harness(era, true);
        startHook(f);
        Object theirs = h.packedProperty(OTHER);
        assertSame(theirs, h.invokePacked(OTHER, theirs), "otro jugador: el mismo objeto");

        startHook(tmp.resolve("no-existe.json"));
        Object mine = h.packedProperty(OWNER);
        assertSame(mine, h.invokePacked(OWNER, mine), "sin fichero de estado no se toca nada");

        startHook(stateFile("{\"ownerUuid\":\"" + "3".repeat(32) + "\"}"));
        assertSame(mine, h.invokePacked(OWNER, mine), "estado de otra cuenta: no se toca");
    }

    @ParameterizedTest
    @MethodSource("packedEras")
    void aNullPropertyIsPassedThrough(Fixtures.Era era) throws Exception {
        startHook(stateFile("{\"ownerUuid\":\"" + OWNER + "\"}"));
        Harness h = new Harness(era, true);
        assertNull(h.invokePacked(OWNER, null));
    }

    /** La propiedad marcada sigue valiendo para unpackTextures: el hook saca el UUID del valor, no del nombre. */
    @ParameterizedTest
    @MethodSource("packedEras")
    void theMarkedPropertyStillGetsTheCapeInUnpack(Fixtures.Era era) throws Exception {
        Path f = stateFile("{\"ownerUuid\":\"" + OWNER + "\",\"equippedCape\":{\"capeId\":\"cape-own\",\"sha256\":\"" + "d".repeat(64)
            + "\",\"publicUrl\":\"https://cdn.example/capes/own.png\"}}");
        Harness h = new Harness(era, true);
        startHook(f);
        Object marked = h.invokePacked(OWNER, h.packedProperty(OWNER));
        assertNotEquals("textures", call(marked, "name"));
        Object out = h.invokeWithProperty(marked);
        assertEquals("https://cdn.example/capes/own.png", h.capeUrl(out));
        assertEquals(Harness.SKIN_URL, h.skinUrl(out));
    }
}
