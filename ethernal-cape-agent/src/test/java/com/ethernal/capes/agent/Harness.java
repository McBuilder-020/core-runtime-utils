package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.assertNotNull;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;

/**
 * Servicio de sesión FALSO con la firma real de la época (clase generada y parcheada por el transformer),
 * que devuelve un resultado preparado, usando los tipos REALES de authlib de esa versión.
 */
final class Harness {
    static final String SKIN_URL = "https://textures.minecraft.net/texture/skinhash";
    static final String MOJANG_CAPE_URL = "https://textures.minecraft.net/texture/mojangcape";
    private static final String FAKE = "com.mojang.authlib.yggdrasil.FakeSessionService";

    final Fixtures.Era era;
    final PatchingLoader loader;
    private final Class<?> fake;
    private final Object service;
    private final Method method;
    private final Class<?> textureClass;
    private final Class<?> typeClass;       // solo época A
    private final Class<?> profileClass;    // GameProfile (época A)
    private final Class<?> propertyClass;   // Property (época B)

    Harness(Fixtures.Era era, boolean withMojangCape) throws Exception {
        this.era = era;
        this.loader = new PatchingLoader(Fixtures.libraries(era.mc()));
        textureClass = loader.loadClass("com.mojang.authlib.minecraft.MinecraftProfileTexture");
        typeClass = era.mapEra() ? loader.loadClass("com.mojang.authlib.minecraft.MinecraftProfileTexture$Type") : null;
        profileClass = loader.loadClass("com.mojang.authlib.GameProfile");
        propertyClass = loader.loadClass("com.mojang.authlib.properties.Property");

        AuthlibTransformer.Patched p = AuthlibTransformer.patch(fakeServiceBytes(era));
        assertNotNull(p, "el transformer no reconoció la firma de la época " + era.authlib());
        fake = loader.define(FAKE, p.bytes());
        service = fake.getConstructor().newInstance();
        fake.getField("RESULT").set(null, originalResult(withMojangCape));
        method = era.mapEra()
            ? fake.getMethod("getTextures", profileClass, boolean.class)
            : fake.getMethod("unpackTextures", propertyClass);
        if (era.mapEra()) {
            packedMethod = null;
            packedService = null;
        } else {
            AuthlibTransformer.Patched pp = AuthlibTransformer.patch(fakePackedBytes());
            assertNotNull(pp, "el transformer no reconoció getPackedTextures en la época " + era.authlib());
            Class<?> packedFake = loader.define(FAKE_PACKED, pp.bytes());
            packedService = packedFake.getConstructor().newInstance();
            packedMethod = packedFake.getMethod("getPackedTextures", profileClass);
        }
    }

    private static final String FAKE_PACKED = "com.mojang.authlib.yggdrasil.FakePackedService";
    private final Object packedService;
    private final Method packedMethod;

    /** Servicio falso con la firma real de getPackedTextures (authlib ≥ 6.x): devuelve la propiedad que se le pasa por RESULT. */
    private static byte[] fakePackedBytes() {
        String name = FAKE_PACKED.replace('.', '/');
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(Opcodes.V17, Opcodes.ACC_PUBLIC, name, null, "java/lang/Object", null);
        cw.visitField(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC, "RESULT", "Ljava/lang/Object;", null, null).visitEnd();
        MethodVisitor init = cw.visitMethod(Opcodes.ACC_PUBLIC, "<init>", "()V", null, null);
        init.visitCode();
        init.visitVarInsn(Opcodes.ALOAD, 0);
        init.visitMethodInsn(Opcodes.INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false);
        init.visitInsn(Opcodes.RETURN);
        init.visitMaxs(0, 0);
        init.visitEnd();
        MethodVisitor m = cw.visitMethod(Opcodes.ACC_PUBLIC, "getPackedTextures",
            "(Lcom/mojang/authlib/GameProfile;)Lcom/mojang/authlib/properties/Property;", null, null);
        m.visitCode();
        m.visitFieldInsn(Opcodes.GETSTATIC, name, "RESULT", "Ljava/lang/Object;");
        m.visitTypeInsn(Opcodes.CHECKCAST, "com/mojang/authlib/properties/Property");
        m.visitInsn(Opcodes.ARETURN);
        m.visitMaxs(0, 0);
        m.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    /** La propiedad "textures" empaquetada de un perfil (la que authlib devuelve de getPackedTextures), sin pasar por el hook. */
    Object packedProperty(String uuid32) throws Exception {
        String json = "{\"timestamp\":0,\"profileId\":\"" + uuid32 + "\",\"profileName\":\"Tester\",\"textures\":{}}";
        return propertyClass.getConstructor(String.class, String.class, String.class)
            .newInstance("textures", Base64.getEncoder().encodeToString(json.getBytes(StandardCharsets.UTF_8)), "firma-de-mojang");
    }

    /** Llama a getPackedTextures parcheado como lo haría Minecraft (época B); el servicio falso devuelve {@code property}. */
    Object invokePacked(String uuid32, Object property) throws Exception {
        packedService.getClass().getField("RESULT").set(null, property);
        Object gp = profileClass.getConstructor(UUID.class, String.class).newInstance(UUID.fromString(dashed(uuid32)), "Tester");
        return packedMethod.invoke(packedService, gp);
    }

    /** unpackTextures parcheado con una propiedad ya construida (época B). */
    Object invokeWithProperty(Object property) throws Exception {
        return method.invoke(service, property);
    }

    private static byte[] fakeServiceBytes(Fixtures.Era era) {
        String name = FAKE.replace('.', '/');
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(Opcodes.V17, Opcodes.ACC_PUBLIC, name, null, "java/lang/Object", null);
        cw.visitField(Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC, "RESULT", "Ljava/lang/Object;", null, null).visitEnd();
        MethodVisitor init = cw.visitMethod(Opcodes.ACC_PUBLIC, "<init>", "()V", null, null);
        init.visitCode();
        init.visitVarInsn(Opcodes.ALOAD, 0);
        init.visitMethodInsn(Opcodes.INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false);
        init.visitInsn(Opcodes.RETURN);
        init.visitMaxs(0, 0);
        init.visitEnd();
        String mname = era.mapEra() ? "getTextures" : "unpackTextures";
        String desc = era.mapEra()
            ? "(Lcom/mojang/authlib/GameProfile;Z)Ljava/util/Map;"
            : "(Lcom/mojang/authlib/properties/Property;)Lcom/mojang/authlib/minecraft/MinecraftProfileTextures;";
        String ret = era.mapEra() ? "java/util/Map" : "com/mojang/authlib/minecraft/MinecraftProfileTextures";
        MethodVisitor m = cw.visitMethod(Opcodes.ACC_PUBLIC, mname, desc, null, null);
        m.visitCode();
        m.visitFieldInsn(Opcodes.GETSTATIC, name, "RESULT", "Ljava/lang/Object;");
        m.visitTypeInsn(Opcodes.CHECKCAST, ret);
        m.visitInsn(Opcodes.ARETURN);
        m.visitMaxs(0, 0);
        m.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    private Object texture(String url) throws Exception {
        return textureClass.getConstructor(String.class, Map.class).newInstance(url, null);
    }

    private Object enumConst(Class<?> c, String name) {
        for (Object o : c.getEnumConstants()) if (((Enum<?>) o).name().equals(name)) return o;
        throw new IllegalStateException(name);
    }

    private Object originalResult(boolean withMojangCape) throws Exception {
        Object skin = texture(SKIN_URL);
        Object cape = withMojangCape ? texture(MOJANG_CAPE_URL) : null;
        if (era.mapEra()) {
            Map<Object, Object> m = new HashMap<>();
            m.put(enumConst(typeClass, "SKIN"), skin);
            if (cape != null) m.put(enumConst(typeClass, "CAPE"), cape);
            return m;
        }
        Class<?> texturesClass = loader.loadClass("com.mojang.authlib.minecraft.MinecraftProfileTextures");
        Class<?> sigClass = loader.loadClass("com.mojang.authlib.SignatureState");
        return texturesClass.getConstructor(textureClass, textureClass, textureClass, sigClass)
            .newInstance(skin, cape, null, sigClass.getEnumConstants()[0]);
    }

    private static String dashed(String u32) {
        return u32.replaceFirst("(\\p{XDigit}{8})(\\p{XDigit}{4})(\\p{XDigit}{4})(\\p{XDigit}{4})(\\p{XDigit}+)", "$1-$2-$3-$4-$5");
    }

    /** Llama al método parcheado como lo haría Minecraft, para el jugador de ese UUID. */
    Object invoke(String uuid32) throws Exception {
        if (era.mapEra()) {
            Object gp = profileClass.getConstructor(UUID.class, String.class).newInstance(UUID.fromString(dashed(uuid32)), "Tester");
            return method.invoke(service, gp, false);
        }
        String json = "{\"timestamp\":0,\"profileId\":\"" + uuid32 + "\",\"profileName\":\"Tester\",\"textures\":{}}";
        return invokeWithPayload(Base64.getEncoder().encodeToString(json.getBytes(StandardCharsets.UTF_8)));
    }

    /** Época B con una propiedad "textures" arbitraria (para entradas corruptas). */
    Object invokeWithPayload(String propertyValue) throws Exception {
        Object prop = propertyClass.getConstructor(String.class, String.class).newInstance("textures", propertyValue);
        return method.invoke(service, prop);
    }

    /**
     * Época A con un perfil del que no se puede sacar un UUID. authlib 4.x admite un GameProfile sin id;
     * desde authlib 5.x el constructor lo rechaza ("Profile ID must not be null"), así que ese objeto no puede
     * existir y la misma rama del hook ("no hay UUID") se ejercita pasando un perfil nulo.
     */
    Object invokeWithoutId() throws Exception {
        Object gp;
        try {
            gp = profileClass.getConstructor(UUID.class, String.class).newInstance(null, "SoloNombre");
        } catch (InvocationTargetException e) {
            if (!(e.getCause() instanceof NullPointerException)) throw e;
            gp = null;
        }
        return method.invoke(service, gp, false);
    }

    private Object cape(Object result) throws Exception {
        if (era.mapEra()) return ((Map<?, ?>) result).get(enumConst(typeClass, "CAPE"));
        return result.getClass().getMethod("cape").invoke(result);
    }

    String capeUrl(Object result) throws Exception {
        Object c = cape(result);
        return c == null ? null : (String) c.getClass().getMethod("getUrl").invoke(c);
    }

    String elytraUrl(Object result) throws Exception {
        Object e = era.mapEra() ? ((Map<?, ?>) result).get(enumConst(typeClass, "ELYTRA")) : result.getClass().getMethod("elytra").invoke(result);
        return e == null ? null : (String) e.getClass().getMethod("getUrl").invoke(e);
    }

    String skinUrl(Object result) throws Exception {
        Object s = era.mapEra() ? ((Map<?, ?>) result).get(enumConst(typeClass, "SKIN")) : result.getClass().getMethod("skin").invoke(result);
        return s == null ? null : (String) s.getClass().getMethod("getUrl").invoke(s);
    }

    /** El resultado ORIGINAL de authlib: el que devuelve el servicio falso antes de pasar por el hook. */
    Object original() throws Exception {
        return fake.getField("RESULT").get(null);
    }

    /** signatureState del resultado (época B); null en época A. */
    Object signatureState(Object result) throws Exception {
        return era.mapEra() ? null : result.getClass().getMethod("signatureState").invoke(result);
    }
}
