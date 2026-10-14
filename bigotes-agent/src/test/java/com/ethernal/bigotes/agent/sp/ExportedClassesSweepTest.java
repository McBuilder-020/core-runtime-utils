package com.ethernal.bigotes.agent.sp;

import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.io.File;
import java.io.PrintWriter;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;

/**
 * Herramienta de desarrollo (se omite sin las variables de entorno): barre las clases YA FUSIONADAS que Mixin
 * exportó (-Dmixin.debug.export) y aplica el neutralizador, para ver qué handlers quedan sin resolver y por qué, sin
 * lanzar el juego. ETH_MIXIN_OUT = carpeta .mixin.out/class; ETH_MC_RAW = clases crudas intermediary (net/minecraft/...);
 * ETH_SWEEP_REPORT = archivo de salida.
 */
class ExportedClassesSweepTest {
    // Mixins de infraestructura que se conservan (aproximación por paquete; en el juego decide ModIndex + KeepList).
    private static final String[] INFRA = {
            "net.fabricmc.", "org.spongepowered.", "com.llamalad7.", "net.caffeinemc.", "me.jellysquid.", "net.irisshaders.",
            "malte0811.", "net.raphimc.", "dev.tr7zw.entityculling", "me.steinborn.", "dev.isxander.", "dev.kosmx.",
            "org.ladysnake.cca", "dev.onyxstudios.cca", "com.moulberry."};

    private static boolean infra(String mixin) {
        for (String p : INFRA) {
            if (mixin.startsWith(p)) return true;
        }
        return false;
    }

    @Test
    void barrido() throws Exception {
        String out = System.getenv("ETH_MIXIN_OUT");
        String raw = System.getenv("ETH_MC_RAW");
        String report = System.getenv("ETH_SWEEP_REPORT");
        assumeTrue(out != null && raw != null && report != null, "variables de barrido no definidas");
        Path outDir = new File(out).toPath();
        assumeTrue(Files.isDirectory(outDir));

        McTable table = McTable.forVersion("1.21.1");
        Map<String, Integer> reasons = new TreeMap<>();
        Map<String, java.util.List<String>> samples = new LinkedHashMap<>();
        int classes = 0;
        int gated = 0;
        int added = 0;
        int stateful = 0;
        int kept = 0;
        int failedParse = 0;

        try (PrintWriter w = new PrintWriter(new File(report), "UTF-8");
             Stream<Path> files = Files.walk(outDir)) {
            for (Path p : (Iterable<Path>) files.filter(f -> f.toString().endsWith(".class"))::iterator) {
                byte[] bytes = Files.readAllBytes(p);
                if (!HandlerGating.hasMarker(bytes)) continue;
                classes++;
                try {
                    HandlerGating.Result r = HandlerGating.apply(bytes, m -> !infra(m), name -> {
                        try {
                            Path rp = new File(raw, name + ".class").toPath();
                            return Files.exists(rp) ? Files.readAllBytes(rp) : null;
                        } catch (Exception e) {
                            return null;
                        }
                    }, table.stateTypes);
                    gated += r.gated;
                    added += r.added;
                    stateful += r.stateful;
                    kept += r.kept;
                    for (String u : r.unsupported) {
                        String name = u.substring(0, u.indexOf('('));
                        String kind = name.startsWith("redirect$") ? "redirect" : name.contains("$") ? name.substring(0, name.indexOf('$')) : "overwrite";
                        reasons.merge(kind, 1, Integer::sum);
                        samples.computeIfAbsent(kind, k -> new java.util.ArrayList<>()).add(p.getFileName() + " :: " + u);
                        if (kind.equals("redirect")) {
                            try {
                                Path rp = new File(raw, "net/minecraft/" + p.getFileName()).toPath();
                                if (Files.exists(rp)) {
                                    String hn = name.substring(0, name.length());
                                    samples.get(kind).add(HandlerGating.explainRedirect(bytes, Files.readAllBytes(rp), hn));
                                }
                            } catch (Exception ignored) {
                            }
                        }
                    }
                } catch (Throwable t) {
                    failedParse++;
                    w.println("FALLO " + p + ": " + t);
                }
            }
            w.println("clases con mixins: " + classes + " · neutralizados=" + gated + " · añadidos=" + added + " · de estado=" + stateful
                    + " · conservados(infra)=" + kept + " · errores=" + failedParse);
            w.println("sin neutralizar por tipo: " + reasons);
            for (Map.Entry<String, java.util.List<String>> e : samples.entrySet()) {
                w.println("--- " + e.getKey() + " (" + e.getValue().size() + ")");
                for (String s : e.getValue()) w.println("   " + s);
            }
        }
    }
}
