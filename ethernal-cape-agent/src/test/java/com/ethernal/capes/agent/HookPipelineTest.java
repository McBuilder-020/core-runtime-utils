package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import java.util.stream.Stream;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.api.io.TempDir;

/** transformer + hook + bridge de punta a punta, con los tipos reales de cada generación de authlib. */
class HookPipelineTest {
    @TempDir Path tmp;

    static Stream<Fixtures.Era> eras() { return Fixtures.ERAS.stream(); }

    private static final String OWNER = "1".repeat(32);
    private static final String OTHER = "2".repeat(32);

    private static CapeInfo cape(String tag) {
        return CapeInfo.validated("cape-" + tag, "s", "n", "d".repeat(64), "https://cdn.example/capes/cape-" + tag + "/texture-" + tag + ".png");
    }

    private void startHook(Path state, Function<String, CapeApi.Result> fetcher) {
        CapeHook.init(state == null ? tmp.resolve("no-existe.json") : state,
            new CapeLookup(fetcher, System::nanoTime, Runnable::run));
    }

    @ParameterizedTest
    @MethodSource("eras")
    void injectsEthernalCapeAndElytraForOtherPlayersKeepingSkin(Fixtures.Era era) throws Exception {
        Harness h = new Harness(era, false);
        startHook(null, u -> CapeApi.Result.hasCape(cape("x")));
        Object out = h.invoke(OTHER);
        assertEquals(cape("x").publicUrl(), h.capeUrl(out));
        assertEquals(cape("x").publicUrl(), h.elytraUrl(out));
        assertEquals(Harness.SKIN_URL, h.skinUrl(out));
    }

    @ParameterizedTest
    @MethodSource("eras")
    void ownCapeComesFromStateWithoutNetwork(Fixtures.Era era) throws Exception {
        Path f = tmp.resolve("capes-state.json");
        Files.writeString(f, "{\"ownerUuid\":\"" + OWNER + "\",\"equippedCape\":{\"capeId\":\"cape-own\",\"sha256\":\"" + "d".repeat(64)
            + "\",\"publicUrl\":\"https://cdn.example/capes/own.png\"}}");
        AtomicInteger fetches = new AtomicInteger();
        Harness h = new Harness(era, false);
        startHook(f, u -> { fetches.incrementAndGet(); return CapeApi.Result.noCape(); });
        Object out = h.invoke(OWNER);
        assertEquals("https://cdn.example/capes/own.png", h.capeUrl(out));
        assertEquals(0, fetches.get());
    }

    private static final String OFFICIAL = "https://textures.minecraft.net/texture/" + "ab".repeat(32);

    private Path officialState(String equippedJson, String mode, long changedAt) throws Exception {
        Path f = tmp.resolve("capes-state.json");
        Files.writeString(f, "{\"ownerUuid\":\"" + OWNER + "\",\"equippedCape\":" + equippedJson + ",\"mojangChoice\":{\"mode\":\""
            + mode + "\",\"url\":\"" + OFFICIAL + "\",\"changedAt\":" + changedAt + "}}");
        return f;
    }

    private void startHookAt(Path state, Function<String, CapeApi.Result> fetcher, long startedAt) {
        CapeHook.init(state, new CapeLookup(fetcher, System::nanoTime, Runnable::run), startedAt);
    }

    /** El caso real: Mojang entrega la capa vieja (la del perfil del arranque) y el launcher fijó otra después. */
    @ParameterizedTest
    @MethodSource("eras")
    void officialChoiceReplacesTheStaleMojangCapeKeepingSkin(Fixtures.Era era) throws Exception {
        long now = System.currentTimeMillis();
        AtomicInteger fetches = new AtomicInteger();
        Harness h = new Harness(era, true);
        startHookAt(officialState("null", "cape", now), u -> { fetches.incrementAndGet(); return CapeApi.Result.noCape(); }, now - 60_000);
        Object out = h.invoke(OWNER);
        assertEquals(OFFICIAL, h.capeUrl(out));
        assertEquals(OFFICIAL, h.elytraUrl(out));
        assertEquals(Harness.SKIN_URL, h.skinUrl(out));
        assertEquals(0, fetches.get());
    }

    @ParameterizedTest
    @MethodSource("eras")
    void officialNoCapeStripsCapeAndElytraKeepingSkin(Fixtures.Era era) throws Exception {
        long now = System.currentTimeMillis();
        Harness h = new Harness(era, true);
        startHookAt(officialState("null", "none", now), u -> CapeApi.Result.hasCape(cape("never")), now - 60_000);
        Object out = h.invoke(OWNER);
        assertNull(h.capeUrl(out));
        assertNull(h.elytraUrl(out));
        assertEquals(Harness.SKIN_URL, h.skinUrl(out));
        if (!era.mapEra()) assertSame(h.signatureState(h.original()), h.signatureState(out));
        // y si ya no había capa, el resultado de authlib sale idéntico
        Harness bare = new Harness(era, false);
        assertSame(bare.original(), bare.invoke(OWNER));
    }

    @ParameterizedTest
    @MethodSource("eras")
    void officialChoiceNeverTouchesOtherPlayersAndEthernalStillWins(Fixtures.Era era) throws Exception {
        long now = System.currentTimeMillis();
        Harness h = new Harness(era, true);
        startHookAt(officialState("null", "none", now), u -> CapeApi.Result.noCape(), now - 60_000);
        Object other = h.invoke(OTHER);
        assertEquals(Harness.MOJANG_CAPE_URL, h.capeUrl(other));
        assertSame(h.original(), other);

        String eq = "{\"capeId\":\"cape-own\",\"sha256\":\"" + "d".repeat(64) + "\",\"publicUrl\":\"https://cdn.example/capes/own.png\"}";
        startHookAt(officialState(eq, "none", now), u -> CapeApi.Result.noCape(), now - 60_000);
        assertEquals("https://cdn.example/capes/own.png", h.capeUrl(h.invoke(OWNER)));
    }

    @ParameterizedTest
    @MethodSource("eras")
    void aChoiceOlderThanTheGameStartLeavesMojangsResultAlone(Fixtures.Era era) throws Exception {
        long start = System.currentTimeMillis();
        Harness h = new Harness(era, true);
        startHookAt(officialState("null", "none", start - MojangChoice.FRESHNESS_MS - 5_000), u -> CapeApi.Result.noCape(), start);
        Object out = h.invoke(OWNER);
        assertEquals(Harness.MOJANG_CAPE_URL, h.capeUrl(out));
        assertSame(h.original(), out);
    }

    @ParameterizedTest
    @MethodSource("eras")
    void noEthernalCapeKeepsMojangCapeAndTheSameObject(Fixtures.Era era) throws Exception {
        Harness h = new Harness(era, true);
        startHook(null, u -> CapeApi.Result.noCape());
        Object out = h.invoke(OTHER);
        assertEquals(Harness.MOJANG_CAPE_URL, h.capeUrl(out));
        // sin capa Ethernal el resultado de authlib sale idéntico (el mismo objeto), no una copia
        assertSame(h.original(), out);
        // y sin capa Mojang tampoco se inventa nada
        Harness bare = new Harness(era, false);
        Object bareOut = bare.invoke(OTHER);
        assertNull(bare.capeUrl(bareOut));
        assertSame(bare.original(), bareOut);
    }

    @ParameterizedTest
    @MethodSource("eras")
    void ethernalCapeOverridesMojangCape(Fixtures.Era era) throws Exception {
        Harness h = new Harness(era, true);
        startHook(null, u -> CapeApi.Result.hasCape(cape("over")));
        assertEquals(cape("over").publicUrl(), h.capeUrl(h.invoke(OTHER)));
    }

    @ParameterizedTest
    @MethodSource("eras")
    void lookupFailureLeavesResultUntouched(Fixtures.Era era) throws Exception {
        Harness h = new Harness(era, true);
        startHook(null, u -> { throw new IllegalStateException("API caída"); });
        Object crashed = h.invoke(OTHER);
        assertEquals(Harness.MOJANG_CAPE_URL, h.capeUrl(crashed));
        assertSame(h.original(), crashed);
        startHook(null, u -> CapeApi.Result.error());
        Object failed = h.invoke(OTHER);
        assertEquals(Harness.MOJANG_CAPE_URL, h.capeUrl(failed));
        assertSame(h.original(), failed);
    }

    @ParameterizedTest
    @MethodSource("eras")
    void signatureStateAndSkinSurviveTheRewrite(Fixtures.Era era) throws Exception {
        Harness h = new Harness(era, false);
        startHook(null, u -> CapeApi.Result.hasCape(cape("sig")));
        Object out = h.invoke(OTHER);
        if (!era.mapEra()) {
            // se compara con lo que devolvió authlib SIN pasar por el hook (un baseline que también pasara por el hook
            // saldría igual de alterado que el resultado y no detectaría un signatureState cambiado)
            Object mojang = h.signatureState(h.original());
            assertNotNull(mojang);
            assertSame(mojang, h.signatureState(out));
        }
        assertEquals(Harness.SKIN_URL, h.skinUrl(out));
    }

    @ParameterizedTest
    @MethodSource("eras")
    void corruptInputLeavesResultUntouched(Fixtures.Era era) throws Exception {
        Harness h = new Harness(era, true);
        AtomicInteger fetches = new AtomicInteger();
        startHook(null, u -> { fetches.incrementAndGet(); return CapeApi.Result.hasCape(cape("never")); });
        if (era.mapEra()) {
            Object out = h.invokeWithoutId();
            assertEquals(Harness.MOJANG_CAPE_URL, h.capeUrl(out));
            assertSame(h.original(), out);
        } else {
            for (String bad : new String[] {
                "%%%no-es-base64%%%",
                java.util.Base64.getEncoder().encodeToString("no es json".getBytes()),
                java.util.Base64.getEncoder().encodeToString("{\"textures\":{}}".getBytes()),                    // sin profileId
                java.util.Base64.getEncoder().encodeToString("{\"profileId\":\"no-uuid\"}".getBytes())}) {
                Object out = h.invokeWithPayload(bad);
                assertEquals(Harness.MOJANG_CAPE_URL, h.capeUrl(out), bad);
                assertSame(h.original(), out, bad);
            }
        }
        assertEquals(0, fetches.get(), "con entrada corrupta ni siquiera se consulta la API");
    }

    @ParameterizedTest
    @MethodSource("eras")
    void applyingTwiceIsIdempotent(Fixtures.Era era) throws Exception {
        Harness h = new Harness(era, false);
        startHook(null, u -> CapeApi.Result.hasCape(cape("twice")));
        Object once = h.invoke(OTHER);
        assertEquals(cape("twice").publicUrl(), h.capeUrl(once));
        // aplicar de nuevo sobre un resultado que ya apunta a esa URL devuelve el MISMO objeto
        assertSame(once, AuthlibBridge.withCape(once, cape("twice").publicUrl(), h.loader));
    }
}
