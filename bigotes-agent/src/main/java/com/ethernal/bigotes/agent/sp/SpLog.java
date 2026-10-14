package com.ethernal.bigotes.agent.sp;

import java.io.File;
import java.io.FileWriter;
import java.io.IOException;

/** Log del control de singleplayer: mismo bigotes-agent.log que el anticheat, en la carpeta de estado. */
final class SpLog {
    private static volatile File file;

    private SpLog() {}

    static void init(File logFile) {
        file = logFile;
    }

    static synchronized void log(String msg) {
        File f = file;
        if (f == null) return;
        try {
            File parent = f.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            try (FileWriter w = new FileWriter(f, true)) {
                w.write("[sp] ");
                w.write(msg);
                w.write(System.lineSeparator());
            }
        } catch (IOException ignored) {
            // un fallo de log nunca debe afectar al juego
        }
    }
}
