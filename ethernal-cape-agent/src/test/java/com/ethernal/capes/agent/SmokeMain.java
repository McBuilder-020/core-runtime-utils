package com.ethernal.capes.agent;

import java.io.File;
import java.lang.reflect.Method;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Args: <factory: yggdrasil|services> <mapEra> <ownerUuid> <ownerCapeUrl> <otherUuid> <otherCapeUrl> [discoveryUrl]
 * (discoveryUrl solo hace falta con factory=services). Llama al método REAL de authlib (el que parchea el agente) para un jugador propio y uno ajeno.
 *
 * Propiedades de sistema (todas opcionales):
 * <ul>
 *   <li>{@code smoke.isolate=true}: authlib se carga con un {@link IsolatingLoader} (imita el KnotClassLoader del
 *       juego real, que NO delega en el classpath de la JVM) en lugar del app loader.
 *   <li>{@code smoke.noWhitelist=true}: con {@code smoke.isolate}, el loader aislado no deja pasar nada del padre;
 *       simula que {@code CapeHook} no es alcanzable desde authlib.
 *   <li>{@code smoke.expectVanilla=true}: el agente está desactivado; se comprueba que el jar NO está en el
 *       classpath de arranque y que authlib devuelve su resultado original (sin capa).
 * </ul>
 */
public final class SmokeMain {
    private static final String SKIN = "https://textures.minecraft.net/texture/smoke-skin";

    /** Loader con el que se cargan las clases de authlib (por defecto, el app loader). */
    private static ClassLoader loader = SmokeMain.class.getClassLoader();

    public static void main(String[] a) throws Exception {
        try {
            run(a);
            System.out.println("SMOKE_OK");
            System.exit(0);
        } catch (Throwable t) {
            t.printStackTrace(System.out);
            System.out.println("SMOKE_FAIL " + t);
            System.exit(1);
        }
    }

    private static void run(String[] a) throws Exception {
        boolean mapEra = Boolean.parseBoolean(a[1]);

        if (Boolean.getBoolean("smoke.expectVanilla")) {
            try {
                Class<?> hook = Class.forName("com.ethernal.capes.agent.CapeHook");
                check(hook.getClassLoader() != null, "con el agente desactivado CapeHook NO debe estar en el classpath de arranque");
            } catch (ClassNotFoundException ok) {
                // tampoco hace falta que exista
            }
        } else {
            Class<?> hook = Class.forName("com.ethernal.capes.agent.CapeHook");
            check(hook.getClassLoader() == null, "CapeHook debería venir del classpath de arranque, vino de " + hook.getClassLoader());
        }
        if (Boolean.getBoolean("smoke.isolate")) {
            loader = isolatingLoader();
            // como hace Knot: slf4j 2.0.1 (1.20.1) busca sus proveedores con el contexto, y debe ser el mismo loader
            Thread.currentThread().setContextClassLoader(loader);
        }

        Object service = newService(a[0], a.length > 6 ? a[6] : null);
        check(capeUrl(service, mapEra, a[2]).equals(a[3]), "capa propia");
        check(capeUrl(service, mapEra, a[4]).equals(a[5]), "capa de otro jugador (vía API)");
    }

    /** authlib y sus dependencias se definen en este loader; lo único que se le pide al padre es el JDK y la lista blanca. */
    private static ClassLoader isolatingLoader() throws Exception {
        List<URL> urls = new ArrayList<>();
        for (String e : System.getProperty("java.class.path").split(File.pathSeparator)) {
            if (!e.isEmpty()) urls.add(Path.of(e).toUri().toURL());
        }
        Set<Path> whitelist = new HashSet<>();
        String sys = System.getProperty("fabric.systemLibraries");
        if (sys != null && !Boolean.getBoolean("smoke.noWhitelist")) {
            for (String e : sys.split(File.pathSeparator)) if (!e.isEmpty()) whitelist.add(Path.of(e));
        }
        return new IsolatingLoader(urls.toArray(new URL[0]), whitelist);
    }

    private static Object newService(String factory, String discoveryUrl) throws Exception {
        if (factory.equals("yggdrasil")) {
            Class<?> c = Class.forName("com.mojang.authlib.yggdrasil.YggdrasilAuthenticationService", true, loader);
            Object auth = c.getConstructor(Proxy.class).newInstance(Proxy.NO_PROXY);
            return c.getMethod("createMinecraftSessionService").invoke(auth);
        }
        // authlib 10.x: unpackTextures valida el dominio de cada textura contra el servicio de discovery
        // (createOffline lanza "Services are unavailable"), así que se le da un discovery local con el JSON real.
        check(discoveryUrl != null, "falta la URL de discovery (7º argumento)");
        Class<?> envClass = Class.forName("com.mojang.authlib.Environment", true, loader);
        Object env = envClass.getConstructor(String.class, String.class).newInstance(discoveryUrl, "SMOKE");
        Class<?> c = Class.forName("com.mojang.authlib.services.MinecraftServicesDiscoveryService", true, loader);
        Object discovery = c.getMethod("create", Proxy.class, boolean.class, envClass).invoke(null, Proxy.NO_PROXY, false, env);
        return c.getMethod("createMinecraftSessionService").invoke(discovery);
    }

    private static String capeUrl(Object service, boolean mapEra, String uuid32) throws Exception {
        String json = "{\"timestamp\":0,\"profileId\":\"" + uuid32 + "\",\"profileName\":\"Tester\",\"textures\":{\"SKIN\":{\"url\":\"" + SKIN + "\"}}}";
        String b64 = Base64.getEncoder().encodeToString(json.getBytes(StandardCharsets.UTF_8));
        Class<?> propClass = Class.forName("com.mojang.authlib.properties.Property", true, loader);
        Object prop = propClass.getConstructor(String.class, String.class).newInstance("textures", b64);

        Object result;
        if (mapEra) {
            Class<?> gpClass = Class.forName("com.mojang.authlib.GameProfile", true, loader);
            Object profile = gpClass.getConstructor(UUID.class, String.class).newInstance(UUID.fromString(dashed(uuid32)), "Tester");
            Object props = gpClass.getMethod("getProperties").invoke(profile);
            props.getClass().getMethod("put", Object.class, Object.class).invoke(props, "textures", prop);
            Method m = service.getClass().getMethod("getTextures", gpClass, boolean.class);
            result = m.invoke(service, profile, false);
            Class<?> typeClass = Class.forName("com.mojang.authlib.minecraft.MinecraftProfileTexture$Type", true, loader);
            Object capeKey = Enum.valueOf((Class) typeClass, "CAPE");
            Object skinKey = Enum.valueOf((Class) typeClass, "SKIN");
            Object skin = ((Map<?, ?>) result).get(skinKey);
            check(skin != null && SKIN.equals(skin.getClass().getMethod("getUrl").invoke(skin)), "la skin debe conservarse");
            Object cape = ((Map<?, ?>) result).get(capeKey);
            return cape == null ? "" : (String) cape.getClass().getMethod("getUrl").invoke(cape);
        }
        Method m = service.getClass().getMethod("unpackTextures", propClass);
        result = m.invoke(service, prop);
        Object skin = result.getClass().getMethod("skin").invoke(result);
        check(skin != null && SKIN.equals(skin.getClass().getMethod("getUrl").invoke(skin)), "la skin debe conservarse");
        Object cape = result.getClass().getMethod("cape").invoke(result);
        return cape == null ? "" : (String) cape.getClass().getMethod("getUrl").invoke(cape);
    }

    private static String dashed(String u) {
        return u.replaceFirst("(\\p{XDigit}{8})(\\p{XDigit}{4})(\\p{XDigit}{4})(\\p{XDigit}{4})(\\p{XDigit}+)", "$1-$2-$3-$4-$5");
    }

    private static void check(boolean ok, String what) {
        if (!ok) throw new IllegalStateException("fallo: " + what);
    }
}
