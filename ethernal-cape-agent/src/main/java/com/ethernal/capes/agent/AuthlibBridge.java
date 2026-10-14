package com.ethernal.capes.agent;

import java.lang.reflect.Constructor;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

/**
 * Todo lo que toca tipos de authlib, por reflexión: este jar no se compila contra authlib
 * (cambia de forma entre generaciones) y se carga desde bootstrap, no desde el loader de authlib.
 * Los tipos se resuelven con el classloader del objeto de authlib que llega al hook.
 */
final class AuthlibBridge {
    private static final String TEXTURE = "com.mojang.authlib.minecraft.MinecraftProfileTexture";

    private AuthlibBridge() {}

    private static Object call(Object target, String... names) throws ReflectiveOperationException {
        for (String n : names) {
            try {
                return target.getClass().getMethod(n).invoke(target);
            } catch (NoSuchMethodException ignored) {
                // probar el siguiente nombre (record accessor vs getter clásico)
            }
        }
        throw new NoSuchMethodException(target.getClass().getName() + "#" + String.join("|", names));
    }

    /** UUID (32 hex) del jugador a partir del base64 de la propiedad "textures". null si no se puede. */
    static String profileIdFromProperty(Object property) throws ReflectiveOperationException {
        Object value = call(property, "value", "getValue");
        if (!(value instanceof String)) return null;
        byte[] raw = Base64.getMimeDecoder().decode((String) value);
        Map<String, Object> payload = MiniJson.parseObject(new String(raw, StandardCharsets.UTF_8));
        return CapeState.normalizeUuid(MiniJson.str(payload, "profileId"));
    }

    static String profileIdFromGameProfile(Object gameProfile) throws ReflectiveOperationException {
        Object id = call(gameProfile, "getId", "id");
        return id == null ? null : CapeState.normalizeUuid(id.toString());
    }

    /**
     * Copia de la propiedad con {@code suffix} añadido al NOMBRE; valor y firma quedan idénticos, así que authlib la
     * decodifica y la valida igual (solo lee value() y signature()). Property compara también el nombre: la copia es
     * otra clave para cualquier caché que la use. null si no se puede construir.
     */
    static Object withNameSuffix(Object property, String suffix) throws ReflectiveOperationException {
        Object name = call(property, "name", "getName");
        Object value = call(property, "value", "getValue");
        Object signature = call(property, "signature", "getSignature");
        if (!(name instanceof String) || !(value instanceof String)) return null;
        return property.getClass().getConstructor(String.class, String.class, String.class)
            .newInstance(name + suffix, value, signature);
    }

    /**
     * Devuelve {@code result} con la capa (y la elytra) apuntando a {@code url}. Si ya apunta ahí,
     * devuelve el mismo objeto (idempotente). Mantiene intactos skin y signatureState.
     */
    static Object withCape(Object result, String url, ClassLoader loader) throws ReflectiveOperationException {
        if (result == null) return null;
        Class<?> textureClass = Class.forName(TEXTURE, false, loader);
        if (result instanceof Map) return withCapeInMap((Map<?, ?>) result, url, textureClass);
        return withCapeInRecord(result, url, textureClass);
    }

    /**
     * Devuelve {@code result} sin capa ni elytra (la skin y signatureState quedan intactas). Si ya no tiene
     * ninguna, devuelve el mismo objeto.
     */
    static Object withoutCape(Object result, ClassLoader loader) throws ReflectiveOperationException {
        if (result == null) return null;
        Class<?> textureClass = Class.forName(TEXTURE, false, loader);
        if (result instanceof Map) return withoutCapeInMap((Map<?, ?>) result, textureClass);
        return withoutCapeInRecord(result, textureClass);
    }

    private static Object withoutCapeInMap(Map<?, ?> map, Class<?> textureClass) throws ReflectiveOperationException {
        Class<?> typeClass = Class.forName(TEXTURE + "$Type", false, textureClass.getClassLoader());
        Object capeKey = enumConstant(typeClass, "CAPE");
        Object elytraKey = enumConstant(typeClass, "ELYTRA");
        if (capeKey == null) throw new NoSuchFieldException("Type.CAPE");
        if (!map.containsKey(capeKey) && (elytraKey == null || !map.containsKey(elytraKey))) return map;
        Map<Object, Object> copy = new HashMap<Object, Object>(map);
        copy.remove(capeKey);
        if (elytraKey != null) copy.remove(elytraKey);
        return copy;
    }

    private static Object withoutCapeInRecord(Object result, Class<?> textureClass) throws ReflectiveOperationException {
        if (call(result, "cape") == null && call(result, "elytra") == null) return result;
        Object skin = call(result, "skin");
        Object signature = call(result, "signatureState");
        for (Constructor<?> c : result.getClass().getConstructors()) {
            Class<?>[] p = c.getParameterTypes();
            if (p.length == 4 && p[0] == textureClass && p[1] == textureClass && p[2] == textureClass) {
                return c.newInstance(skin, null, null, signature);
            }
        }
        throw new NoSuchMethodException("constructor (skin, cape, elytra, signatureState) de " + result.getClass().getName());
    }

    private static Object newTexture(Class<?> textureClass, String url) throws ReflectiveOperationException {
        return textureClass.getConstructor(String.class, Map.class).newInstance(url, null);
    }

    private static Object enumConstant(Class<?> enumClass, String name) {
        for (Object c : enumClass.getEnumConstants()) {
            if (((Enum<?>) c).name().equals(name)) return c;
        }
        return null;
    }

    /** authlib ≤ 5.x: Map<MinecraftProfileTexture.Type, MinecraftProfileTexture>. */
    private static Object withCapeInMap(Map<?, ?> map, String url, Class<?> textureClass) throws ReflectiveOperationException {
        Class<?> typeClass = Class.forName(TEXTURE + "$Type", false, textureClass.getClassLoader());
        Object capeKey = enumConstant(typeClass, "CAPE");
        Object elytraKey = enumConstant(typeClass, "ELYTRA");
        if (capeKey == null) throw new NoSuchFieldException("Type.CAPE");
        Object current = map.get(capeKey);
        if (current != null && url.equals(call(current, "getUrl"))) return map;
        Object texture = newTexture(textureClass, url);
        Map<Object, Object> copy = new HashMap<Object, Object>(map);   // el original puede ser inmutable
        copy.put(capeKey, texture);
        if (elytraKey != null) copy.put(elytraKey, texture);
        return copy;
    }

    /** authlib ≥ 6.x: record MinecraftProfileTextures(skin, cape, elytra, signatureState). */
    private static Object withCapeInRecord(Object result, String url, Class<?> textureClass) throws ReflectiveOperationException {
        Object current = call(result, "cape");
        if (current != null && url.equals(call(current, "getUrl"))) return result;
        Object texture = newTexture(textureClass, url);
        Object skin = call(result, "skin");
        Object signature = call(result, "signatureState");
        for (Constructor<?> c : result.getClass().getConstructors()) {
            Class<?>[] p = c.getParameterTypes();
            if (p.length == 4 && p[0] == textureClass && p[1] == textureClass && p[2] == textureClass) {
                return c.newInstance(skin, texture, texture, signature);
            }
        }
        throw new NoSuchMethodException("constructor (skin, cape, elytra, signatureState) de " + result.getClass().getName());
    }
}
