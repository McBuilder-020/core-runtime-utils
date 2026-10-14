package com.ethernal.capes.agent;

import java.io.IOException;
import java.io.InputStream;
import java.net.URLClassLoader;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/** Carga las clases REALES de authlib aplicándoles el transformer, como haría la JVM con el agente. */
final class PatchingLoader extends URLClassLoader {
    final List<String> patched = new ArrayList<>();

    PatchingLoader(List<Path> jars) throws IOException {
        super(Fixtures.urls(jars), PatchingLoader.class.getClassLoader());   // el padre ve CapeHook
    }

    @Override
    protected Class<?> findClass(String name) throws ClassNotFoundException {
        if (!name.startsWith("com.mojang.authlib.")) return super.findClass(name);
        try (InputStream in = getResourceAsStream(name.replace('.', '/') + ".class")) {
            if (in == null) throw new ClassNotFoundException(name);
            byte[] bytes = in.readAllBytes();
            AuthlibTransformer.Patched p = AuthlibTransformer.patch(bytes);
            if (p != null) {
                patched.add(name);
                bytes = p.bytes();
            }
            return defineClass(name, bytes, 0, bytes.length);
        } catch (IOException e) {
            throw new ClassNotFoundException(name, e);
        }
    }

    /** Define una clase generada en memoria (la que simula el servicio de sesión). */
    Class<?> define(String name, byte[] bytes) {
        return defineClass(name, bytes, 0, bytes.length);
    }
}
