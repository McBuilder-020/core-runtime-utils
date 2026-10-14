package com.ethernal.bigotes.agent.sp;

import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.tree.ClassNode;
import org.objectweb.asm.tree.InsnList;
import org.objectweb.asm.tree.InsnNode;
import org.objectweb.asm.tree.JumpInsnNode;
import org.objectweb.asm.tree.LabelNode;
import org.objectweb.asm.tree.MethodInsnNode;
import org.objectweb.asm.tree.MethodNode;
import org.objectweb.asm.tree.VarInsnNode;

/**
 * Parches del nivel 1 (ver {@link SpContent}): un prólogo {@code if (SpGuard.xxx(this)) return false;} en
 *  - {@code FeatureElement.isEnabled(FeatureFlagSet)} (método por defecto de la interfaz; nadie lo sobrescribe en 1.21.1),
 *  - {@code CommandNode.canUse(S)} de Brigadier.
 * Fuera del modo singleplayer apagado el prólogo es una lectura de un volatile y sigue el código original.
 */
final class ContentPatch implements Opcodes {
    static final String COMMAND_NODE = "com/mojang/brigadier/tree/CommandNode";

    private ContentPatch() {}

    static byte[] patchIsEnabled(byte[] bytes, McTable t) {
        return patch(bytes, t.isEnabledName, t.isEnabledDesc, "hiddenElement");
    }

    static byte[] patchCanUse(byte[] bytes) {
        return patch(bytes, "canUse", "(Ljava/lang/Object;)Z", "hiddenCommand");
    }

    /**
     * SharedSuggestionProvider.filterResources(Iterable, ..., Function idOf, Consumer): al entrar se cambia el Iterable por
     * uno sin las entradas de mods ({@code resources = SpGuard.filterSuggestions(resources, idOf)}).
     */
    static byte[] patchSuggestions(byte[] bytes, McTable t) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        int done = 0;
        for (MethodNode m : cn.methods) {
            if (!java.util.Arrays.asList(t.suggestionFilters).contains(m.name) || !m.desc.startsWith("(Ljava/lang/Iterable;")
                    || (m.access & ACC_STATIC) == 0) continue;
            org.objectweb.asm.Type[] args = org.objectweb.asm.Type.getArgumentTypes(m.desc);
            int fn = -1;
            for (int i = 0; i < args.length; i++) {
                if (args[i].getInternalName().equals("java/util/function/Function")) { fn = i; break; }
            }
            if (fn < 0) continue;
            InsnList pro = new InsnList();
            pro.add(new VarInsnNode(ALOAD, 0));
            pro.add(new VarInsnNode(ALOAD, fn));   // todos los argumentos son referencias: el índice local es la posición
            pro.add(new MethodInsnNode(INVOKESTATIC, ClientPatch.GUARD, "filterSuggestions",
                    "(Ljava/lang/Iterable;Ljava/util/function/Function;)Ljava/lang/Iterable;", false));
            pro.add(new VarInsnNode(ASTORE, 0));
            m.instructions.insert(pro);
            done++;
        }
        return finish(cn, done, "sugerencias de ids de comandos");
    }

    /** Identifier.read(StringReader): antes de devolver el id, {@code SpGuard.checkCommandId(id)} rechaza los de mods. */
    static byte[] patchIdReaders(byte[] bytes, McTable t) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        int done = 0;
        for (MethodNode m : cn.methods) {
            if (!java.util.Arrays.asList(t.idReaders).contains(m.name)
                    || !m.desc.equals("(Lcom/mojang/brigadier/StringReader;)L" + t.idClass + ";")) continue;
            for (org.objectweb.asm.tree.AbstractInsnNode n = m.instructions.getFirst(); n != null; n = n.getNext()) {
                if (n.getOpcode() != ARETURN) continue;
                InsnList chk = new InsnList();
                chk.add(new InsnNode(DUP));
                chk.add(new MethodInsnNode(INVOKESTATIC, ClientPatch.GUARD, "checkCommandId", "(Ljava/lang/Object;)V", false));
                m.instructions.insertBefore(n, chk);
            }
            done++;
        }
        return finish(cn, done, "ids escritos en comandos");
    }

    /**
     * ItemDisplayBuilder.add(ItemStack, TabVisibility): con los mods apagados las pilas de items de mods llegan VACÍAS
     * (ver {@link #patchStackCtors}) y el validador del creativo lanza «Stack size must be exactly 1». Se omiten.
     */
    static byte[] patchCreativeAdd(byte[] bytes, McTable t) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        int done = 0;
        for (MethodNode m : cn.methods) {
            if (!m.name.equals(t.creativeAddName) || !m.desc.equals(t.creativeAddDesc) || (m.access & ACC_ABSTRACT) != 0) continue;
            LabelNode go = new LabelNode();
            InsnList pro = new InsnList();
            pro.add(new VarInsnNode(ALOAD, 1));
            pro.add(new MethodInsnNode(INVOKESTATIC, ClientPatch.GUARD, "skipStack", "(Ljava/lang/Object;)Z", false));
            pro.add(new JumpInsnNode(IFEQ, go));
            pro.add(new InsnNode(RETURN));
            pro.add(go);
            ClientPatch.addFrameIfNeeded(m, pro, go);
            m.instructions.insert(pro);
            done++;
        }
        return finish(cn, done, "altas vacías a pestañas del creativo");
    }

    /**
     * Constructores canónicos de ItemStack (los que llaman a {@code Object.<init>}; los demás delegan en ellos con
     * {@code this(...)}): al final de cada uno {@code SpGuard.afterStack(this)}.
     */
    static byte[] patchStackCtors(byte[] bytes, McTable t) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        int done = 0;
        for (MethodNode m : cn.methods) {
            if (!m.name.equals("<init>") || !callsObjectInit(m)) continue;
            for (org.objectweb.asm.tree.AbstractInsnNode n = m.instructions.getFirst(); n != null; n = n.getNext()) {
                if (n.getOpcode() != RETURN) continue;
                InsnList hook = new InsnList();
                hook.add(new VarInsnNode(ALOAD, 0));
                hook.add(new MethodInsnNode(INVOKESTATIC, ClientPatch.GUARD, "afterStack", "(Ljava/lang/Object;)V", false));
                m.instructions.insertBefore(n, hook);
            }
            done++;
        }
        return finish(cn, done, "constructores de ItemStack (items de mods vacíos)");
    }

    private static boolean callsObjectInit(MethodNode m) {
        for (org.objectweb.asm.tree.AbstractInsnNode n = m.instructions.getFirst(); n != null; n = n.getNext()) {
            if (n.getOpcode() == INVOKESPECIAL && ((MethodInsnNode) n).owner.equals("java/lang/Object")
                    && ((MethodInsnNode) n).name.equals("<init>")) return true;
        }
        return false;
    }

    /** ChunkAccess.setBlockEntityNbt(nbt): {@code if (SpGuard.dropBlockEntity(nbt)) return;}. */
    static byte[] patchDropBlockEntity(byte[] bytes, McTable t) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        int done = 0;
        for (MethodNode m : cn.methods) {
            if (!m.name.equals(t.chunkSetBeNbt) || !m.desc.equals(t.chunkSetBeNbtDesc) || (m.access & (ACC_ABSTRACT | ACC_STATIC)) != 0) continue;
            LabelNode go = new LabelNode();
            InsnList pro = new InsnList();
            pro.add(new VarInsnNode(ALOAD, 1));
            pro.add(new MethodInsnNode(INVOKESTATIC, ClientPatch.GUARD, "dropBlockEntity", "(Ljava/lang/Object;)Z", false));
            pro.add(new JumpInsnNode(IFEQ, go));
            pro.add(new InsnNode(RETURN));
            pro.add(go);
            ClientPatch.addFrameIfNeeded(m, pro, go);
            m.instructions.insert(pro);
            done++;
        }
        return finish(cn, done, "block entities de mods al cargar un chunk");
    }

    /** LevelChunk.runPostLoad(): al entrar {@code SpGuard.beforePostLoad(this)}. */
    static byte[] patchPostLoad(byte[] bytes, McTable t) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        int done = 0;
        for (MethodNode m : cn.methods) {
            if (!m.name.equals(t.chunkPostLoad) || !m.desc.equals(t.chunkPostLoadDesc) || (m.access & (ACC_ABSTRACT | ACC_STATIC)) != 0) continue;
            InsnList pro = new InsnList();
            pro.add(new VarInsnNode(ALOAD, 0));
            pro.add(new MethodInsnNode(INVOKESTATIC, ClientPatch.GUARD, "beforePostLoad", "(Ljava/lang/Object;)V", false));
            m.instructions.insert(pro);
            done++;
        }
        return finish(cn, done, "bloques de mods al cargar un chunk");
    }

    /** IntegratedServerLoader.createSession(nombre): antes de cada retorno {@code SpGuard.onSession(session)}. */
    static byte[] patchSessionCreate(byte[] bytes, McTable t) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        int done = 0;
        for (MethodNode m : cn.methods) {
            if (!m.name.equals(t.sessionCreateName) || !m.desc.equals(t.sessionCreateDesc) || (m.access & ACC_STATIC) != 0) continue;
            for (org.objectweb.asm.tree.AbstractInsnNode n = m.instructions.getFirst(); n != null; n = n.getNext()) {
                if (n.getOpcode() != ARETURN) continue;
                InsnList hook = new InsnList();
                hook.add(new InsnNode(DUP));
                hook.add(new MethodInsnNode(INVOKESTATIC, ClientPatch.GUARD, "onSession", "(Ljava/lang/Object;)V", false));
                m.instructions.insertBefore(n, hook);
            }
            done++;
        }
        return finish(cn, done, "sesión del mundo (armado antes de cargar sus datos)");
    }

    /**
     * MultiPackResourceManager(type, packs): al entrar {@code packs = (List) SpGuard.filterDataPacks(type, packs)}. Va antes
     * de la llamada a {@code super()}: solo toca un argumento (un local), no {@code this}.
     */
    static byte[] patchPackManager(byte[] bytes, McTable t) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        int done = 0;
        for (MethodNode m : cn.methods) {
            if (!m.name.equals("<init>") || !m.desc.equals(t.packManagerDesc)) continue;
            InsnList pro = new InsnList();
            pro.add(new VarInsnNode(ALOAD, 1));
            pro.add(new VarInsnNode(ALOAD, 2));
            pro.add(new MethodInsnNode(INVOKESTATIC, ClientPatch.GUARD, "filterDataPacks",
                    "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", false));
            pro.add(new org.objectweb.asm.tree.TypeInsnNode(CHECKCAST, "java/util/List"));
            pro.add(new VarInsnNode(ASTORE, 2));
            m.instructions.insert(pro);
            done++;
        }
        return finish(cn, done, "packs de datos de mods en el servidor integrado");
    }

    /**
     * MinecraftServer.configurePackRepository(repo, config, ...): en cada retorno
     * {@code return (WorldDataConfiguration) SpGuard.keepMissingPacks(result, config)}.
     */
    static byte[] patchPackConfig(byte[] bytes, McTable t) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        int done = 0;
        for (MethodNode m : cn.methods) {
            if (!m.name.equals(t.configName) || !m.desc.equals(t.configDesc) || (m.access & ACC_STATIC) == 0) continue;
            String ret = org.objectweb.asm.Type.getReturnType(m.desc).getInternalName();
            for (org.objectweb.asm.tree.AbstractInsnNode n = m.instructions.getFirst(); n != null; n = n.getNext()) {
                if (n.getOpcode() != ARETURN) continue;
                InsnList epilogue = new InsnList();
                epilogue.add(new VarInsnNode(ALOAD, 1));
                epilogue.add(new MethodInsnNode(INVOKESTATIC, ClientPatch.GUARD, "keepMissingPacks",
                        "(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;", false));
                epilogue.add(new org.objectweb.asm.tree.TypeInsnNode(CHECKCAST, ret));
                m.instructions.insertBefore(n, epilogue);
            }
            done++;
        }
        return finish(cn, done, "datapacks activos del mundo");
    }

    private static byte[] finish(ClassNode cn, int done, String what) {
        if (done == 0) {
            SpLog.log("la clase " + cn.name + " no tiene los métodos esperados → " + what + " de mods NO se ocultan");
            return null;
        }
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cn.accept(cw);
        SpLog.log("clase " + cn.name + " parcheada (" + done + " método(s): " + what + " de mods ocultos en singleplayer)");
        return cw.toByteArray();
    }

    private static byte[] patch(byte[] bytes, String name, String desc, String guard) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        for (MethodNode m : cn.methods) {
            if (!m.name.equals(name) || !m.desc.equals(desc) || (m.access & ACC_ABSTRACT) != 0) continue;
            LabelNode go = new LabelNode();
            InsnList pro = new InsnList();
            pro.add(new VarInsnNode(ALOAD, 0));
            pro.add(new MethodInsnNode(INVOKESTATIC, ClientPatch.GUARD, guard, "(Ljava/lang/Object;)Z", false));
            pro.add(new JumpInsnNode(IFEQ, go));
            pro.add(new InsnNode(ICONST_0));
            pro.add(new InsnNode(IRETURN));
            pro.add(go);
            ClientPatch.addFrameIfNeeded(m, pro, go);
            m.instructions.insert(pro);
            ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
            cn.accept(cw);
            SpLog.log("clase " + cn.name + " parcheada (" + name + ": contenido de mods oculto en singleplayer)");
            return cw.toByteArray();
        }
        SpLog.log("la clase " + cn.name + " no tiene " + name + desc + " → ese contenido NO se oculta");
        return null;
    }
}
