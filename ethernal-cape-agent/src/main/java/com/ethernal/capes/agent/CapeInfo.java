package com.ethernal.capes.agent;

/**
 * Capa equipada tal como la describen el state del launcher y el endpoint de lookup.
 * kind/frameCount son nuevos (capas animadas); ausentes en JSON viejo o de tests => estática.
 */
record CapeInfo(String capeId, String slug, String name, String sha256, String publicUrl,
                 String kind, Integer frameCount) {

    boolean isAnimated() {
        return "animated".equals(kind) && frameCount != null && frameCount > 0;
    }

    /** null si algún campo obligatorio no es válido. slug, name, kind y frameCount son opcionales. */
    static CapeInfo validated(String capeId, String slug, String name, String sha256, String publicUrl,
                               String kind, Integer frameCount) {
        if (capeId == null || !capeId.matches("[a-zA-Z0-9_-]{1,64}")) return null;
        if (sha256 == null || !sha256.matches("[a-f0-9]{64}")) return null;
        if (publicUrl == null || !(publicUrl.startsWith("https://") || publicUrl.startsWith("http://"))) return null;
        String normalizedKind = "animated".equals(kind) ? "animated" : "static";
        Integer normalizedFrames = (frameCount != null && frameCount > 0) ? frameCount : null;
        return new CapeInfo(capeId, slug == null ? "" : slug, name == null ? "" : name, sha256, publicUrl,
            normalizedKind, normalizedFrames);
    }

    /** Compatibilidad: capas estáticas (la mayoría de los call sites no necesitan kind/frameCount). */
    static CapeInfo validated(String capeId, String slug, String name, String sha256, String publicUrl) {
        return validated(capeId, slug, name, sha256, publicUrl, null, null);
    }
}
