package com.ethernal.bigotes.agent.sp;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class SpBackupTest {
    @TempDir
    Path tmp;
    Path state;
    Path world;

    @BeforeEach
    void setUp() throws IOException {
        state = Files.createDirectories(tmp.resolve("state"));
        SpBackup.init(state);
        world = Files.createDirectories(tmp.resolve("saves").resolve("Mi Mundo"));
        Files.write(world.resolve("level.dat"), "level".getBytes(StandardCharsets.UTF_8));
        Files.write(world.resolve("session.lock"), "lock".getBytes(StandardCharsets.UTF_8));
        Path region = Files.createDirectories(world.resolve("region"));
        Files.write(region.resolve("r.0.0.mca"), new byte[]{1, 2, 3, 4});
        Files.setLastModifiedTime(world.resolve("level.dat"), FileTime.fromMillis(1_700_000_000_000L));
    }

    @AfterEach
    void tearDown() {
        SpBackup.resetForTests();
    }

    private List<Path> backups() throws IOException {
        Path dir = state.resolve("world-backups").resolve("Mi Mundo");
        if (!Files.isDirectory(dir)) return new ArrayList<>();
        try (Stream<Path> s = Files.list(dir)) {
            List<Path> out = new ArrayList<>();
            s.filter(p -> Files.isDirectory(p)).forEach(out::add);
            return out;
        }
    }

    @Test
    void unMundoConDatosSeCopiaEnteroMenosElCandado() throws IOException {
        assertTrue(SpBackup.ensure(world, "Mi Mundo"));
        List<Path> b = backups();
        assertEquals(1, b.size());
        assertTrue(Files.exists(b.get(0).resolve("level.dat")));
        assertEquals(4, Files.readAllBytes(b.get(0).resolve("region").resolve("r.0.0.mca")).length);
        assertFalse(Files.exists(b.get(0).resolve("session.lock")), "el candado lo retiene el juego y no se copia");
        assertTrue(Files.exists(world.resolve("level.dat")), "el mundo original no se toca");
    }

    @Test
    void unMundoNuevoNoNecesitaCopia() throws IOException {
        Path nuevo = Files.createDirectories(tmp.resolve("saves").resolve("Nuevo"));
        Files.write(nuevo.resolve("session.lock"), "lock".getBytes(StandardCharsets.UTF_8));
        assertTrue(SpBackup.ensure(nuevo, "Nuevo"));
        assertTrue(SpBackup.ensure(tmp.resolve("saves").resolve("NoExiste"), "NoExiste"));
        assertEquals(0, backups().size());
    }

    @Test
    void unMundoConDatosPeroSinLevelDatSeCopiaIgual() throws IOException {
        Files.delete(world.resolve("level.dat"));
        assertTrue(SpBackup.ensure(world, "Mi Mundo"));
        assertEquals(1, backups().size(), "con datos y sin level.dat NO se toma por nuevo");
    }

    @Test
    void siLaRutaNoEsLaDelMundoNoSeQuitaNada() throws IOException {
        assertFalse(SpBackup.ensure(world, "Otro Mundo"));
        assertFalse(SpBackup.ensure(tmp.resolve("saves"), "Mi Mundo"));
        assertEquals(0, backups().size());
    }

    @Test
    void unMundoQueYaDejoUnaSesionSinModsNoSeVuelveACopiar() throws IOException {
        assertTrue(SpBackup.ensure(world, "Mi Mundo"));
        // la sesión sin mods guarda el mundo: level.dat cambia de fecha y se marca
        long atStart = SpBackup.levelMtime(world);
        Files.setLastModifiedTime(world.resolve("level.dat"), FileTime.fromMillis(1_700_000_500_000L));
        SpBackup.markStripped(world, "Mi Mundo", atStart);
        assertTrue(SpBackup.ensure(world, "Mi Mundo"));
        assertEquals(1, backups().size(), "no hay copia nueva: el mundo sigue como lo dejó la sesión sin mods");
    }

    @Test
    void siElMundoSeGuardoDespuesConModsActivosVuelveACopiarse() throws IOException, InterruptedException {
        assertTrue(SpBackup.ensure(world, "Mi Mundo"));
        long atStart = SpBackup.levelMtime(world);
        Files.setLastModifiedTime(world.resolve("level.dat"), FileTime.fromMillis(1_700_000_500_000L));
        SpBackup.markStripped(world, "Mi Mundo", atStart);
        // se juega con los mods activos: level.dat cambia
        Files.setLastModifiedTime(world.resolve("level.dat"), FileTime.fromMillis(1_700_009_000_000L));
        Thread.sleep(1100);   // los nombres de las copias son segundos
        assertTrue(SpBackup.ensure(world, "Mi Mundo"));
        assertEquals(2, backups().size());
    }

    @Test
    void unaSesionQueNoGuardoNadaNoMarcaElMundoComoLimpio() throws IOException {
        long atStart = SpBackup.levelMtime(world);
        SpBackup.markStripped(world, "Mi Mundo", atStart);   // level.dat no cambió
        assertEquals(-2L, SpBackup.readMarker(state.resolve("world-backups").resolve("Mi Mundo")));
    }

    @Test
    void soloSeConservanLasCopiasMasRecientes() throws IOException, InterruptedException {
        for (int i = 0; i < SpBackup.KEEP + 2; i++) {
            Files.setLastModifiedTime(world.resolve("level.dat"), FileTime.fromMillis(1_700_000_000_000L + i * 1000L));
            assertTrue(SpBackup.ensure(world, "Mi Mundo"));
            Thread.sleep(1100);
        }
        assertEquals(SpBackup.KEEP, backups().size());
    }

    @Test
    void sinCarpetaDeEstadoNoSeQuitaNada() {
        SpBackup.init(null);
        assertFalse(SpBackup.ensure(world, "Mi Mundo"));
    }

    @Test
    void nombresDeMundoPeligrososSeRechazan() {
        assertFalse(SpBackup.isPlainName("../otro"));
        assertFalse(SpBackup.isPlainName(".."));
        assertFalse(SpBackup.isPlainName("a/b"));
        assertFalse(SpBackup.isPlainName("a\\b"));
        assertFalse(SpBackup.isPlainName("C:x"));
        assertFalse(SpBackup.isPlainName(""));
        assertFalse(SpBackup.isPlainName(null));
        assertTrue(SpBackup.isPlainName("Mi Mundo (1)"));
        assertFalse(SpBackup.ensure(world, "../escape"));
    }

    @Test
    void siLaCopiaNoSePuedeHacerNoSeQuitaNada() throws IOException {
        // la carpeta de copias es un ARCHIVO: no se puede crear nada dentro y el resultado debe ser false, sin excepciones
        Files.write(state.resolve("world-backups"), new byte[]{1});
        assertFalse(SpBackup.ensure(world, "Mi Mundo"));
    }
}
