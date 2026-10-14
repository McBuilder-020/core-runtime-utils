package com.ethernal.capes.agent;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;
import java.util.regex.Pattern;

/**
 * Estado que el launcher escribe en capes-state.json. Inmutable.
 * {@code equippedCape} es una capa de Ethernal; {@code mojangChoice} la decisión sobre la capa oficial
 * (null = el launcher no opina, así que vale lo que devuelva Mojang).
 */
record CapeState(String apiBaseUrl, String ownerUuid, CapeInfo equippedCape, MojangChoice mojangChoice) {
    static final String DEFAULT_API = "https://api.ethernalstudios.com";
    private static final Pattern UUID32 = Pattern.compile("[0-9a-f]{32}");

    CapeState(String apiBaseUrl, String ownerUuid, CapeInfo equippedCape) {
        this(apiBaseUrl, ownerUuid, equippedCape, null);
    }

    static CapeState empty() {
        return new CapeState(DEFAULT_API, null, null);
    }

    /** 32 hex en minúsculas sin guiones, o null si no es un UUID. */
    static String normalizeUuid(String raw) {
        if (raw == null) return null;
        String u = raw.replace("-", "").trim().toLowerCase(Locale.ROOT);
        return UUID32.matcher(u).matches() ? u : null;
    }

    static Path resolvePath() {
        return resolvePath(System::getenv, System::getProperty);
    }

    static Path resolvePath(Function<String, String> env, Function<String, String> prop) {
        String fromEnv = env.apply("ETHERNAL_CAPES_STATE");
        if (fromEnv != null && !fromEnv.isBlank()) return Paths.get(fromEnv);
        String home = prop.apply("user.home");
        if (home == null) home = "";
        String os = String.valueOf(prop.apply("os.name")).toLowerCase(Locale.ROOT);
        Path base;
        if (os.contains("win")) {
            String appData = env.apply("APPDATA");
            base = (appData != null && !appData.isBlank()) ? Paths.get(appData) : Paths.get(home);
        } else if (os.contains("mac")) {
            base = Paths.get(home, "Library", "Application Support");
        } else {
            base = Paths.get(home);
        }
        return base.resolve(".ethernalclient").resolve("capes-state.json");
    }

    /** Nunca lanza: ante fichero ausente, vacío o corrupto devuelve {@link #empty()}. */
    static CapeState load(Path path) {
        try {
            if (!Files.isRegularFile(path)) return empty();
            String body = Files.readString(path);
            if (body.isBlank()) return empty();
            Map<String, Object> root = MiniJson.parseObject(body);
            String api = MiniJson.str(root, "apiBaseUrl");
            if (api == null || !(api.startsWith("https://") || api.startsWith("http://"))) api = DEFAULT_API;
            String owner = normalizeUuid(MiniJson.str(root, "ownerUuid"));
            CapeInfo cape = null;
            Map<String, Object> c = MiniJson.obj(root, "equippedCape");
            if (c != null) {
                Double frameCountNum = MiniJson.num(c, "frameCount");
                cape = CapeInfo.validated(MiniJson.str(c, "capeId"), MiniJson.str(c, "slug"),
                    MiniJson.str(c, "name"), MiniJson.str(c, "sha256"), MiniJson.str(c, "publicUrl"),
                    MiniJson.str(c, "kind"), frameCountNum == null ? null : frameCountNum.intValue());
            }
            Map<String, Object> m = MiniJson.obj(root, "mojangChoice");
            MojangChoice choice = m == null ? null
                : MojangChoice.validated(MiniJson.str(m, "mode"), MiniJson.str(m, "url"), MiniJson.num(m, "changedAt"));
            return new CapeState(api, owner, cape, choice);
        } catch (IOException | RuntimeException e) {
            AgentLog.warn("no se pudo leer " + path + ": " + e.getMessage());
            return empty();
        }
    }
}
