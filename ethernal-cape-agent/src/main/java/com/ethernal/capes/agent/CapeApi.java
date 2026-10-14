package com.ethernal.capes.agent;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * GET {base}/api/capes/lookup?uuid=... Solo java.base (HttpURLConnection): este código vive en
 * el classpath de arranque, donde java.net.http no es visible.
 *
 * Tri-estado, clave para no parpadear: NO_CAPE (estable) se distingue de ERROR (transitorio);
 * el llamador conserva la capa anterior ante ERROR.
 *
 * Esta consulta bloquea el hilo que la hace (el de carga de skins), así que tiene un PLAZO TOTAL: los timeouts de
 * HttpURLConnection son por operación (conectar, cada lectura), y un servidor que gotea un byte cada pocos segundos
 * los reinicia indefinidamente. El plazo cubre conexión, redirecciones y cuerpo; las redirecciones se siguen a mano
 * (como mucho {@value #MAX_REDIRECTS}) en vez de las 20 que seguiría el JDK. Limitación conocida: un timeout de
 * lectura ya iniciado no se interrumpe, así que el plazo puede excederse, como mucho, en un timeout de lectura.
 */
final class CapeApi {
    private static final int CONNECT_TIMEOUT_MS = 6_000;
    private static final int READ_TIMEOUT_MS = 8_000;
    /** Plazo total de una consulta (conexión + redirecciones + cuerpo). */
    static final long TOTAL_TIMEOUT_MS = 10_000;
    static final int MAX_REDIRECTS = 3;
    private static final int MAX_BODY = 64 * 1024;
    private static final String USER_AGENT = "EthernalCapeAgent/1.0 (+https://ethernalstudios.com)";

    private CapeApi() {}

    enum Status { HAS_CAPE, NO_CAPE, ERROR }

    record Result(Status status, CapeInfo cape) {
        static Result hasCape(CapeInfo c) { return new Result(Status.HAS_CAPE, c); }
        static Result noCape() { return new Result(Status.NO_CAPE, null); }
        static Result error() { return new Result(Status.ERROR, null); }
    }

    /** Síncrono; llamar fuera del hilo de render. Nunca lanza. */
    static Result lookup(String baseUrl, String uuid) {
        return lookup(baseUrl, uuid, TOTAL_TIMEOUT_MS);
    }

    /** Como {@link #lookup(String, String)} con el plazo total indicado (las pruebas lo acortan). */
    static Result lookup(String baseUrl, String uuid, long totalTimeoutMs) {
        if (baseUrl == null || uuid == null || !uuid.matches("[0-9a-f]{32}")) return Result.error();
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(totalTimeoutMs);
        HttpURLConnection c = null;
        try {
            String base = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
            URL url = URI.create(base + "/api/capes/lookup?uuid=" + uuid).toURL();
            String body = null;
            for (int redirects = 0; body == null; redirects++) {
                c = open(url, deadline);
                int code = c.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    if (redirects >= MAX_REDIRECTS) throw new IOException("más de " + MAX_REDIRECTS + " redirecciones");
                    url = redirectTarget(url, c.getHeaderField("Location"));
                    c.disconnect();
                    continue;
                }
                if (code != 200) return Result.error();
                body = readBody(c, deadline);
            }
            Map<String, Object> root = MiniJson.parseObject(body);
            if (!root.containsKey("cape")) return Result.error();
            Object capeNode = root.get("cape");
            if (capeNode == null) return Result.noCape();
            Map<String, Object> cape = MiniJson.obj(root, "cape");
            if (cape == null) return Result.error();
            Double frameCountNum = MiniJson.num(cape, "frame_count");
            CapeInfo info = CapeInfo.validated(MiniJson.str(cape, "id"), MiniJson.str(cape, "slug"),
                MiniJson.str(cape, "name"), MiniJson.str(cape, "sha256"), MiniJson.str(cape, "public_url"),
                MiniJson.str(cape, "kind"), frameCountNum == null ? null : frameCountNum.intValue());
            return info == null ? Result.error() : Result.hasCape(info);
        } catch (Exception e) {
            AgentLog.warn("lookup " + uuid + " falló: " + e);
            return Result.error();
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Abre la conexión con timeouts que nunca superan lo que queda del plazo total. */
    private static HttpURLConnection open(URL url, long deadline) throws IOException {
        long remainingMs = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime());
        if (remainingMs <= 0) throw new IOException("plazo total agotado");
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        c.setConnectTimeout((int) Math.min(CONNECT_TIMEOUT_MS, remainingMs));   // 0 significaría "sin límite": remainingMs >= 1
        c.setReadTimeout((int) Math.min(READ_TIMEOUT_MS, remainingMs));
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("User-Agent", USER_AGENT);
        c.setRequestProperty("Accept", "application/json");
        return c;
    }

    /** Destino de una redirección: http(s) únicamente y sin degradar de https a http. */
    private static URL redirectTarget(URL from, String location) throws IOException {
        if (location == null || location.isBlank()) throw new IOException("redirección sin Location");
        URL to = URI.create(from.toString()).resolve(location.trim()).toURL();
        String proto = to.getProtocol();
        if (!proto.equals("http") && !proto.equals("https")) throw new IOException("redirección a " + proto);
        if (from.getProtocol().equals("https") && proto.equals("http")) throw new IOException("redirección de https a http");
        return to;
    }

    /** Lee hasta MAX_BODY bytes comprobando el plazo total entre lecturas. */
    private static String readBody(HttpURLConnection c, long deadline) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        try (InputStream in = c.getInputStream()) {
            while (out.size() < MAX_BODY) {
                if (System.nanoTime() - deadline >= 0) throw new IOException("plazo total agotado leyendo la respuesta");
                int n = in.read(buf, 0, Math.min(buf.length, MAX_BODY - out.size()));
                if (n < 0) break;
                out.write(buf, 0, n);
            }
        }
        return out.toString(StandardCharsets.UTF_8);
    }
}
