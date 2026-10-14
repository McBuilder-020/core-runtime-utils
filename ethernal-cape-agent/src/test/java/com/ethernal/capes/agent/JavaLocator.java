package com.ethernal.capes.agent;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;
import java.util.stream.Stream;

/** Localiza un JDK de una versión mayor concreta (para probar con el Java que usa cada versión de Minecraft). */
final class JavaLocator {
    private JavaLocator() {}

    static Optional<Path> find(int major) {
        if (Runtime.version().feature() == major) return Optional.of(Path.of(System.getProperty("java.home")));
        for (String env : new String[] {"JAVA_HOME_" + major + "_X64", "JAVA_HOME_" + major + "_ARM64", "JAVA_HOME_" + major}) {
            String v = System.getenv(env);
            if (v != null && Files.isRegularFile(bin(Path.of(v)))) return Optional.of(Path.of(v));
        }
        for (String root : new String[] {"C:\\Program Files\\Eclipse Adoptium", "/usr/lib/jvm", "/Library/Java/JavaVirtualMachines"}) {
            Path r = Path.of(root);
            if (!Files.isDirectory(r)) continue;
            try (Stream<Path> s = Files.list(r)) {
                Optional<Path> hit = s.filter(p -> p.getFileName().toString().matches(".*(jdk-?|java-|temurin-)" + major + "([.\\-+_].*)?"))
                    .filter(p -> Files.isRegularFile(bin(p)) || Files.isRegularFile(bin(p.resolve("Contents/Home"))))
                    .findFirst();
                if (hit.isPresent()) return Optional.of(Files.isRegularFile(bin(hit.get())) ? hit.get() : hit.get().resolve("Contents/Home"));
            } catch (Exception ignored) { }
        }
        return Optional.empty();
    }

    static Path bin(Path home) {
        return home.resolve("bin").resolve(File.separatorChar == '\\' ? "java.exe" : "java");
    }
}
