package com.ethernal.capes.agent;

import java.io.IOException;
import java.net.URI;
import java.net.URL;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Librerías REALES de cada versión de Minecraft (authlib incluida), descargadas de Mojang y cacheadas. */
final class Fixtures {
    record Era(String mc, String authlib, boolean mapEra, boolean servicesFactory, int javaMajor) {}

    /** mapEra: authlib ≤ 5.x (Map). servicesFactory: authlib 10.x (sin YggdrasilAuthenticationService). */
    static final List<Era> ERAS = List.of(
        new Era("1.20.1", "4.0.43", true, false, 17),
        new Era("1.20.2", "5.0.47", true, false, 17),
        new Era("1.20.4", "6.0.52", false, false, 17),
        new Era("1.21.1", "6.0.54", false, false, 21),
        new Era("1.21.11", "7.0.61", false, false, 21),
        new Era("26.3", "10.0.77", false, true, 25));

    private static final Path CACHE = Path.of(System.getProperty("fixtures.dir", "build/fixtures")).toAbsolutePath();
    private static final HttpClient HTTP = HttpClient.newBuilder()
        .followRedirects(HttpClient.Redirect.NORMAL).connectTimeout(Duration.ofSeconds(20)).build();
    private static final String MANIFEST = "https://launchermeta.mojang.com/mc/game/version_manifest_v2.json";

    private Fixtures() {}

    @SuppressWarnings("unchecked")
    static synchronized List<Path> libraries(String mc) throws Exception {
        Path manifest = fetch(MANIFEST, CACHE.resolve("version_manifest_v2.json"), null);
        String versionUrl = null;
        for (Object o : (List<Object>) MiniJson.parseObject(Files.readString(manifest)).get("versions")) {
            Map<String, Object> v = (Map<String, Object>) o;
            if (mc.equals(MiniJson.str(v, "id"))) versionUrl = MiniJson.str(v, "url");
        }
        if (versionUrl == null) throw new IllegalStateException("versión desconocida en el manifest de Mojang: " + mc);
        Map<String, Object> version = MiniJson.parseObject(Files.readString(fetch(versionUrl, CACHE.resolve("versions/" + mc + ".json"), null)));
        List<Path> out = new ArrayList<>();
        for (Object o : (List<Object>) version.get("libraries")) {
            Map<String, Object> lib = (Map<String, Object>) o;
            if (lib.containsKey("rules")) continue;                       // natives por sistema operativo
            Map<String, Object> artifact = MiniJson.obj(MiniJson.obj(lib, "downloads"), "artifact");
            if (artifact == null) continue;
            out.add(fetch(MiniJson.str(artifact, "url"), CACHE.resolve("libs/" + MiniJson.str(artifact, "path")), MiniJson.str(artifact, "sha1")));
        }
        return out;
    }

    /** Una authlib del catálogo de Minecraft: su versión, la PRIMERA versión de Minecraft que la trae y su jar. */
    record CatalogEntry(String authlib, String mc, Path jar) {
        @Override
        public String toString() {
            return authlib + " (desde Minecraft " + mc + ")";
        }
    }

    private static final String CATALOG_FROM = "1.20.1";
    private static final String AUTHLIB_COORDS = "com.mojang:authlib:";

    /**
     * Todas las authlib DISTINTAS que traen las versiones estables de Minecraft publicadas desde {@code 1.20.1}, según el
     * manifest ACTUAL de Mojang (no el que haya en caché: la ventana del catálogo del launcher se desplaza con cada
     * release y esto existe para enterarse antes que los usuarios). Sin red usa el manifest cacheado, si lo hay.
     */
    @SuppressWarnings("unchecked")
    static synchronized List<CatalogEntry> catalog() throws Exception {
        Path manifest = fetchFresh(MANIFEST, CACHE.resolve("version_manifest_v2.catalog.json"));
        List<Map<String, Object>> releases = new ArrayList<>();
        OffsetDateTime since = null;
        for (Object o : (List<Object>) MiniJson.parseObject(Files.readString(manifest)).get("versions")) {
            Map<String, Object> v = (Map<String, Object>) o;
            if (CATALOG_FROM.equals(MiniJson.str(v, "id"))) since = OffsetDateTime.parse(MiniJson.str(v, "releaseTime"));
            if ("release".equals(MiniJson.str(v, "type"))) releases.add(v);
        }
        if (since == null) throw new IllegalStateException(CATALOG_FROM + " no está en el manifest de Mojang");
        final OffsetDateTime from = since;
        releases.removeIf(v -> OffsetDateTime.parse(MiniJson.str(v, "releaseTime")).isBefore(from));
        releases.sort(Comparator.comparing(v -> OffsetDateTime.parse(MiniJson.str(v, "releaseTime"))));

        Map<String, CatalogEntry> byAuthlib = new LinkedHashMap<>();       // de la más antigua a la más nueva
        for (Map<String, Object> release : releases) {
            String id = MiniJson.str(release, "id");
            Map<String, Object> version = MiniJson.parseObject(Files.readString(fetch(MiniJson.str(release, "url"), CACHE.resolve("versions/" + id + ".json"), null)));
            for (Object o : (List<Object>) version.get("libraries")) {
                Map<String, Object> lib = (Map<String, Object>) o;
                String name = MiniJson.str(lib, "name");
                if (name == null || !name.startsWith(AUTHLIB_COORDS)) continue;
                String authlib = name.substring(AUTHLIB_COORDS.length());
                if (byAuthlib.containsKey(authlib)) continue;
                Map<String, Object> artifact = MiniJson.obj(MiniJson.obj(lib, "downloads"), "artifact");
                Path jar = fetch(MiniJson.str(artifact, "url"), CACHE.resolve("libs/" + MiniJson.str(artifact, "path")), MiniJson.str(artifact, "sha1"));
                byAuthlib.put(authlib, new CatalogEntry(authlib, id, jar));
            }
        }
        return new ArrayList<>(byAuthlib.values());
    }

    /** Descarga siempre; si falla (sin red) y hay una copia en caché, usa esa. */
    private static Path fetchFresh(String url, Path dest) throws Exception {
        Files.createDirectories(dest.getParent());
        Path tmp = dest.resolveSibling(dest.getFileName() + ".part");
        try {
            HttpResponse<Path> r = HTTP.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofMinutes(1)).build(),
                HttpResponse.BodyHandlers.ofFile(tmp));
            if (r.statusCode() != 200) throw new IOException("HTTP " + r.statusCode() + ": " + url);
            Files.move(tmp, dest, StandardCopyOption.REPLACE_EXISTING);
            return dest;
        } catch (Exception e) {
            Files.deleteIfExists(tmp);
            if (Files.isRegularFile(dest)) {
                System.err.println("[Fixtures] sin red para " + url + " (" + e + "): se usa la copia en caché");
                return dest;
            }
            throw e;
        }
    }

    static Path authlibJar(Era era) throws Exception {
        for (Path p : libraries(era.mc())) {
            if (p.getFileName().toString().equals("authlib-" + era.authlib() + ".jar")) return p;
        }
        throw new IllegalStateException("authlib-" + era.authlib() + ".jar no está entre las librerías de " + era.mc());
    }

    static URL[] urls(List<Path> jars) throws IOException {
        URL[] u = new URL[jars.size()];
        for (int i = 0; i < u.length; i++) u[i] = jars.get(i).toUri().toURL();
        return u;
    }

    private static Path fetch(String url, Path dest, String sha1) throws Exception {
        if (Files.isRegularFile(dest) && (sha1 == null || sha1(dest).equals(sha1))) return dest;
        Files.createDirectories(dest.getParent());
        Exception last = null;
        for (int attempt = 1; attempt <= 3; attempt++) {
            try {
                HttpResponse<Path> r = HTTP.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofMinutes(2)).build(),
                    HttpResponse.BodyHandlers.ofFile(dest));
                if (r.statusCode() == 200 && (sha1 == null || sha1(dest).equals(sha1))) return dest;
                last = new IOException("HTTP " + r.statusCode() + " o sha1 distinto: " + url);
            } catch (Exception e) {
                last = e;
            }
            Thread.sleep(1500L * attempt);
        }
        throw last;
    }

    private static String sha1(Path p) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-1").digest(Files.readAllBytes(p)));
    }
}
