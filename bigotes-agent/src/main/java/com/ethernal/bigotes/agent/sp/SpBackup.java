package com.ethernal.bigotes.agent.sp;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * Copia de seguridad de un mundo ANTES de abrirlo con los mods apagados.
 *
 * Quitar el contenido de los mods de un mundo (bloques, entidades, items) es destructivo: al guardar, lo quitado no
 * vuelve. Por eso solo se quita si hay una copia entera del mundo tal como estaba. Las copias viven en la carpeta de
 * estado del launcher (nunca dentro de {@code instances/<id>/}, donde solo va lo del juego), bajo
 * {@code world-backups/<mundo>/<fecha>/}, y se conservan las {@link #KEEP} más recientes.
 *
 * No se repite la copia mientras el mundo siga tal como lo dejó la última sesión con los mods apagados (marcador
 * {@code stripped.mtime} con la fecha de {@code level.dat}): ese mundo ya no tiene nada que perder.
 */
final class SpBackup {
    static final int KEEP = 2;
    private static final Pattern STAMP = Pattern.compile("\\d{8}-\\d{6}");
    private static final DateTimeFormatter FMT = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss");
    private static final long SPACE_MARGIN = 256L * 1024 * 1024;
    static final String MARKER = "stripped.mtime";

    private static volatile Path root;

    private SpBackup() {}

    static void init(Path stateDir) {
        root = stateDir == null ? null : stateDir.resolve("world-backups");
    }

    /** Fecha de level.dat (o -1 si el mundo aún no existe). */
    static long levelMtime(Path world) {
        try {
            Path dat = world.resolve("level.dat");
            return Files.exists(dat) ? Files.getLastModifiedTime(dat).toMillis() : -1L;
        } catch (IOException e) {
            return -1L;
        }
    }

    /**
     * @return true si se puede quitar contenido de este mundo: es nuevo, ya quedó como lo dejó una sesión sin mods, o
     * se hizo una copia completa. false = no hay copia segura y el mundo se abre SIN quitarle nada.
     */
    static boolean ensure(Path world, String levelId) {
        try {
            Path base = root;
            if (base == null || world == null || !isPlainName(levelId)) {
                SpLog.log("copia de seguridad: ruta no disponible, no se quita contenido del mundo");
                return false;
            }
            // La carpeta del mundo tiene que ser la del mundo que se abre: si la ruta no cuadra, no hay copia segura.
            if (world.getFileName() == null || !world.getFileName().toString().equals(levelId)) {
                SpLog.log("copia de seguridad: la ruta '" + world + "' no corresponde al mundo '" + levelId + "', no se quita contenido");
                return false;
            }
            if (isEmptyWorld(world)) return true;                     // mundo nuevo: no hay nada que perder
            long mtime = levelMtime(world);
            Path dir = base.resolve(levelId);
            if (mtime >= 0 && mtime == readMarker(dir)) return true;  // ya lo guardó una sesión sin mods

            long size = sizeOf(world);
            long free = Files.getFileStore(base.getParent() != null ? base.getParent() : base).getUsableSpace();
            if (free < size + SPACE_MARGIN) {
                SpLog.log("copia de seguridad: faltan " + ((size + SPACE_MARGIN - free) >> 20) + " MB de disco para copiar '"
                        + levelId + "' (" + (size >> 20) + " MB) → el mundo se abre SIN quitarle contenido de mods");
                return false;
            }
            Files.createDirectories(dir);
            String stamp = LocalDateTime.now().format(FMT);
            Path tmp = dir.resolve(".tmp-" + stamp);
            Path done = dir.resolve(stamp);
            long t0 = System.nanoTime();
            try {
                copyTree(world, tmp);
                Files.move(tmp, done, StandardCopyOption.ATOMIC_MOVE);
            } catch (IOException | RuntimeException e) {
                deleteTree(tmp);
                SpLog.log("copia de seguridad de '" + levelId + "' FALLÓ (" + e + ") → el mundo se abre SIN quitarle contenido de mods");
                return false;
            }
            SpLog.log("copia de seguridad de '" + levelId + "' hecha: " + done + " (" + (size >> 20) + " MB, "
                    + ((System.nanoTime() - t0) / 1_000_000) + " ms)");
            prune(dir);
            return true;
        } catch (Throwable t) {
            SpLog.log("copia de seguridad: error inesperado (" + t + ") → el mundo se abre SIN quitarle contenido de mods");
            return false;
        }
    }

    /** Tras cerrar una sesión sin mods que GUARDÓ el mundo: ese estado ya no necesita copia. */
    static void markStripped(Path world, String levelId, long mtimeAtStart) {
        try {
            Path base = root;
            if (base == null || world == null || !isPlainName(levelId)) return;
            long now = levelMtime(world);
            if (now < 0 || now == mtimeAtStart) return;               // no se guardó nada: el mundo sigue como estaba
            Path dir = base.resolve(levelId);
            Files.createDirectories(dir);
            Files.write(dir.resolve(MARKER), Long.toString(now).getBytes(StandardCharsets.UTF_8));
        } catch (Throwable t) {
            SpLog.log("no se pudo escribir el marcador de '" + levelId + "': " + t);
        }
    }

    static long readMarker(Path dir) {
        try {
            Path m = dir.resolve(MARKER);
            if (!Files.exists(m)) return -2L;
            return Long.parseLong(new String(Files.readAllBytes(m), StandardCharsets.UTF_8).trim());
        } catch (Throwable t) {
            return -2L;
        }
    }

    /** Un mundo que aún no existe en el disco (sin carpeta, o solo con el candado): no hay nada que perder. */
    static boolean isEmptyWorld(Path world) {
        if (!Files.exists(world)) return true;
        if (!Files.isDirectory(world)) return false;
        try (Stream<Path> s = Files.list(world)) {
            return s.allMatch(p -> p.getFileName().toString().equals("session.lock"));
        } catch (IOException e) {
            return false;
        }
    }

    /** Nombre de carpeta de mundo usable como subcarpeta (sin separadores ni '..'). */
    static boolean isPlainName(String s) {
        return s != null && !s.isEmpty() && !s.equals(".") && !s.equals("..") && s.indexOf('/') < 0 && s.indexOf('\\') < 0
                && s.indexOf(':') < 0 && s.indexOf('\0') < 0;
    }

    private static long sizeOf(Path dir) throws IOException {
        AtomicLong total = new AtomicLong();
        Files.walkFileTree(dir, new SimpleFileVisitor<Path>() {
            @Override
            public FileVisitResult visitFile(Path f, BasicFileAttributes a) {
                total.addAndGet(a.size());
                return FileVisitResult.CONTINUE;
            }
        });
        return total.get();
    }

    private static void copyTree(Path from, Path to) throws IOException {
        Files.walkFileTree(from, new SimpleFileVisitor<Path>() {
            @Override
            public FileVisitResult preVisitDirectory(Path d, BasicFileAttributes a) throws IOException {
                Files.createDirectories(to.resolve(from.relativize(d).toString()));
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult visitFile(Path f, BasicFileAttributes a) throws IOException {
                if (f.getFileName().toString().equals("session.lock")) return FileVisitResult.CONTINUE;   // lo retiene el juego
                Files.copy(f, to.resolve(from.relativize(f).toString()), StandardCopyOption.COPY_ATTRIBUTES);
                return FileVisitResult.CONTINUE;
            }
        });
    }

    /** Deja solo las {@link #KEEP} copias más recientes (los nombres son fechas, así que ordenan solos). */
    private static void prune(Path dir) {
        try (Stream<Path> s = Files.list(dir)) {
            List<Path> backups = new ArrayList<>();
            s.filter(p -> Files.isDirectory(p) && STAMP.matcher(p.getFileName().toString()).matches()).forEach(backups::add);
            Collections.sort(backups);
            for (int i = 0; i < backups.size() - KEEP; i++) deleteTree(backups.get(i));
        } catch (IOException e) {
            SpLog.log("no se pudieron podar las copias antiguas: " + e);
        }
    }

    private static void deleteTree(Path p) {
        try {
            if (!Files.exists(p)) return;
            Files.walkFileTree(p, new SimpleFileVisitor<Path>() {
                @Override
                public FileVisitResult visitFile(Path f, BasicFileAttributes a) throws IOException {
                    Files.deleteIfExists(f);
                    return FileVisitResult.CONTINUE;
                }

                @Override
                public FileVisitResult postVisitDirectory(Path d, IOException e) throws IOException {
                    Files.deleteIfExists(d);
                    return FileVisitResult.CONTINUE;
                }
            });
        } catch (IOException ignored) {
            // basura en la carpeta de estado: no afecta al juego
        }
    }

    // ------------------------------------------------------------------ solo pruebas

    static void resetForTests() {
        root = null;
    }
}
