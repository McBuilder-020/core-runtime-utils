package com.ethernal.capes.agent;

import java.lang.instrument.ClassFileTransformer;
import java.security.ProtectionDomain;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassVisitor;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;

/**
 * Parchea authlib por FIRMA (no por nombre de clase: en authlib 10 la implementación se renombró):
 * antes de cada ARETURN de un método concreto que encaje, pasa el resultado por CapeHook.
 *
 * Fail-safe: ante cualquier problema la clase se carga sin tocar.
 */
public final class AuthlibTransformer implements ClassFileTransformer {
    private static final String HOOK = "com/ethernal/capes/agent/CapeHook";
    private static final String HOOK_DESC = "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;";
    private static final String HOOK_CLASS = HOOK.replace('/', '.');

    enum Rule {
        /** authlib ≥ 6.x */
        UNPACK("unpackTextures",
            "(Lcom/mojang/authlib/properties/Property;)Lcom/mojang/authlib/minecraft/MinecraftProfileTextures;",
            "rewriteTextures", "com/mojang/authlib/minecraft/MinecraftProfileTextures"),
        /**
         * authlib ≥ 6.x: la propiedad "textures" empaquetada del perfil. Es parte de la clave de la caché de skins
         * del juego (15 s), así que marcarla con el estado del launcher obliga a volver a pasar por UNPACK.
         */
        PACKED("getPackedTextures",
            "(Lcom/mojang/authlib/GameProfile;)Lcom/mojang/authlib/properties/Property;",
            "rewritePacked", "com/mojang/authlib/properties/Property"),
        /** authlib ≤ 5.x */
        GET_TEXTURES("getTextures",
            "(Lcom/mojang/authlib/GameProfile;Z)Ljava/util/Map;",
            "rewriteMap", "java/util/Map");

        final String method;
        final String desc;
        final String hook;
        final String returnType;

        Rule(String method, String desc, String hook, String returnType) {
            this.method = method;
            this.desc = desc;
            this.hook = hook;
            this.returnType = returnType;
        }
    }

    record Patched(byte[] bytes, Set<Rule> rules) {}

    /** Clases de com/mojang/authlib/ que han pasado por el transformer y las que encajaron con alguna regla. */
    private final AtomicInteger authlibClasses = new AtomicInteger();
    private final AtomicInteger matchedClasses = new AtomicInteger();
    private final AtomicBoolean silenceWarned = new AtomicBoolean();

    @Override
    public byte[] transform(ClassLoader loader, String className, Class<?> redefined, ProtectionDomain pd, byte[] buf) {
        if (className == null || !className.startsWith("com/mojang/authlib/")) return null;
        authlibClasses.incrementAndGet();
        try {
            Patched p = patch(buf);
            if (p == null) return null;
            matchedClasses.incrementAndGet();
            // El bytecode parcheado referencia CapeHook y lo resuelve con el loader que define esta clase. En el
            // juego real ese loader es el KnotClassLoader de Fabric, que NO delega en el classpath de la JVM: si
            // no alcanza CapeHook, cada llamada al método enganchado lanzaría NoClassDefFoundError y rompería la
            // carga de skins de todos los jugadores. Peor que perder la capa: no se parchea.
            if (!hookReachableFrom(loader)) {
                AgentLog.warn("CapeHook no es visible desde el loader de " + className + " (" + loader
                    + "): NO se parchea y esa clase no mostrará capas Ethernal");
                return null;
            }
            AgentLog.info("hook " + p.rules() + " aplicado en " + className + " (loader=" + loader + ")");
            return p.bytes();
        } catch (Throwable t) {
            AgentLog.error("no se pudo parchear " + className + " (se carga sin tocar)", t);
            return null;
        }
    }

    /** ¿Resuelve {@code loader} (null = bootstrap) la clase del hook? No la inicializa. */
    private static boolean hookReachableFrom(ClassLoader loader) {
        try {
            Class.forName(HOOK_CLASS, false, loader);
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * Fail-safe silencioso: si authlib se reestructura y ninguna firma encaja, el agente no rompe nada pero las capas
     * desaparecen sin rastro. Avisa (una sola vez) cuando ya se cargó alguna clase de authlib y ninguna encajó.
     *
     * @return true si escribió el aviso
     */
    boolean warnIfNothingPatched() {
        if (authlibClasses.get() == 0 || matchedClasses.get() > 0) return false;
        if (!silenceWarned.compareAndSet(false, true)) return false;
        AgentLog.warn("ninguna clase de com/mojang/authlib encajó con las reglas " + java.util.Arrays.toString(Rule.values())
            + " (" + authlibClasses.get() + " clases de authlib cargadas); las capas Ethernal no se mostrarán: authlib "
            + "habrá cambiado de forma y hay que actualizar el agente");
        return true;
    }

    /**
     * Hilo daemon que, tras {@code periodMs}, comprueba {@link #warnIfNothingPatched()}; repite hasta {@code rounds}
     * veces mientras authlib aún no haya cargado, y termina en cuanto hay veredicto (encajó algo o ya avisó).
     */
    void startSilenceWatchdog(long periodMs, int rounds) {
        try {
            Thread t = new Thread(() -> {
                for (int i = 0; i < rounds; i++) {
                    try {
                        Thread.sleep(periodMs);
                    } catch (InterruptedException e) {
                        return;
                    }
                    if (matchedClasses.get() > 0 || warnIfNothingPatched()) return;
                }
            }, "ethernal-cape-watchdog");
            t.setDaemon(true);
            t.start();
        } catch (Throwable ignored) {
            // un vigilante que no arranca no debe afectar al juego
        }
    }

    private static Rule ruleFor(int access, String name, String desc) {
        if ((access & (Opcodes.ACC_ABSTRACT | Opcodes.ACC_STATIC | Opcodes.ACC_NATIVE | Opcodes.ACC_SYNTHETIC | Opcodes.ACC_BRIDGE)) != 0) return null;
        for (Rule r : Rule.values()) {
            if (r.method.equals(name) && r.desc.equals(desc)) return r;
        }
        return null;
    }

    /** null si no hay nada que parchear. Lanza IllegalArgumentException si ASM no soporta el class file. */
    static Patched patch(byte[] classBytes) {
        ClassReader reader = new ClassReader(classBytes);

        // Pasada 1: métodos que encajan y son seguros. El hook relee el parámetro 1 (slot 1) antes
        // de cada ARETURN; si el método lo reasigna, ya no sería el valor original → se descarta.
        Map<String, Rule> targets = new HashMap<>();
        reader.accept(new ClassVisitor(Opcodes.ASM9) {
            @Override
            public MethodVisitor visitMethod(int access, String name, String desc, String signature, String[] exceptions) {
                Rule rule = ruleFor(access, name, desc);
                if (rule == null) return null;
                final String key = name + desc;
                targets.put(key, rule);
                return new MethodVisitor(Opcodes.ASM9) {
                    @Override
                    public void visitVarInsn(int opcode, int var) {
                        if (opcode == Opcodes.ASTORE && var == 1) targets.remove(key);
                    }
                };
            }
        }, ClassReader.SKIP_DEBUG | ClassReader.SKIP_FRAMES);
        if (targets.isEmpty()) return null;

        // Pasada 2: insertar la llamada. COMPUTE_MAXS basta: lo insertado va justo antes de un ARETURN
        // y no altera los stack map frames existentes.
        ClassWriter writer = new ClassWriter(reader, ClassWriter.COMPUTE_MAXS);
        Set<Rule> applied = EnumSet.noneOf(Rule.class);
        reader.accept(new ClassVisitor(Opcodes.ASM9, writer) {
            @Override
            public MethodVisitor visitMethod(int access, String name, String desc, String signature, String[] exceptions) {
                MethodVisitor mv = super.visitMethod(access, name, desc, signature, exceptions);
                Rule rule = targets.get(name + desc);
                if (rule == null) return mv;
                applied.add(rule);
                return new MethodVisitor(Opcodes.ASM9, mv) {
                    @Override
                    public void visitInsn(int opcode) {
                        if (opcode == Opcodes.ARETURN) {
                            super.visitVarInsn(Opcodes.ALOAD, 1);
                            super.visitMethodInsn(Opcodes.INVOKESTATIC, HOOK, rule.hook, HOOK_DESC, false);
                            super.visitTypeInsn(Opcodes.CHECKCAST, rule.returnType);
                        }
                        super.visitInsn(opcode);
                    }
                };
            }
        }, 0);
        return new Patched(writer.toByteArray(), applied);
    }
}
