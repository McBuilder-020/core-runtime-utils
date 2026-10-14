package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.*;

import java.net.URL;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;

class AuthlibTransformerTest {
    static Stream<Fixtures.Era> eras() { return Fixtures.ERAS.stream(); }

    private record Scan(Set<AuthlibTransformer.Rule> rules, List<String> classes) {}

    private static Scan scan(Fixtures.Era era) throws Exception {
        Set<AuthlibTransformer.Rule> rules = EnumSet.noneOf(AuthlibTransformer.Rule.class);
        List<String> classes = new ArrayList<>();
        try (ZipFile z = new ZipFile(Fixtures.authlibJar(era).toFile())) {
            for (ZipEntry e : Collections.list(z.entries())) {
                if (!e.getName().startsWith("com/mojang/authlib/") || !e.getName().endsWith(".class")) continue;
                AuthlibTransformer.Patched p = AuthlibTransformer.patch(z.getInputStream(e).readAllBytes());
                if (p != null) {
                    rules.addAll(p.rules());
                    classes.add(e.getName().replace('/', '.').replaceAll("\\.class$", ""));
                }
            }
        }
        return new Scan(rules, classes);
    }

    @ParameterizedTest
    @MethodSource("eras")
    void realAuthlibIsPatchedByExactlyTheExpectedRule(Fixtures.Era era) throws Exception {
        Scan s = scan(era);
        Set<AuthlibTransformer.Rule> expected = era.mapEra()
            ? EnumSet.of(AuthlibTransformer.Rule.GET_TEXTURES)
            : EnumSet.of(AuthlibTransformer.Rule.UNPACK, AuthlibTransformer.Rule.PACKED);
        assertEquals(expected, s.rules(), "authlib " + era.authlib() + " (clases parcheadas: " + s.classes() + ")");
    }

    @ParameterizedTest
    @MethodSource("eras")
    void patchedRealClassesPassTheJvmVerifier(Fixtures.Era era) throws Exception {
        Scan s = scan(era);
        assertFalse(s.classes().isEmpty());
        PatchingLoader loader = new PatchingLoader(Fixtures.libraries(era.mc()));
        for (String name : s.classes()) {
            // enlazar + inicializar fuerza la verificación del bytecode parcheado (VerifyError, etc.)
            assertDoesNotThrow(() -> Class.forName(name, true, loader), name);
        }
        assertEquals(s.classes().size(), loader.patched.size());
    }

    // ---- clases sintéticas: lo que NO debe parchearse ----

    private static byte[] classWith(int access, String name, String desc, boolean reassignParamOne, boolean isAbstract) {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(Opcodes.V17, Opcodes.ACC_PUBLIC | (isAbstract ? Opcodes.ACC_ABSTRACT : 0), "com/mojang/authlib/Synthetic", null, "java/lang/Object", null);
        MethodVisitor mv = cw.visitMethod(access | (isAbstract ? Opcodes.ACC_ABSTRACT : 0), name, desc, null, null);
        if (!isAbstract) {
            mv.visitCode();
            if (reassignParamOne) {
                mv.visitInsn(Opcodes.ACONST_NULL);
                mv.visitVarInsn(Opcodes.ASTORE, 1);
            }
            mv.visitInsn(Opcodes.ACONST_NULL);
            mv.visitInsn(Opcodes.ARETURN);
            mv.visitMaxs(0, 0);
        }
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    private static final String UNPACK_DESC =
        "(Lcom/mojang/authlib/properties/Property;)Lcom/mojang/authlib/minecraft/MinecraftProfileTextures;";

    @Test
    void matchingConcreteMethodIsPatched() {
        AuthlibTransformer.Patched p = AuthlibTransformer.patch(classWith(Opcodes.ACC_PUBLIC, "unpackTextures", UNPACK_DESC, false, false));
        assertNotNull(p);
        assertEquals(EnumSet.of(AuthlibTransformer.Rule.UNPACK), p.rules());
    }

    @Test
    void reassignedParameterIsNotPatched() {
        assertNull(AuthlibTransformer.patch(classWith(Opcodes.ACC_PUBLIC, "unpackTextures", UNPACK_DESC, true, false)));
    }

    @Test
    void abstractMethodIsNotPatched() {
        assertNull(AuthlibTransformer.patch(classWith(Opcodes.ACC_PUBLIC, "unpackTextures", UNPACK_DESC, false, true)));
    }

    @Test
    void staticMethodIsNotPatched() {
        assertNull(AuthlibTransformer.patch(classWith(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC, "unpackTextures", UNPACK_DESC, false, false)));
    }

    @Test
    void unrelatedClassIsNotPatched() {
        assertNull(AuthlibTransformer.patch(classWith(Opcodes.ACC_PUBLIC, "somethingElse", "()Ljava/lang/Object;", false, false)));
        assertNull(AuthlibTransformer.patch(classWith(Opcodes.ACC_PUBLIC, "unpackTextures", "(Ljava/lang/String;)Ljava/lang/Object;", false, false)));
    }

    @Test
    void transformIgnoresNonAuthlibClassesAndNeverThrows() {
        AuthlibTransformer t = new AuthlibTransformer();
        byte[] good = classWith(Opcodes.ACC_PUBLIC, "unpackTextures", UNPACK_DESC, false, false);
        assertNull(t.transform(null, "net/minecraft/client/Foo", null, null, good));
        assertNull(t.transform(null, null, null, null, good));
        assertNull(t.transform(null, "com/mojang/authlib/Broken", null, null, new byte[] {1, 2, 3}));   // basura: no lanza
        // el loader que define la clase tiene que poder resolver CapeHook (aquí, el app loader del banco)
        assertNotNull(t.transform(AuthlibTransformerTest.class.getClassLoader(), "com/mojang/authlib/Synthetic", null, null, good));
    }

    // ---- CapeHook debe ser alcanzable desde el loader que define authlib (KnotClassLoader en el juego real) ----

    private static Path codeSourceOf(Class<?> c) throws Exception {
        return Path.of(c.getProtectionDomain().getCodeSource().getLocation().toURI());
    }

    @Test
    void classIsNotPatchedWhenItsLoaderCannotResolveTheHook(@TempDir Path tmp) throws Exception {
        AgentLog.init(tmp.resolve("agent.log"));
        try {
            AuthlibTransformer t = new AuthlibTransformer();
            byte[] good = classWith(Opcodes.ACC_PUBLIC, "unpackTextures", UNPACK_DESC, false, false);

            // Knot: authlib la define el propio loader y el padre (donde vive CapeHook) está fuera de su lista blanca
            ClassLoader isolated = new IsolatingLoader(new URL[0], Set.of());
            assertNull(t.transform(isolated, "com/mojang/authlib/Synthetic", null, null, good),
                "parchear una clase que no puede resolver CapeHook rompería cada llamada con NoClassDefFoundError");
            String log = Files.readString(tmp.resolve("agent.log"));
            assertTrue(log.contains("CapeHook no es visible"), log);
            assertTrue(log.contains("com/mojang/authlib/Synthetic"), log);

            // con el origen de CapeHook en la lista blanca el mismo loader sí lo alcanza y se parchea
            ClassLoader exposed = new IsolatingLoader(new URL[0], Set.of(codeSourceOf(CapeHook.class)));
            assertNotNull(t.transform(exposed, "com/mojang/authlib/Synthetic", null, null, good));
        } finally {
            AgentLog.reset();
        }
    }

    @Test
    void bootstrapLoaderWithoutTheHookIsNotPatchedEither() {
        // en el banco CapeHook está en el app loader, no en bootstrap: una clase de bootstrap no lo vería
        byte[] good = classWith(Opcodes.ACC_PUBLIC, "unpackTextures", UNPACK_DESC, false, false);
        assertNull(new AuthlibTransformer().transform(null, "com/mojang/authlib/Synthetic", null, null, good));
    }

    // ---- aviso cuando authlib carga pero ninguna clase encaja (reestructuración futura de authlib) ----

    private static byte[] unrelated() {
        return classWith(Opcodes.ACC_PUBLIC, "somethingElse", "()Ljava/lang/Object;", false, false);
    }

    @Test
    void warnsOnceWhenAuthlibClassesLoadedButNoneMatchedTheRules(@TempDir Path tmp) throws Exception {
        AgentLog.init(tmp.resolve("agent.log"));
        try {
            ClassLoader l = AuthlibTransformerTest.class.getClassLoader();
            AuthlibTransformer t = new AuthlibTransformer();
            assertFalse(t.warnIfNothingPatched(), "sin ninguna clase de authlib cargada no hay nada que avisar");

            t.transform(l, "net/minecraft/client/Foo", null, null, unrelated());          // no es authlib: no cuenta
            assertFalse(t.warnIfNothingPatched());

            t.transform(l, "com/mojang/authlib/Other", null, null, unrelated());
            assertTrue(t.warnIfNothingPatched());
            String log = Files.readString(tmp.resolve("agent.log"));
            assertTrue(log.contains("[WARN]") && log.contains("ninguna clase de com/mojang/authlib"), log);
            assertFalse(t.warnIfNothingPatched(), "se avisa una sola vez");
        } finally {
            AgentLog.reset();
        }
    }

    @Test
    void doesNotWarnWhenSomeClassMatchedTheRules(@TempDir Path tmp) throws Exception {
        AgentLog.init(tmp.resolve("agent.log"));
        try {
            ClassLoader l = AuthlibTransformerTest.class.getClassLoader();
            AuthlibTransformer t = new AuthlibTransformer();
            t.transform(l, "com/mojang/authlib/Other", null, null, unrelated());
            t.transform(l, "com/mojang/authlib/Synthetic", null, null, classWith(Opcodes.ACC_PUBLIC, "unpackTextures", UNPACK_DESC, false, false));
            assertFalse(t.warnIfNothingPatched());
            assertFalse(Files.exists(tmp.resolve("agent.log")) && Files.readString(tmp.resolve("agent.log")).contains("ninguna clase"));
        } finally {
            AgentLog.reset();
        }
    }
}
