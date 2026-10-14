package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class CapeApiTest {
    private static final String UUID = "0123456789abcdef0123456789abcdef";
    private static final String SHA = "b".repeat(64);

    private HttpServer server;
    private String base;
    private volatile int status = 200;
    private volatile String body = "";
    private final AtomicReference<String> query = new AtomicReference<>();
    private final AtomicReference<String> userAgent = new AtomicReference<>();

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/capes/lookup", ex -> {
            query.set(ex.getRequestURI().getQuery());
            userAgent.set(ex.getRequestHeaders().getFirst("User-Agent"));
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(status, b.length == 0 ? -1 : b.length);
            if (b.length > 0) try (OutputStream os = ex.getResponseBody()) { os.write(b); }
            ex.close();
        });
        server.start();
        base = "http://127.0.0.1:" + server.getAddress().getPort();
    }

    @AfterEach
    void stop() { server.stop(0); }

    @Test
    void hasCape() {
        body = "{\"uuid\":\"" + UUID + "\",\"cape\":{\"id\":\"cape1\",\"slug\":\"s\",\"name\":\"N\","
            + "\"sha256\":\"" + SHA + "\",\"public_url\":\"https://cdn.example/capes/cape1/texture-bbbbbbbbbbbb.png\"}}";
        CapeApi.Result r = CapeApi.lookup(base, UUID);
        assertEquals(CapeApi.Status.HAS_CAPE, r.status());
        assertEquals("cape1", r.cape().capeId());
        assertEquals("https://cdn.example/capes/cape1/texture-bbbbbbbbbbbb.png", r.cape().publicUrl());
        assertEquals("uuid=" + UUID, query.get());
        assertTrue(userAgent.get().startsWith("EthernalCapeAgent/"));
    }

    @Test
    void noCape() {
        body = "{\"uuid\":\"" + UUID + "\",\"cape\":null}";
        assertEquals(CapeApi.Status.NO_CAPE, CapeApi.lookup(base, UUID).status());
    }

    @Test
    void trailingSlashInBaseUrlIsTolerated() {
        body = "{\"uuid\":\"" + UUID + "\",\"cape\":null}";
        assertEquals(CapeApi.Status.NO_CAPE, CapeApi.lookup(base + "/", UUID).status());
    }

    @Test
    void anyNon200IsErrorNotNoCape() {
        for (int code : new int[] {404, 429, 500, 503}) {
            status = code;
            body = "{\"cape\":null}";
            assertEquals(CapeApi.Status.ERROR, CapeApi.lookup(base, UUID).status(), "HTTP " + code);
        }
    }

    @Test
    void garbageAndInvalidCapeAreErrors() {
        for (String bad : new String[] {
            "no es json", "[]", "{}", "{\"cape\":5}",
            "{\"cape\":{\"id\":\"c\",\"sha256\":\"zz\",\"public_url\":\"https://x/y.png\"}}",
            "{\"cape\":{\"id\":\"c\",\"sha256\":\"" + SHA + "\",\"public_url\":\"file:///c:/x.png\"}}",
            "x".repeat(200_000)}) {
            body = bad;
            assertEquals(CapeApi.Status.ERROR, CapeApi.lookup(base, UUID).status(), bad.length() > 60 ? "cuerpo largo" : bad);
        }
    }

    @Test
    void invalidUuidNeverReachesTheNetwork() {
        query.set(null);
        assertEquals(CapeApi.Status.ERROR, CapeApi.lookup(base, "no-uuid").status());
        assertEquals(CapeApi.Status.ERROR, CapeApi.lookup(base, null).status());
        assertEquals(CapeApi.Status.ERROR, CapeApi.lookup(base, UUID + "&x=1").status());
        assertNull(query.get());
    }

    @Test
    void connectionRefusedAndBadBaseUrlAreErrors() {
        server.stop(0);
        assertEquals(CapeApi.Status.ERROR, CapeApi.lookup(base, UUID).status());
        assertEquals(CapeApi.Status.ERROR, CapeApi.lookup("no-es-una-url", UUID).status());
        assertEquals(CapeApi.Status.ERROR, CapeApi.lookup(null, UUID).status());
    }

    @Test
    void onlyHttp200IsAValidAnswer() {
        // HttpURLConnection solo lanza IOException con >= 400: 2xx distintos de 200 son respuestas "buenas" para el JDK y
        // el código tiene que rechazarlas él mismo (spec: HTTP no-200 -> ERROR)
        body = "{\"uuid\":\"" + UUID + "\",\"cape\":{\"id\":\"cape1\",\"sha256\":\"" + SHA + "\",\"public_url\":\"https://cdn.example/x.png\"}}";
        for (int code : new int[] {201, 202, 203}) {
            status = code;
            assertEquals(CapeApi.Status.ERROR, CapeApi.lookup(base, UUID).status(), "HTTP " + code);
        }
        status = 204;
        body = "";
        assertEquals(CapeApi.Status.ERROR, CapeApi.lookup(base, UUID).status(), "HTTP 204");
    }

    // ---- plazo total y redirecciones ----

    @Test
    void aServerThatDripsBytesCannotHoldTheThreadPastTheTotalDeadline() {
        // Cuerpo JSON válido (rellenado con espacios al final) servido a un byte cada 150 ms: ~11 s en total. Cada lectura
        // individual llega muy por debajo del timeout de lectura, así que solo un plazo TOTAL lo corta.
        byte[] dripped = ("{\"uuid\":\"" + UUID + "\",\"cape\":{\"id\":\"cape1\",\"sha256\":\"" + SHA
            + "\",\"public_url\":\"https://cdn.example/x.png\"}}" + " ".repeat(60)).getBytes(StandardCharsets.UTF_8);
        server.createContext("/slow/api/capes/lookup", ex -> {
            try {
                ex.sendResponseHeaders(200, dripped.length);
                OutputStream os = ex.getResponseBody();
                for (byte b : dripped) {
                    os.write(b);
                    os.flush();
                    Thread.sleep(150);
                }
                ex.close();
            } catch (Exception clientGone) {
                ex.close();
            }
        });
        long t0 = System.nanoTime();
        CapeApi.Result r = CapeApi.lookup(base + "/slow", UUID, 1_500);
        long ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - t0);
        assertEquals(CapeApi.Status.ERROR, r.status(), "se agotó el plazo: no puede dar por buena una respuesta a medias");
        assertTrue(ms < 4_000, "debió cortar cerca del plazo de 1,5 s y tardó " + ms + " ms");
    }

    @Test
    void theDefaultTotalDeadlineIsTenSeconds() {
        assertEquals(10_000, CapeApi.TOTAL_TIMEOUT_MS);
    }

    @Test
    void aSingleRedirectIsStillFollowedAbsoluteOrRelative() {
        body = "{\"uuid\":\"" + UUID + "\",\"cape\":null}";
        server.createContext("/moved/api/capes/lookup", ex -> {
            ex.getResponseHeaders().add("Location", "/api/capes/lookup?uuid=" + UUID);          // relativa
            ex.sendResponseHeaders(301, -1);
            ex.close();
        });
        server.createContext("/moved2/api/capes/lookup", ex -> {
            ex.getResponseHeaders().add("Location", base + "/api/capes/lookup?uuid=" + UUID);    // absoluta
            ex.sendResponseHeaders(308, -1);
            ex.close();
        });
        assertEquals(CapeApi.Status.NO_CAPE, CapeApi.lookup(base + "/moved", UUID).status());
        assertEquals(CapeApi.Status.NO_CAPE, CapeApi.lookup(base + "/moved2", UUID).status());
    }

    @Test
    void anEndlessRedirectLoopStopsAfterAFewHops() {
        AtomicInteger hits = new AtomicInteger();
        server.createContext("/loop/api/capes/lookup", ex -> {
            hits.incrementAndGet();
            ex.getResponseHeaders().add("Location", "/loop/api/capes/lookup?uuid=" + UUID);
            ex.sendResponseHeaders(302, -1);
            ex.close();
        });
        assertEquals(CapeApi.Status.ERROR, CapeApi.lookup(base + "/loop", UUID).status());
        assertEquals(4, hits.get(), "la petición original y como mucho 3 redirecciones, no las 20 del JDK");
    }

    @Test
    void redirectsToOtherSchemesOrWithoutLocationAreErrors() {
        server.createContext("/file/api/capes/lookup", ex -> {
            ex.getResponseHeaders().add("Location", "file:///c:/windows/win.ini");
            ex.sendResponseHeaders(302, -1);
            ex.close();
        });
        server.createContext("/nolocation/api/capes/lookup", ex -> {
            ex.sendResponseHeaders(302, -1);
            ex.close();
        });
        assertEquals(CapeApi.Status.ERROR, CapeApi.lookup(base + "/file", UUID).status());
        assertEquals(CapeApi.Status.ERROR, CapeApi.lookup(base + "/nolocation", UUID).status());
    }
}
