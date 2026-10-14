package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.sun.net.httpserver.HttpServer;
import java.io.File;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.Opcodes;

/**
 * Arranca una JVM REAL con el jar ya empaquetado y reubicado (-javaagent), con las librerías reales de
 * cada versión de Minecraft y el Java que esa versión usa, y llama al método real de authlib.
 */
class AgentSmokeTest {
    @TempDir Path tmp;

    static Stream<Fixtures.Era> eras() { return Fixtures.ERAS.stream(); }

    /** Cada época con cada vía de desactivar el agente (propiedad de sistema y variable de entorno). */
    static Stream<Arguments> killSwitches() {
        return Fixtures.ERAS.stream().flatMap(era -> Stream.of(Arguments.of(era, "property"), Arguments.of(era, "env")));
    }

    private static final String OWNER = "a".repeat(32);
    private static final String OTHER = "b".repeat(32);
    private static final String OWN_URL = "https://cdn.example/capes/own/texture-own.png";
    private static final String OTHER_URL = "https://cdn.example/capes/other/texture-other.png";
    private static final String AGENT_JAR = System.getProperty("agent.jar");

    private static final String DISCOVERY_JSON = "{\"environment\":\"prod\",\"product\":\"minecraft\",\"discovery\":{"
        + "\"authentication\":{\"endpoints\":{\"getPublicKeys\":{\"uri\":\"https://api.minecraftservices.com/publickeys\"}}},"
        + "\"session\":{\"endpoints\":{\"getProfileById\":{\"uri\":\"https://sessionserver.mojang.com/session/minecraft/profile/{profileId}\"}}},"
        + "\"player\":{\"endpoints\":{\"getAttributes\":{\"uri\":\"https://api.minecraftservices.com/player/attributes\"}}},"
        + "\"profiles\":{\"endpoints\":{\"getByName\":{\"uri\":\"https://api.mojang.com/users/profiles/minecraft/{name}\"},"
        + "\"getTexture\":{\"validUris\":[\"https://textures.minecraft.net/texture/{textureId}\",\"http://textures.minecraft.net/texture/{textureId}\"]}}},"
        + "\"telemetry\":{\"endpoints\":{\"sendEvents\":{\"uri\":\"https://api.minecraftservices.com/events\"}}}}}";

    private record Child(int exit, String out) {}

    /** API falsa de capas + discovery de Mojang (authlib 10.x lo necesita para validar el dominio de las texturas). */
    private static HttpServer startApi() throws Exception {
        HttpServer api = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        api.createContext("/api/capes/lookup", ex -> {
            String q = ex.getRequestURI().getQuery();
            String body = q.equals("uuid=" + OTHER)
                ? "{\"uuid\":\"" + OTHER + "\",\"cape\":{\"id\":\"other\",\"sha256\":\"" + "e".repeat(64) + "\",\"public_url\":\"" + OTHER_URL + "\"}}"
                : "{\"uuid\":\"x\",\"cape\":null}";
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            ex.sendResponseHeaders(200, b.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(b); }
        });
        // misma forma que https://discovery.minecraftservices.com/minecraft/client
        api.createContext("/minecraft/client", ex -> {
            byte[] b = DISCOVERY_JSON.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "application/json");
            ex.sendResponseHeaders(200, b.length);
            try (OutputStream os = ex.getResponseBody()) { os.write(b); }
        });
        api.start();
        return api;
    }

    private Path writeState(String apiBase) throws Exception {
        Path state = tmp.resolve("capes-state.json");
        Files.writeString(state, "{\"apiBaseUrl\":\"" + apiBase + "\",\"ownerUuid\":\"" + OWNER
            + "\",\"equippedCape\":{\"capeId\":\"own\",\"sha256\":\"" + "f".repeat(64) + "\",\"publicUrl\":\"" + OWN_URL + "\"}}");
        return state;
    }

    private Path log() { return tmp.resolve("ethernal-cape-agent.log"); }

    private Child run(Path javaHome, List<String> jvmArgs, String cp, String mainClass, List<String> args, Map<String, String> env) throws Exception {
        List<String> cmd = new ArrayList<>();
        cmd.add(JavaLocator.bin(javaHome).toString());
        cmd.addAll(jvmArgs);
        cmd.addAll(List.of("-cp", cp, mainClass));
        cmd.addAll(args);
        ProcessBuilder pb = new ProcessBuilder(cmd).redirectErrorStream(true);
        pb.directory(tmp.toFile());    // el log4j de las librerías de Mojang escribe logs/ relativo al cwd
        pb.environment().putAll(env);
        Process p = pb.start();
        String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        assertTrue(p.waitFor(60, TimeUnit.SECONDS), "la JVM hija no terminó:\n" + out);
        return new Child(p.exitValue(), out);
    }

    /** Lanza SmokeMain con las librerías reales de la época; {@code expectedOwn/expectedOther} son las URL de capa esperadas ("" = sin capa). */
    private Child runSmoke(Fixtures.Era era, Path javaHome, List<String> jvmArgs, Map<String, String> env, String apiBase,
                           String expectedOwn, String expectedOther) throws Exception {
        String cp = System.getProperty("smoke.classes") + File.pathSeparator
            + String.join(File.pathSeparator, Fixtures.libraries(era.mc()).stream().map(Path::toString).toList());
        List<String> jvm = new ArrayList<>(jvmArgs);
        jvm.add("-javaagent:" + AGENT_JAR);
        Map<String, String> fullEnv = new java.util.HashMap<>(env);
        fullEnv.putIfAbsent("ETHERNAL_CAPES_STATE", tmp.resolve("capes-state.json").toString());
        return run(javaHome, jvm, cp, "com.ethernal.capes.agent.SmokeMain", List.of(
            era.servicesFactory() ? "services" : "yggdrasil", Boolean.toString(era.mapEra()), OWNER, expectedOwn, OTHER, expectedOther,
            apiBase + "/minecraft/client"), fullEnv);
    }

    private static String describe(Fixtures.Era era, Child c) {
        return "salida de la JVM hija (authlib " + era.authlib() + ", java " + era.javaMajor() + "):\n" + c.out();
    }

    @ParameterizedTest
    @MethodSource("eras")
    void realJvmWithPackagedAgentRewritesRealAuthlib(Fixtures.Era era) throws Exception {
        Optional<Path> java = JavaLocator.find(era.javaMajor());
        assumeTrue(java.isPresent(), "no hay JDK " + era.javaMajor() + " instalado");

        HttpServer api = startApi();
        try {
            String base = "http://127.0.0.1:" + api.getAddress().getPort();
            writeState(base);
            Child c = runSmoke(era, java.get(), List.of(), Map.of(), base, OWN_URL, OTHER_URL);
            assertEquals(0, c.exit(), describe(era, c));
            assertTrue(c.out().contains("SMOKE_OK"), c.out());

            String log = Files.readString(log());
            assertTrue(log.contains("hook"), "el log del agente debe registrar el parcheo:\n" + log);
            assertFalse(log.contains("[ERROR]"), "el agente no debe registrar errores:\n" + log);
        } finally {
            api.stop(0);
        }
    }

    /**
     * El juego real carga authlib con el KnotClassLoader de Fabric, que NO delega en el classpath de la JVM: salvo
     * que el jar del agente esté en la lista blanca de orígenes válidos del padre (la que sale de
     * -Dfabric.systemLibraries), authlib parcheada no puede resolver CapeHook y cada llamada rompería la carga de
     * skins con NoClassDefFoundError. El agente expone su jar por esa propiedad en premain.
     */
    @ParameterizedTest
    @MethodSource("eras")
    void aKnotLikeIsolatedLoaderStillReachesTheHookBecauseTheAgentExposesItsJar(Fixtures.Era era) throws Exception {
        Optional<Path> java = JavaLocator.find(era.javaMajor());
        assumeTrue(java.isPresent(), "no hay JDK " + era.javaMajor() + " instalado");

        HttpServer api = startApi();
        try {
            String base = "http://127.0.0.1:" + api.getAddress().getPort();
            writeState(base);
            Child c = runSmoke(era, java.get(), List.of("-Dsmoke.isolate=true"), Map.of(), base, OWN_URL, OTHER_URL);
            assertEquals(0, c.exit(), describe(era, c));
            assertTrue(c.out().contains("SMOKE_OK"), c.out());

            String log = Files.readString(log());
            assertTrue(log.contains("loader=" + IsolatingLoader.class.getName()),
                "authlib debía definirse en el loader aislado, no en el app loader:\n" + log);
            assertFalse(log.contains("[ERROR]"), "el agente no debe registrar errores:\n" + log);
        } finally {
            api.stop(0);
        }
    }

    /**
     * Red de seguridad: si por lo que sea CapeHook NO es alcanzable desde el loader que define authlib, el agente no
     * parchea esa clase (se pierde la capa) en vez de dejar un NoClassDefFoundError en cada llamada.
     */
    @ParameterizedTest
    @MethodSource("eras")
    void ifTheHookIsNotReachableFromAuthlibTheGameKeepsWorkingWithoutCapes(Fixtures.Era era) throws Exception {
        Optional<Path> java = JavaLocator.find(era.javaMajor());
        assumeTrue(java.isPresent(), "no hay JDK " + era.javaMajor() + " instalado");

        HttpServer api = startApi();
        try {
            String base = "http://127.0.0.1:" + api.getAddress().getPort();
            writeState(base);
            Child c = runSmoke(era, java.get(), List.of("-Dsmoke.isolate=true", "-Dsmoke.noWhitelist=true"), Map.of(), base, "", "");
            assertEquals(0, c.exit(), "authlib no debe fallar aunque el hook sea inalcanzable. " + describe(era, c));
            assertTrue(c.out().contains("SMOKE_OK"), c.out());

            String log = Files.readString(log());
            assertTrue(log.contains("CapeHook no es visible"), "debe quedar constancia de por qué no se parcheó:\n" + log);
            assertFalse(log.contains("hook [UNPACK] aplicado") || log.contains("hook [GET_TEXTURES] aplicado"),
                "no debe parchearse una clase que no puede alcanzar el hook:\n" + log);
        } finally {
            api.stop(0);
        }
    }

    @ParameterizedTest
    @MethodSource("killSwitches")
    void killSwitchLeavesVanillaBehaviour(Fixtures.Era era, String via) throws Exception {
        Optional<Path> java = JavaLocator.find(era.javaMajor());
        assumeTrue(java.isPresent(), "no hay JDK " + era.javaMajor() + " instalado");

        HttpServer api = startApi();
        try {
            String base = "http://127.0.0.1:" + api.getAddress().getPort();
            writeState(base);
            List<String> jvmArgs = via.equals("property") ? List.of("-Dethernal.capes.disable=true") : List.of();
            Map<String, String> env = via.equals("env") ? Map.of("ETHERNAL_CAPES_DISABLE", "1") : Map.of();
            // vanilla: el jar NO está en el classpath de arranque y authlib devuelve su resultado original (ni capa propia ni ajena)
            Child c = runSmoke(era, java.get(), withVanilla(jvmArgs), env, base, "", "");
            assertEquals(0, c.exit(), "con el kill-switch (" + via + ") authlib debe quedar como vanilla. " + describe(era, c));
            assertTrue(c.out().contains("SMOKE_OK"), c.out());
            assertFalse(Files.exists(log()), "con el kill-switch no se crea log");
        } finally {
            api.stop(0);
        }
    }

    private static List<String> withVanilla(List<String> jvmArgs) {
        List<String> l = new ArrayList<>(jvmArgs);
        l.add("-Dsmoke.expectVanilla=true");
        return l;
    }

    // ---- premain: la propiedad con la que se expone el jar al Fabric Loader ----

    /** Valor de fabric.systemLibraries visto por una JVM con el agente; null si no estaba definida. */
    private String systemLibrariesSeenByAgentJvm(List<String> jvmArgs, Map<String, String> env) throws Exception {
        return systemLibrariesSeenByAgentJvm(jvmArgs, env, AGENT_JAR);
    }

    private String systemLibrariesSeenByAgentJvm(List<String> jvmArgs, Map<String, String> env, String agentJar) throws Exception {
        Path home = Path.of(System.getProperty("java.home"));
        List<String> jvm = new ArrayList<>(jvmArgs);
        jvm.add("-javaagent:" + agentJar);
        Map<String, String> fullEnv = new java.util.HashMap<>(env);
        fullEnv.put("ETHERNAL_CAPES_STATE", tmp.resolve("capes-state.json").toString());
        Child c = run(home, jvm, System.getProperty("smoke.classes"), "com.ethernal.capes.agent.PropsMain", List.of(), fullEnv);
        assertEquals(0, c.exit(), c.out());
        for (String line : c.out().split("\\R")) {
            if (line.startsWith("SYSLIBS=")) {
                String v = line.substring("SYSLIBS=".length());
                return v.equals("null") ? null : v;
            }
        }
        return fail("PropsMain no imprimió SYSLIBS:\n" + c.out());
    }

    private static List<Path> realPaths(String pathList) throws Exception {
        List<Path> out = new ArrayList<>();
        for (String e : pathList.split(File.pathSeparator)) out.add(Path.of(e).toRealPath());
        return out;
    }

    @Test
    void premainExposesTheAgentJarToFabricSystemLibraries() throws Exception {
        String v = systemLibrariesSeenByAgentJvm(List.of(), Map.of());
        assertNotNull(v, "premain debe dejar el jar en fabric.systemLibraries");
        assertEquals(List.of(Path.of(AGENT_JAR).toRealPath()), realPaths(v));
    }

    @Test
    void premainKeepsWhatWasAlreadyInFabricSystemLibraries() throws Exception {
        Path other = Files.createFile(tmp.resolve("otra-libreria.jar"));
        String v = systemLibrariesSeenByAgentJvm(List.of("-Dfabric.systemLibraries=" + other), Map.of());
        assertEquals(List.of(other.toRealPath(), Path.of(AGENT_JAR).toRealPath()), realPaths(v));
    }

    @Test
    void premainDoesNotDuplicateTheJarIfItWasAlreadyListed() throws Exception {
        String v = systemLibrariesSeenByAgentJvm(List.of("-Dfabric.systemLibraries=" + AGENT_JAR), Map.of());
        assertEquals(List.of(Path.of(AGENT_JAR).toRealPath()), realPaths(v));
    }

    @Test
    void aJarPathContainingThePathSeparatorIsNotExposedButTheAgentStillRuns() throws Exception {
        // la propiedad es una lista separada por File.pathSeparator: una ruta con ese carácter se partiría en basura
        Path dir = Files.createDirectories(tmp.resolve("dir" + File.pathSeparator + "sep"));
        Path jar = Files.copy(Path.of(AGENT_JAR), dir.resolve("ethernal-cape-agent.jar"));
        assertNull(systemLibrariesSeenByAgentJvm(List.of(), Map.of(), jar.toString()));
        assertTrue(Files.readString(log()).contains("agente iniciado"), "el agente debe arrancar igualmente");
    }

    @Test
    void killSwitchDoesNotTouchFabricSystemLibraries() throws Exception {
        assertNull(systemLibrariesSeenByAgentJvm(List.of("-Dethernal.capes.disable=true"), Map.of()));
        assertNull(systemLibrariesSeenByAgentJvm(List.of(), Map.of("ETHERNAL_CAPES_DISABLE", "1")));
    }

    @Test
    void onlyTheValueOneOfTheEnvironmentKillSwitchDisablesTheAgent() throws Exception {
        assertNotNull(systemLibrariesSeenByAgentJvm(List.of(), Map.of("ETHERNAL_CAPES_DISABLE", "0")));
    }

    // ---- aviso de "authlib cargó pero ninguna clase encajó" ----

    @Test
    void agentWarnsInTheLogWhenAuthlibLoadsButNothingMatchesTheRules() throws Exception {
        // com.mojang.authlib.Unrelated: una clase de authlib sin ningún método que el agente reconozca
        Path classes = tmp.resolve("silent-classes");
        Path cls = classes.resolve("com/mojang/authlib/Unrelated.class");
        Files.createDirectories(cls.getParent());
        ClassWriter cw = new ClassWriter(0);
        cw.visit(Opcodes.V17, Opcodes.ACC_PUBLIC, "com/mojang/authlib/Unrelated", null, "java/lang/Object", null);
        cw.visitEnd();
        Files.write(cls, cw.toByteArray());

        Path home = Path.of(System.getProperty("java.home"));
        Child c = run(home, List.of("-javaagent:" + AGENT_JAR, "-Dethernal.capes.silenceCheckMs=200"),
            System.getProperty("smoke.classes") + File.pathSeparator + classes, "com.ethernal.capes.agent.SilentMain", List.of("3000"),
            Map.of("ETHERNAL_CAPES_STATE", tmp.resolve("capes-state.json").toString()));
        assertEquals(0, c.exit(), c.out());
        assertTrue(c.out().contains("SILENT_DONE"), c.out());
        String log = Files.readString(log());
        assertTrue(log.contains("ninguna clase de com/mojang/authlib"),
            "authlib se cargó y ninguna clase encajó: debe quedar un aviso en el log:\n" + log);
        assertTrue(log.contains("[WARN]"), log);
    }
}
