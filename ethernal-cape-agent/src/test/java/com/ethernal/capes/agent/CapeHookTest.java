package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class CapeHookTest {
    @TempDir Path tmp;

    private static final String OWNER = "1".repeat(32);
    private static final String OTHER = "2".repeat(32);

    private static CapeInfo cape(String tag) {
        return CapeInfo.validated("cape-" + tag, "s", "n", "c".repeat(64), "https://cdn.example/capes/" + tag + ".png");
    }

    private static String stateJson(String owner, String tag) {
        return "{\"apiBaseUrl\":\"https://api.example.com\",\"ownerUuid\":\"" + owner + "\",\"equippedCape\":{\"capeId\":\"cape-" + tag
            + "\",\"slug\":\"s\",\"name\":\"n\",\"sha256\":\"" + "c".repeat(64) + "\",\"publicUrl\":\"https://cdn.example/capes/" + tag + ".png\"}}";
    }

    @Test
    void ownCapeComesFromStateWithoutNetwork() throws Exception {
        Path f = tmp.resolve("capes-state.json");
        Files.writeString(f, stateJson(OWNER, "mine"));
        AtomicInteger fetches = new AtomicInteger();
        CapeLookup l = new CapeLookup(u -> { fetches.incrementAndGet(); return CapeApi.Result.noCape(); }, System::nanoTime, Runnable::run);
        CapeHook.init(f, l);
        assertEquals(cape("mine"), CapeHook.capeFor(OWNER, l));
        assertEquals(0, fetches.get());
    }

    @Test
    void otherPlayersGoThroughLookup() {
        CapeLookup l = new CapeLookup(u -> CapeApi.Result.hasCape(cape("theirs")), System::nanoTime, Runnable::run);
        CapeHook.init(tmp.resolve("no-existe.json"), l);
        assertEquals(cape("theirs"), CapeHook.capeFor(OTHER, l));
    }

    @Test
    void ownerWithoutEquippedCapeFallsBackToLookup() throws Exception {
        Path f = tmp.resolve("capes-state.json");
        Files.writeString(f, "{\"ownerUuid\":\"" + OWNER + "\",\"equippedCape\":null}");
        CapeLookup l = new CapeLookup(u -> CapeApi.Result.hasCape(cape("server")), System::nanoTime, Runnable::run);
        CapeHook.init(f, l);
        assertEquals(cape("server"), CapeHook.capeFor(OWNER, l));
    }

    private static final String TEX = "https://textures.minecraft.net/texture/" + "ab".repeat(32);

    private String choiceJson(String owner, String equippedJson, String mode, long changedAt) {
        return "{\"ownerUuid\":\"" + owner + "\",\"equippedCape\":" + equippedJson + ",\"mojangChoice\":{\"mode\":\"" + mode
            + "\",\"url\":\"" + TEX + "\",\"changedAt\":" + changedAt + "}}";
    }

    @Test
    void officialChoiceAppliesOnlyToTheOwnerAndNeedsNoNetwork() throws Exception {
        long now = System.currentTimeMillis();
        Path f = tmp.resolve("capes-state.json");
        Files.writeString(f, choiceJson(OWNER, "null", "cape", now));
        AtomicInteger fetches = new AtomicInteger();
        CapeLookup l = new CapeLookup(u -> { fetches.incrementAndGet(); return CapeApi.Result.hasCape(cape("server")); }, System::nanoTime, Runnable::run);
        CapeHook.init(f, l, now - 60_000);
        assertEquals(TEX, CapeHook.officialChoiceFor(OWNER).url());
        assertNull(CapeHook.officialChoiceFor(OTHER), "otro jugador no se toca");
        assertEquals(0, fetches.get());
    }

    @Test
    void anEthernalCapeBeatsTheOfficialChoice() throws Exception {
        long now = System.currentTimeMillis();
        Path f = tmp.resolve("capes-state.json");
        String eq = "{\"capeId\":\"cape-e\",\"sha256\":\"" + "c".repeat(64) + "\",\"publicUrl\":\"https://cdn.example/capes/e.png\"}";
        Files.writeString(f, choiceJson(OWNER, eq, "cape", now));
        CapeLookup l = new CapeLookup(u -> CapeApi.Result.noCape(), System::nanoTime, Runnable::run);
        CapeHook.init(f, l, now - 60_000);
        assertNull(CapeHook.officialChoiceFor(OWNER));
        assertEquals("https://cdn.example/capes/e.png", CapeHook.capeFor(OWNER, l).publicUrl());
    }

    @Test
    void aChoiceOlderThanTheGameStartIsIgnoredSoMojangRules() throws Exception {
        long start = System.currentTimeMillis();
        Path f = tmp.resolve("capes-state.json");
        Files.writeString(f, choiceJson(OWNER, "null", "none", start - MojangChoice.FRESHNESS_MS - 1_000));
        CapeLookup l = new CapeLookup(u -> CapeApi.Result.noCape(), System::nanoTime, Runnable::run);
        CapeHook.init(f, l, start);
        assertNull(CapeHook.officialChoiceFor(OWNER));
    }

    @Test
    void theChoiceIsPickedUpWhenTheLauncherWritesItWhileTheGameRuns() throws Exception {
        long start = System.currentTimeMillis();
        Path f = tmp.resolve("capes-state.json");
        Files.writeString(f, "{\"ownerUuid\":\"" + OWNER + "\",\"equippedCape\":null}");
        CapeLookup l = new CapeLookup(u -> CapeApi.Result.noCape(), System::nanoTime, Runnable::run);
        CapeHook.init(f, l, start);
        assertNull(CapeHook.officialChoiceFor(OWNER));

        Files.writeString(f, choiceJson(OWNER, "null", "none", start + 90_000));
        Files.setLastModifiedTime(f, FileTime.fromMillis(Files.getLastModifiedTime(f).toMillis() + 5_000));
        assertEquals(MojangChoice.Mode.NONE, CapeHook.officialChoiceFor(OWNER).mode());
    }

    @Test
    void stateIsReloadedWhenTheFileChanges() throws Exception {
        Path f = tmp.resolve("capes-state.json");
        Files.writeString(f, stateJson(OWNER, "first"));
        CapeLookup l = new CapeLookup(u -> CapeApi.Result.noCape(), System::nanoTime, Runnable::run);
        CapeHook.init(f, l);
        assertEquals(cape("first"), CapeHook.capeFor(OWNER, l));

        Files.writeString(f, stateJson(OWNER, "second"));
        Files.setLastModifiedTime(f, FileTime.fromMillis(Files.getLastModifiedTime(f).toMillis() + 5_000));
        assertEquals(cape("second"), CapeHook.capeFor(OWNER, l));
    }

    @Test
    void renderThreadNeverBlocks() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        CapeLookup l = new CapeLookup(u -> {
            try { release.await(5, TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            return CapeApi.Result.hasCape(cape("late"));
        });
        CapeHook.init(tmp.resolve("no-existe.json"), l);

        AtomicReference<CapeInfo> first = new AtomicReference<>();
        AtomicReference<Long> millis = new AtomicReference<>();
        Thread render = new Thread(() -> {
            long t0 = System.nanoTime();
            first.set(CapeHook.capeFor(OTHER, l));
            millis.set(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t0));
        }, "Render thread");
        render.start();
        render.join(5_000);
        assertNull(first.get(), "en el hilo de render no hay capa aún");
        assertTrue(millis.get() < 500, "no debe bloquear (tardó " + millis.get() + " ms)");

        release.countDown();
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        CapeInfo later = null;
        while (later == null && System.nanoTime() < deadline) {
            later = CapeHook.capeFor(OTHER, l);                 // desde el hilo de test (no es render)
            if (later == null) Thread.sleep(20);
        }
        assertEquals(cape("late"), later);
    }

    @Test
    void hookNeverThrowsAndReturnsTheOriginalOnGarbage() {
        CapeHook.init(tmp.resolve("no-existe.json"), new CapeLookup(u -> CapeApi.Result.hasCape(cape("x")), System::nanoTime, Runnable::run));
        Object original = new Object();
        assertSame(original, CapeHook.rewriteTextures(original, "no es un Property"));
        assertSame(original, CapeHook.rewriteMap(original, 42));
        assertNull(CapeHook.rewriteTextures(null, null));
    }

    @Test
    void isRenderThreadMatchesTheKnownNames() throws Exception {
        boolean[] r = new boolean[3];
        Thread a = new Thread(() -> r[0] = CapeHook.isRenderThread(), "Render thread");
        Thread b = new Thread(() -> r[1] = CapeHook.isRenderThread(), "Client thread");
        Thread c = new Thread(() -> r[2] = CapeHook.isRenderThread(), "Skin Downloader #1");
        for (Thread t : new Thread[] {a, b, c}) { t.start(); t.join(); }
        assertTrue(r[0]);
        assertTrue(r[1]);
        assertFalse(r[2]);
    }
}
