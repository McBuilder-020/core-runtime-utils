package com.ethernal.capes.agent;

import java.io.IOException;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Instant;

/** Log a fichero sin dependencias (slf4j no existe en premain). Nunca lanza. */
final class AgentLog {
    private static final long MAX_BYTES = 512 * 1024;
    private static Path file;

    private AgentLog() {}

    static synchronized void init(Path logFile) {
        try {
            Path abs = logFile.toAbsolutePath();
            Files.createDirectories(abs.getParent());
            if (Files.exists(abs) && Files.size(abs) > MAX_BYTES) Files.delete(abs);
            file = abs;
        } catch (IOException | RuntimeException e) {
            file = null;
        }
    }

    static void info(String msg) { write("INFO", msg); }

    static void warn(String msg) { write("WARN", msg); }

    static void error(String msg, Throwable t) {
        StringWriter sw = new StringWriter();
        if (t != null) t.printStackTrace(new PrintWriter(sw));
        write("ERROR", msg + (t == null ? "" : System.lineSeparator() + sw));
    }

    private static synchronized void write(String level, String msg) {
        if (file == null) return;
        try {
            String line = Instant.now() + " [" + level + "] [" + Thread.currentThread().getName() + "] "
                + msg + System.lineSeparator();
            Files.write(file, line.getBytes(StandardCharsets.UTF_8),
                StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException | RuntimeException ignored) {
            // un log que falla no debe afectar al juego
        }
    }

    /** Solo para tests. */
    static synchronized void reset() { file = null; }
}
