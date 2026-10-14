package com.ethernal.bigotes.agent.sp;

import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.tree.AbstractInsnNode;
import org.objectweb.asm.tree.ClassNode;
import org.objectweb.asm.tree.FieldInsnNode;
import org.objectweb.asm.tree.FieldNode;
import org.objectweb.asm.tree.InsnList;
import org.objectweb.asm.tree.InsnNode;
import org.objectweb.asm.tree.MethodInsnNode;
import org.objectweb.asm.tree.MethodNode;
import org.objectweb.asm.tree.VarInsnNode;

/**
 * Parchea los dos puntos de Fabric API por los que pasan todos los eventos:
 *  - {@code Event}: campo extra con el invoker alternativo y {@code invoker()} que elige entre los dos;
 *  - {@code ArrayBackedEvent.update()}: tras fijar el invoker normal, calcula el alternativo.
 */
final class EventPatch implements Opcodes {
    static final String EVENT = "net/fabricmc/fabric/api/event/Event";
    static final String ARRAY_BACKED = "net/fabricmc/fabric/impl/base/event/ArrayBackedEvent";
    private static final String FIELD = "eth$vanilla";
    private static final String EVENTS = "com/ethernal/bigotes/agent/sp/SpEvents";

    private EventPatch() {}

    static byte[] patchEvent(byte[] bytes) {
        ClassNode cn = read(bytes);
        MethodNode invoker = find(cn, "invoker", "()Ljava/lang/Object;");
        if (invoker == null || find(cn, "register", "(Ljava/lang/Object;)V") == null) {
            SpLog.log("Event de Fabric API distinto al esperado: los listeners de mods apagados NO se filtran");
            return null;
        }
        cn.fields.add(new FieldNode(ACC_PUBLIC | ACC_VOLATILE | ACC_SYNTHETIC, FIELD, "Ljava/lang/Object;", null, null));
        // return SpEvents.pick(this.invoker, this.eth$vanilla);
        InsnList body = new InsnList();
        body.add(new VarInsnNode(ALOAD, 0));
        body.add(new FieldInsnNode(GETFIELD, EVENT, "invoker", "Ljava/lang/Object;"));
        body.add(new VarInsnNode(ALOAD, 0));
        body.add(new FieldInsnNode(GETFIELD, EVENT, FIELD, "Ljava/lang/Object;"));
        body.add(new MethodInsnNode(INVOKESTATIC, EVENTS, "pick", "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", false));
        body.add(new InsnNode(ARETURN));
        invoker.instructions = body;
        invoker.tryCatchBlocks.clear();
        invoker.localVariables = null;
        return write(cn);
    }

    static byte[] patchArrayBacked(byte[] bytes) {
        ClassNode cn = read(bytes);
        MethodNode update = find(cn, "update", "()V");
        if (update == null) {
            SpLog.log("ArrayBackedEvent sin update(): los listeners de mods apagados NO se filtran");
            return null;
        }
        AbstractInsnNode put = null;
        for (AbstractInsnNode n = update.instructions.getFirst(); n != null; n = n.getNext()) {
            if (n instanceof FieldInsnNode && n.getOpcode() == PUTFIELD && ((FieldInsnNode) n).name.equals("invoker")) {
                put = n;
                break;
            }
        }
        boolean hasFactory = false;
        boolean hasHandlers = false;
        for (FieldNode f : cn.fields) {
            if (f.name.equals("invokerFactory") && f.desc.equals("Ljava/util/function/Function;")) hasFactory = true;
            if (f.name.equals("handlers") && f.desc.equals("[Ljava/lang/Object;")) hasHandlers = true;
        }
        if (put == null || !hasFactory || !hasHandlers) {
            SpLog.log("ArrayBackedEvent distinto al esperado: los listeners de mods apagados NO se filtran");
            return null;
        }
        // this.eth$vanilla = SpEvents.filtered(this.invokerFactory, this.handlers);
        InsnList add = new InsnList();
        add.add(new VarInsnNode(ALOAD, 0));
        add.add(new VarInsnNode(ALOAD, 0));
        add.add(new FieldInsnNode(GETFIELD, ARRAY_BACKED, "invokerFactory", "Ljava/util/function/Function;"));
        add.add(new VarInsnNode(ALOAD, 0));
        add.add(new FieldInsnNode(GETFIELD, ARRAY_BACKED, "handlers", "[Ljava/lang/Object;"));
        add.add(new MethodInsnNode(INVOKESTATIC, EVENTS, "filtered",
                "(Ljava/util/function/Function;[Ljava/lang/Object;)Ljava/lang/Object;", false));
        add.add(new FieldInsnNode(PUTFIELD, EVENT, FIELD, "Ljava/lang/Object;"));
        update.instructions.insert(put, add);
        return write(cn);
    }

    private static ClassNode read(byte[] bytes) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        return cn;
    }

    private static byte[] write(ClassNode cn) {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cn.accept(cw);
        return cw.toByteArray();
    }

    private static MethodNode find(ClassNode cn, String name, String desc) {
        for (MethodNode m : cn.methods) {
            if (m.name.equals(name) && m.desc.equals(desc)) return m;
        }
        return null;
    }
}
