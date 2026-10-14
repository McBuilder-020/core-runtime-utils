package com.ethernal.capes.agent;

import java.io.IOException;
import java.net.URI;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.Set;

/**
 * Classloader que imita el aislamiento de classpath del KnotClassLoader de Fabric (el que carga authlib en
 * el juego real), para que el banco ejercite el caso que un loader plano no ve:
 *
 * <ul>
 *   <li>las clases del JDK se piden al padre (en Knot: {@code PLATFORM_CLASS_LOADER.getResource(..) != null});
 *   <li>cualquier otra clase que el padre también tenga solo se le pide al padre si su origen (jar o
 *       directorio) está en la lista blanca {@code validParentCodeSources}; si no, la define este loader
 *       desde sus propias URL (authlib, por ejemplo) y, si tampoco la tiene, falla con
 *       {@link ClassNotFoundException} ("hasn't been exposed to the game"), que es lo que le ocurre a
 *       {@code com.ethernal.capes.agent.CapeHook} cuando el jar del agente no está en la lista.
 * </ul>
 *
 * En Fabric la lista blanca sale de {@code LibClassifier.getSystemLibraries()}, que incluye lo que se pase en
 * {@code -Dfabric.systemLibraries}.
 */
final class IsolatingLoader extends URLClassLoader {
    private static final ClassLoader PLATFORM = ClassLoader.getPlatformClassLoader();

    private final Set<Path> validParentCodeSources = new HashSet<>();

    IsolatingLoader(URL[] urls, Set<Path> validParentCodeSources) {
        super(urls, IsolatingLoader.class.getClassLoader());
        for (Path p : validParentCodeSources) {
            try {
                this.validParentCodeSources.add(p.toRealPath());
            } catch (IOException e) {
                this.validParentCodeSources.add(p.toAbsolutePath().normalize());
            }
        }
    }

    @Override
    protected Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
        synchronized (getClassLoadingLock(name)) {
            Class<?> c = findLoadedClass(name);
            if (c == null) {
                String res = name.replace('.', '/') + ".class";
                if (PLATFORM.getResource(res) != null) {
                    c = getParent().loadClass(name);
                } else {
                    URL fromParent = getParent().getResource(res);
                    if (fromParent != null && isValidParent(fromParent, res)) {
                        c = getParent().loadClass(name);
                    } else {
                        try {
                            c = findClass(name);
                        } catch (ClassNotFoundException e) {
                            if (fromParent != null) {
                                throw new ClassNotFoundException("can't load class " + name + " at " + fromParent
                                    + " as it hasn't been exposed to the game", e);
                            }
                            throw e;
                        }
                    }
                }
            }
            if (resolve) resolveClass(c);
            return c;
        }
    }

    private boolean isValidParent(URL url, String resource) {
        try {
            return validParentCodeSources.contains(codeSource(url, resource));
        } catch (Exception e) {
            return false;
        }
    }

    /** Jar o directorio del que viene el recurso. */
    static Path codeSource(URL url, String resource) throws Exception {
        String s = url.toString();
        if (s.startsWith("jar:")) {
            return Path.of(URI.create(s.substring(4, s.indexOf("!/")))).toRealPath();
        }
        String dir = s.substring(0, s.length() - resource.length());
        return Path.of(URI.create(dir)).toRealPath();
    }
}
