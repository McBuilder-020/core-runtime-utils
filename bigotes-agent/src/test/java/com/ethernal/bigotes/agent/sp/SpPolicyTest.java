package com.ethernal.bigotes.agent.sp;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class SpPolicyTest {
    private static final byte[] KEY = SpPolicy.fromHex("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff");

    @AfterEach
    void reset() {
        SpGuard.resetForTests();
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    static String json(long rev, boolean block, boolean mods, String inst, byte[] key) {
        String mac = hex(SpPolicy.sign(key, SpPolicy.canonical(rev, block, mods, inst)));
        return "{\"v\":1,\"rev\":" + rev + ",\"block\":" + block + ",\"mods\":" + mods + ",\"inst\":\"" + inst + "\",\"mac\":\"" + mac + "\"}";
    }

    @Test
    void firmaValidaSeAcepta() {
        SpPolicy.Parsed p = SpPolicy.parse(json(5, true, false, "tests", KEY), KEY, "tests");
        assertNotNull(p);
        assertEquals(5, p.rev);
        assertTrue(p.block);
        assertFalse(p.mods);
    }

    @Test
    void cualquierCambioInvalidaLaFirma() {
        String good = json(5, true, false, "tests", KEY);
        assertNull(SpPolicy.parse(good.replace("\"block\":true", "\"block\":false"), KEY, "tests"));
        assertNull(SpPolicy.parse(good.replace("\"mods\":false", "\"mods\":true"), KEY, "tests"));
        assertNull(SpPolicy.parse(good.replace("\"rev\":5", "\"rev\":6"), KEY, "tests"));
    }

    @Test
    void claveOInstanciaDistintaSeRechaza() {
        String good = json(5, true, true, "tests", KEY);
        assertNull(SpPolicy.parse(good, SpPolicy.fromHex("ff".repeat(32)), "tests"));
        assertNull(SpPolicy.parse(good, KEY, "otra"));
    }

    @Test
    void basuraSeRechaza() {
        assertNull(SpPolicy.parse("", KEY, "tests"));
        assertNull(SpPolicy.parse("{}", KEY, "tests"));
        assertNull(SpPolicy.parse("{\"rev\":1,\"block\":true,\"mods\":true,\"inst\":\"tests\",\"mac\":\"zz\"}", KEY, "tests"));
    }

    @Test
    void apagarLosModsAMitadDePartidaEsInmediatoYReactivarlosEsperaALaSalida(@TempDir File dir) throws Exception {
        SpPolicy policy = new SpPolicy(dir, KEY, "tests");
        File f = new File(dir, SpPolicy.FILE_NAME);
        Files.write(f.toPath(), json(1, false, false, "tests", KEY).getBytes(StandardCharsets.UTF_8));
        assertTrue(policy.poll());
        SpGuard.setSpForTests(true);
        assertFalse(SpGuard.vanilla());                       // en el mundo con los mods activos

        Files.write(f.toPath(), json(2, false, true, "tests", KEY).getBytes(StandardCharsets.UTF_8));
        f.setLastModified(f.lastModified() + 2000);
        assertTrue(policy.poll());
        assertTrue(SpGuard.vanilla());                        // apagarlos surte efecto al instante

        Files.write(f.toPath(), json(3, false, false, "tests", KEY).getBytes(StandardCharsets.UTF_8));
        f.setLastModified(f.lastModified() + 4000);
        assertTrue(policy.poll());
        assertTrue(SpGuard.vanilla());                        // reactivarlos NO: esperan a la salida del mundo
        SpGuard.afterStop();
        assertFalse(SpGuard.vanilla());
        SpGuard.setSpForTests(true);
        assertFalse(SpGuard.vanilla());                       // el siguiente mundo ya entra con los mods activos
    }

    @Test
    void pollAplicaSoloRevisionesNuevasYNuncaRelajaConUnArchivoRoto(@TempDir File dir) throws Exception {
        SpPolicy policy = new SpPolicy(dir, KEY, "tests");
        File f = new File(dir, SpPolicy.FILE_NAME);

        assertFalse(policy.poll());                                       // sin archivo
        Files.write(f.toPath(), json(10, true, true, "tests", KEY).getBytes(StandardCharsets.UTF_8));
        assertTrue(policy.poll());
        SpGuard.setSpForTests(true);
        assertTrue(SpGuard.vanilla());                                    // sp + mods apagados

        // reponer una revisión vieja y relajada NO surte efecto
        Files.write(f.toPath(), json(3, false, false, "tests", KEY).getBytes(StandardCharsets.UTF_8));
        f.setLastModified(f.lastModified() + 2000);
        assertFalse(policy.poll());
        assertTrue(SpGuard.vanilla());

        // un archivo roto tampoco relaja
        Files.write(f.toPath(), "{ roto".getBytes(StandardCharsets.UTF_8));
        f.setLastModified(f.lastModified() + 4000);
        assertFalse(policy.poll());
        assertTrue(SpGuard.vanilla());

        // una revisión nueva válida sí se aplica, pero los mods apagados en ESTE mundo siguen apagados hasta salir de él
        Files.write(f.toPath(), json(11, false, false, "tests", KEY).getBytes(StandardCharsets.UTF_8));
        f.setLastModified(f.lastModified() + 6000);
        assertTrue(policy.poll());
        assertTrue(SpGuard.vanilla());
        SpGuard.afterStop();
        assertFalse(SpGuard.vanilla());
    }
}
