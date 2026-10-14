package com.ethernal.capes.agent;

import static org.junit.jupiter.api.Assertions.*;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

/** Época A (authlib ≤ 5.x, resultado Map): el Map que devuelve authlib no se toca, se copia. */
class AuthlibBridgeMapTest {
    static Stream<Fixtures.Era> mapEras() { return Fixtures.ERAS.stream().filter(Fixtures.Era::mapEra); }

    @SuppressWarnings({"unchecked", "rawtypes"})
    @ParameterizedTest
    @MethodSource("mapEras")
    void withCapeCopiesInsteadOfMutatingAnImmutableOriginal(Fixtures.Era era) throws Exception {
        PatchingLoader loader = new PatchingLoader(Fixtures.libraries(era.mc()));
        Class<?> tex = loader.loadClass("com.mojang.authlib.minecraft.MinecraftProfileTexture");
        Class<?> type = loader.loadClass("com.mojang.authlib.minecraft.MinecraftProfileTexture$Type");
        Object skinKey = Enum.valueOf((Class) type, "SKIN");
        Object capeKey = Enum.valueOf((Class) type, "CAPE");
        Object elytraKey = Enum.valueOf((Class) type, "ELYTRA");
        Object skin = tex.getConstructor(String.class, Map.class).newInstance("https://textures.minecraft.net/texture/skin", null);
        Map<Object, Object> backing = new HashMap<>();
        backing.put(skinKey, skin);
        Map<Object, Object> original = Collections.unmodifiableMap(backing);   // authlib puede devolver un mapa inmutable
        String url = "https://cdn.example/capes/x.png";

        Object out = AuthlibBridge.withCape(original, url, loader);

        assertNotSame(original, out);
        Map<?, ?> m = (Map<?, ?>) out;
        assertSame(skin, m.get(skinKey));
        assertEquals(url, tex.getMethod("getUrl").invoke(m.get(capeKey)));
        assertEquals(url, tex.getMethod("getUrl").invoke(m.get(elytraKey)));
        assertEquals(Map.of(skinKey, skin), backing, "el Map original no debe modificarse");
    }
}
