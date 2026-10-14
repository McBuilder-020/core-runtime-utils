package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class CapeStateTest {
    @TempDir Path tmp;

    private static final String SHA = "a".repeat(64);

    @Test
    void loadsFullState() throws Exception {
        Path f = tmp.resolve("capes-state.json");
        Files.writeString(f, "{\"updatedAt\":\"x\",\"apiBaseUrl\":\"https://api.example.com\","
            + "\"ownerUuid\":\"AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE\",\"ownerGamertag\":\"Tester\","
            + "\"equippedCape\":{\"capeId\":\"cape-1\",\"slug\":\"s\",\"name\":\"N\",\"sha256\":\"" + SHA
            + "\",\"publicUrl\":\"https://cdn.example.com/capes/cape-1/texture-aaaaaaaaaaaa.png\"}}");
        CapeState s = CapeState.load(f);
        assertEquals("https://api.example.com", s.apiBaseUrl());
        assertEquals("aaaaaaaabbbbccccddddeeeeeeeeeeee", s.ownerUuid());
        assertEquals("cape-1", s.equippedCape().capeId());
        assertEquals("https://cdn.example.com/capes/cape-1/texture-aaaaaaaaaaaa.png", s.equippedCape().publicUrl());
    }

    @Test
    void missingBlankOrMalformedFileGivesEmptyState() throws Exception {
        assertEquals(CapeState.empty(), CapeState.load(tmp.resolve("no-existe.json")));
        Path blank = tmp.resolve("blank.json");
        Files.writeString(blank, "   ");
        assertEquals(CapeState.empty(), CapeState.load(blank));
        Path bad = tmp.resolve("bad.json");
        Files.writeString(bad, "{ esto no es json");
        assertEquals(CapeState.empty(), CapeState.load(bad));
        assertEquals(CapeState.DEFAULT_API, CapeState.empty().apiBaseUrl());
    }

    @Test
    void invalidFieldsAreDroppedNotTrusted() throws Exception {
        Path f = tmp.resolve("s.json");
        Files.writeString(f, "{\"apiBaseUrl\":\"ftp://nope\",\"ownerUuid\":\"no-es-uuid\","
            + "\"equippedCape\":{\"capeId\":\"../etc\",\"sha256\":\"zz\",\"publicUrl\":\"file:///c:/x\"}}");
        CapeState s = CapeState.load(f);
        assertEquals(CapeState.DEFAULT_API, s.apiBaseUrl());
        assertNull(s.ownerUuid());
        assertNull(s.equippedCape());
    }

    @Test
    void loadsTheOfficialCapeChoiceAndIgnoresAnInvalidOne() throws Exception {
        String tex = "https://textures.minecraft.net/texture/" + "ab".repeat(32);
        Path f = tmp.resolve("choice.json");
        Files.writeString(f, "{\"ownerUuid\":\"" + "1".repeat(32) + "\",\"equippedCape\":null,"
            + "\"mojangChoice\":{\"mode\":\"cape\",\"capeId\":\"x\",\"url\":\"" + tex + "\",\"changedAt\":1791050000000}}");
        MojangChoice c = CapeState.load(f).mojangChoice();
        assertEquals(MojangChoice.Mode.CAPE, c.mode());
        assertEquals(tex, c.url());
        assertEquals(1791050000000L, c.changedAt());

        Files.writeString(f, "{\"ownerUuid\":\"" + "1".repeat(32) + "\",\"mojangChoice\":{\"mode\":\"none\",\"changedAt\":5}}");
        assertEquals(MojangChoice.Mode.NONE, CapeState.load(f).mojangChoice().mode());

        // inválida: se descarta sin tirar abajo el resto del estado
        Files.writeString(f, "{\"ownerUuid\":\"" + "1".repeat(32) + "\",\"mojangChoice\":{\"mode\":\"cape\",\"url\":\"https://evil.com/x\",\"changedAt\":5}}");
        CapeState s = CapeState.load(f);
        assertNull(s.mojangChoice());
        assertEquals("1".repeat(32), s.ownerUuid());

        // un fichero de una versión anterior del launcher (sin el campo) sigue funcionando igual
        Files.writeString(f, "{\"ownerUuid\":\"" + "1".repeat(32) + "\",\"equippedCape\":null}");
        assertNull(CapeState.load(f).mojangChoice());
    }

    @Test
    void capeInfoValidation() {
        assertNotNull(CapeInfo.validated("ok_1-A", null, null, SHA, "http://127.0.0.1:1/x.png"));
        assertNull(CapeInfo.validated("", null, null, SHA, "https://x/y.png"));
        assertNull(CapeInfo.validated("a".repeat(65), null, null, SHA, "https://x/y.png"));
        assertNull(CapeInfo.validated("ok", null, null, "A".repeat(64), "https://x/y.png")); // hex en mayúsculas no vale
        assertNull(CapeInfo.validated("ok", null, null, SHA, "javascript:alert(1)"));
        assertNull(CapeInfo.validated("ok", null, null, SHA, null));
        assertEquals("", CapeInfo.validated("ok", null, null, SHA, "https://x/y.png").slug());
    }

    @Test
    void normalizeUuid() {
        assertEquals("0123456789abcdef0123456789abcdef", CapeState.normalizeUuid("01234567-89AB-CDEF-0123-456789ABCDEF"));
        assertNull(CapeState.normalizeUuid(null));
        assertNull(CapeState.normalizeUuid("abc"));
        assertNull(CapeState.normalizeUuid("g".repeat(32)));
    }

    @Test
    void resolvePathHonoursEnvVarThenOsConvention() {
        Function<String, String> noEnv = k -> null;
        Function<String, String> envVar = k -> "ETHERNAL_CAPES_STATE".equals(k) ? "/tmp/x/state.json" : null;
        Function<String, String> win = k -> Map.of("user.home", "C:\\Users\\u", "os.name", "Windows 11").get(k);
        Function<String, String> winEnv = k -> "APPDATA".equals(k) ? "C:\\Users\\u\\AppData\\Roaming" : null;
        Function<String, String> mac = k -> Map.of("user.home", "/Users/u", "os.name", "Mac OS X").get(k);
        Function<String, String> lin = k -> Map.of("user.home", "/home/u", "os.name", "Linux").get(k);

        assertEquals(Path.of("/tmp/x/state.json"), CapeState.resolvePath(envVar, lin));
        assertEquals(Path.of("C:\\Users\\u\\AppData\\Roaming").resolve(".ethernalclient").resolve("capes-state.json"),
            CapeState.resolvePath(winEnv, win));
        assertEquals(Path.of("/Users/u/Library/Application Support/.ethernalclient/capes-state.json"),
            CapeState.resolvePath(noEnv, mac));
        assertEquals(Path.of("/home/u/.ethernalclient/capes-state.json"), CapeState.resolvePath(noEnv, lin));
    }
}
