package com.ethernal.bigotes.agent.sp;

import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.tree.AbstractInsnNode;
import org.objectweb.asm.tree.ClassNode;
import org.objectweb.asm.tree.FrameNode;
import org.objectweb.asm.tree.InsnList;
import org.objectweb.asm.tree.InsnNode;
import org.objectweb.asm.tree.JumpInsnNode;
import org.objectweb.asm.tree.LabelNode;
import org.objectweb.asm.tree.MethodInsnNode;
import org.objectweb.asm.tree.MethodNode;
import org.objectweb.asm.tree.TypeInsnNode;
import org.objectweb.asm.tree.VarInsnNode;

/**
 * Engancha la clase cliente de Minecraft:
 *  - cabeza de startIntegratedServer: aborta si el singleplayer está bloqueado y, si no, marca "mundo local activo"
 *    ANTES de que cargue el mundo;
 *  - colas de disconnect: marca "mundo local cerrado";
 *  - cabeza de setScreen: sustituye las pantallas de elegir/crear mundo cuando el singleplayer está bloqueado.
 */
final class ClientPatch implements Opcodes {
    static final String GUARD = "com/ethernal/bigotes/agent/sp/SpGuard";

    private ClientPatch() {}

    /**
     * Devuelve los bytes parcheados, o null si no hubo nada que parchear (se loguea qué faltó).
     * @param isClient la clase es la cliente: se engancha arranque y cierre del mundo local
     * @param isScreens la clase es la de las pantallas (la misma en 1.21.1, Gui en 26.x): se filtra setScreen
     */
    static byte[] apply(byte[] bytes, McTable t, boolean isClient, boolean isScreens) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        int patched = 0;
        int expected = (isClient ? 2 : 0) + (isScreens ? 1 : 0);
        for (MethodNode m : cn.methods) {
            if (isClient && m.name.equals(t.startName) && m.desc.equals(t.startDesc)) {
                patchStart(m, t);
                patched++;
            } else if (isClient && m.name.equals(t.stopName) && m.desc.equals(t.stopDesc)) {
                patchStop(m);
                patched++;
            } else if (isScreens && m.name.equals(t.screenName) && m.desc.equals(t.screenDesc)) {
                patchSetScreen(m, t);
                patched++;
            }
        }
        if (patched != expected) {
            SpLog.log("la clase " + cn.name + " no coincide con la tabla de la versión: parcheados " + patched + " de "
                    + expected + " métodos → el control de singleplayer NO está activo");
            return null;
        }
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cn.accept(cw);
        SpLog.log("clase " + cn.name + " parcheada (" + (isClient ? "arranque y cierre del mundo local" : "")
                + (isClient && isScreens ? " + " : "") + (isScreens ? "pantallas de mundo" : "") + ")");
        return cw.toByteArray();
    }

    /** if (SpGuard.beforeStart(this, session)) return; */
    private static void patchStart(MethodNode m, McTable t) {
        LabelNode go = new LabelNode();
        InsnList pro = new InsnList();
        pro.add(new VarInsnNode(ALOAD, 0));
        pro.add(new VarInsnNode(ALOAD, sessionLocal(m, t)));
        pro.add(new MethodInsnNode(INVOKESTATIC, GUARD, "beforeStart", "(Ljava/lang/Object;Ljava/lang/Object;)Z", false));
        pro.add(new JumpInsnNode(IFEQ, go));
        pro.add(new InsnNode(RETURN));
        pro.add(go);
        addFrameIfNeeded(m, pro, go);
        // El flag de "mundo local activo" se enciende justo DESPUÉS de la primera llamada de instancia sin argumentos
        // sobre el cliente, que es el disconnect() interno que el método hace primero (en 1.21.1 y en 26.x) y que, si
        // no, volvería a apagar el flag.
        MethodInsnNode afterDisconnect = null;
        for (AbstractInsnNode n = m.instructions.getFirst(); n != null; n = n.getNext()) {
            if (n instanceof MethodInsnNode) {
                MethodInsnNode mi = (MethodInsnNode) n;
                if (mi.desc.equals("()V") && mi.owner.equals(t.client) && mi.getOpcode() == INVOKEVIRTUAL) {
                    afterDisconnect = mi;
                    break;
                }
            }
        }
        MethodInsnNode started = new MethodInsnNode(INVOKESTATIC, GUARD, "started", "()V", false);
        if (afterDisconnect != null) {
            m.instructions.insert(afterDisconnect, started);
        } else {
            SpLog.log("no se encontró la llamada interna a disconnect() en startIntegratedServer: el flag se enciende al entrar");
            pro.add(started);
        }
        m.instructions.insert(pro);
    }

    /**
     * Índice local del parámetro "sesión del mundo" de startIntegratedServer. En 1.20.1 y 1.20.2 va DESPUÉS del nombre del
     * mundo (un String); desde 1.20.3 es el primero. Se localiza por su tipo; sin tipo en la tabla, el primero.
     */
    static int sessionLocal(MethodNode m, McTable t) {
        org.objectweb.asm.Type[] args = org.objectweb.asm.Type.getArgumentTypes(m.desc);
        int local = 1;
        for (org.objectweb.asm.Type a : args) {
            if (t.sessionClass != null && a.getSort() == org.objectweb.asm.Type.OBJECT && a.getInternalName().equals(t.sessionClass)) return local;
            local += a.getSize();
        }
        return 1;
    }

    /** Antes de cada RETURN: SpGuard.afterStop(). */
    private static void patchStop(MethodNode m) {
        for (AbstractInsnNode n = m.instructions.getFirst(); n != null; n = n.getNext()) {
            if (n.getOpcode() == RETURN) {
                m.instructions.insertBefore(n, new MethodInsnNode(INVOKESTATIC, GUARD, "afterStop", "()V", false));
            }
        }
    }

    /** screen = (Screen) SpGuard.filterScreen(this, screen); */
    private static void patchSetScreen(MethodNode m, McTable t) {
        InsnList pro = new InsnList();
        pro.add(new VarInsnNode(ALOAD, 0));
        pro.add(new VarInsnNode(ALOAD, 1));
        pro.add(new MethodInsnNode(INVOKESTATIC, GUARD, "filterScreen", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", false));
        pro.add(new TypeInsnNode(CHECKCAST, t.screenType));
        pro.add(new VarInsnNode(ASTORE, 1));
        m.instructions.insert(pro);
    }

    /**
     * Tras la etiqueta de continuación hace falta un frame del verificador, salvo que la primera instrucción
     * real del método ya traiga uno (dos frames en el mismo offset son inválidos).
     */
    static void addFrameIfNeeded(MethodNode m, InsnList pro, LabelNode go) {
        AbstractInsnNode first = m.instructions.getFirst();
        while (first != null && (first.getOpcode() < 0) && !(first instanceof FrameNode)) {
            first = first.getNext();
        }
        if (!(first instanceof FrameNode)) {
            pro.add(new FrameNode(F_SAME, 0, null, 0, null));
        }
    }
}
