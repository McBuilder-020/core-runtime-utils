package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.*;

import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassVisitor;
import org.objectweb.asm.FieldVisitor;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;

/**
 * El riesgo principal del diseño (spec §5) es que authlib cambie de forma y el agente deje de enganchar. La ventana del
 * catálogo del launcher (últimas 20 versiones estables + 1.20.1/1.20.2) se desplaza con cada release de Minecraft, así
 * que este banco recorre el manifest ACTUAL de Mojang: por cada authlib distinta de las releases desde 1.20.1 comprueba
 * que el transformer la engancha y que tiene la forma que {@link AuthlibBridge} necesita. Un workflow programado lo
 * ejecuta cada semana (.github/workflows/cape-agent-catalog.yml) para enterarse de la siguiente versión antes que los
 * usuarios. Es más ligero que {@code HookPipelineTest}: solo descarga el jar de authlib, no todas las librerías.
 */
class CatalogTest {
    private static final String TEXTURE = "com/mojang/authlib/minecraft/MinecraftProfileTexture";
    private static final String TEXTURES = "com/mojang/authlib/minecraft/MinecraftProfileTextures";
    private static final String SIGNATURE_STATE = "com/mojang/authlib/SignatureState";

    static Stream<Fixtures.CatalogEntry> catalog() throws Exception {
        return Fixtures.catalog().stream();
    }

    /** Miembros públicos de una clase, leídos con ASM (sin cargarla: GameProfile arrastra Guava, que no está aquí). */
    private record Shape(boolean exists, int access, Set<String> publicMethods, Set<String> fields) {}

    private static Shape shapeOf(ZipFile jar, String internalName) throws Exception {
        ZipEntry e = jar.getEntry(internalName + ".class");
        if (e == null) return new Shape(false, 0, Set.of(), Set.of());
        int[] access = new int[1];
        Set<String> methods = new HashSet<>();
        Set<String> fields = new HashSet<>();
        new ClassReader(jar.getInputStream(e).readAllBytes()).accept(new ClassVisitor(Opcodes.ASM9) {
            @Override
            public void visit(int version, int acc, String name, String sig, String superName, String[] interfaces) {
                access[0] = acc;
            }

            @Override
            public FieldVisitor visitField(int acc, String name, String desc, String sig, Object value) {
                fields.add(name);
                return null;
            }

            @Override
            public MethodVisitor visitMethod(int acc, String name, String desc, String sig, String[] exceptions) {
                if ((acc & Opcodes.ACC_PUBLIC) != 0 && (acc & Opcodes.ACC_STATIC) == 0) methods.add(name + desc);
                return null;
            }
        }, ClassReader.SKIP_CODE | ClassReader.SKIP_DEBUG | ClassReader.SKIP_FRAMES);
        return new Shape(true, access[0], methods, fields);
    }

    private static boolean hasAny(Shape s, String... nameAndDesc) {
        for (String n : nameAndDesc) if (s.publicMethods().contains(n)) return true;
        return false;
    }

    @ParameterizedTest(name = "authlib {0}")
    @MethodSource("catalog")
    void theTransformerHooksEveryAuthlibOfTheCatalog(Fixtures.CatalogEntry e) throws Exception {
        Set<AuthlibTransformer.Rule> rules = EnumSet.noneOf(AuthlibTransformer.Rule.class);
        List<String> patched = new ArrayList<>();
        boolean recordEra;
        try (ZipFile z = new ZipFile(e.jar().toFile())) {
            recordEra = z.getEntry(TEXTURES + ".class") != null;
            for (ZipEntry entry : Collections.list(z.entries())) {
                if (!entry.getName().startsWith("com/mojang/authlib/") || !entry.getName().endsWith(".class")) continue;
                AuthlibTransformer.Patched p = AuthlibTransformer.patch(z.getInputStream(entry).readAllBytes());
                if (p != null) {
                    rules.addAll(p.rules());
                    patched.add(entry.getName());
                }
            }
        }
        AuthlibTransformer.Rule expected = recordEra ? AuthlibTransformer.Rule.UNPACK : AuthlibTransformer.Rule.GET_TEXTURES;
        assertTrue(rules.contains(expected),
            "authlib " + e + ": ninguna clase encajó con la regla " + expected + " (reglas aplicadas: " + rules + ", clases: " + patched + ")");
    }

    @ParameterizedTest(name = "authlib {0}")
    @MethodSource("catalog")
    void everyAuthlibOfTheCatalogHasTheShapeTheBridgeNeeds(Fixtures.CatalogEntry e) throws Exception {
        try (ZipFile z = new ZipFile(e.jar().toFile())) {
            Shape texture = shapeOf(z, TEXTURE);
            assertTrue(texture.exists(), "authlib " + e + ": falta " + TEXTURE);
            assertTrue(hasAny(texture, "<init>(Ljava/lang/String;Ljava/util/Map;)V"), "authlib " + e + ": MinecraftProfileTexture(String, Map)");
            assertTrue(hasAny(texture, "getUrl()Ljava/lang/String;"), "authlib " + e + ": MinecraftProfileTexture.getUrl()");

            Shape textures = shapeOf(z, TEXTURES);
            if (textures.exists()) {
                // época B (authlib ≥ 6): record (skin, cape, elytra, signatureState) y UUID en la propiedad "textures"
                assertTrue((textures.access() & Opcodes.ACC_RECORD) != 0, "authlib " + e + ": MinecraftProfileTextures debería ser un record");
                String t = "L" + TEXTURE + ";";
                assertTrue(hasAny(textures, "<init>(" + t + t + t + "L" + SIGNATURE_STATE + ";)V"),
                    "authlib " + e + ": constructor (skin, cape, elytra, signatureState)");
                for (String accessor : new String[] {"skin()" + t, "cape()" + t, "elytra()" + t, "signatureState()L" + SIGNATURE_STATE + ";"}) {
                    assertTrue(hasAny(textures, accessor), "authlib " + e + ": falta el método " + accessor);
                }
                Shape property = shapeOf(z, "com/mojang/authlib/properties/Property");
                assertTrue(hasAny(property, "value()Ljava/lang/String;", "getValue()Ljava/lang/String;"),
                    "authlib " + e + ": Property.value()/getValue()");
            } else {
                // época A (authlib ≤ 5.x): Map<Type, Texture> y GameProfile.getId()
                Shape type = shapeOf(z, TEXTURE + "$Type");
                assertTrue(type.exists(), "authlib " + e + ": falta MinecraftProfileTexture$Type");
                assertTrue(type.fields().contains("CAPE") && type.fields().contains("ELYTRA"),
                    "authlib " + e + ": Type.CAPE / Type.ELYTRA (campos: " + type.fields() + ")");
                Shape profile = shapeOf(z, "com/mojang/authlib/GameProfile");
                assertTrue(hasAny(profile, "getId()Ljava/util/UUID;", "id()Ljava/util/UUID;"), "authlib " + e + ": GameProfile.getId()");
            }
        }
    }

    @Test
    void theCatalogIncludesTheErasTheRestOfTheBenchCoversAndMore() throws Exception {
        Set<String> inCatalog = new HashSet<>();
        for (Fixtures.CatalogEntry e : Fixtures.catalog()) inCatalog.add(e.authlib());
        for (Fixtures.Era era : Fixtures.ERAS) {
            assertTrue(inCatalog.contains(era.authlib()), "el catálogo del manifest debería incluir authlib " + era.authlib() + " (" + inCatalog + ")");
        }
        assertTrue(inCatalog.size() >= Fixtures.ERAS.size(), "el catálogo debería cubrir al menos las épocas del banco: " + inCatalog);
    }
}
