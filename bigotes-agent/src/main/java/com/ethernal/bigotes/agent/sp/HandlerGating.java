package com.ethernal.bigotes.agent.sp;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;
import java.util.function.Supplier;

import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.Type;
import org.objectweb.asm.tree.AbstractInsnNode;
import org.objectweb.asm.tree.AnnotationNode;
import org.objectweb.asm.tree.ClassNode;
import org.objectweb.asm.tree.FieldInsnNode;
import org.objectweb.asm.tree.InsnList;
import org.objectweb.asm.tree.InsnNode;
import org.objectweb.asm.tree.IntInsnNode;
import org.objectweb.asm.tree.JumpInsnNode;
import org.objectweb.asm.tree.LabelNode;
import org.objectweb.asm.tree.MethodInsnNode;
import org.objectweb.asm.tree.MethodNode;
import org.objectweb.asm.tree.TypeInsnNode;
import org.objectweb.asm.tree.VarInsnNode;

/**
 * Deja inertes, mientras {@link SpGuard#vanilla()} sea true, los handlers de Mixin que pertenecen a mods
 * apagados.
 *
 * Cuando Mixin fusiona un mixin en su clase objetivo borra las anotaciones del inyector (@Inject, @Redirect...)
 * y deja el método con un prefijo según el tipo y la anotación {@code @MixinMerged(mixin=...)}. Con eso basta:
 * el prefijo dice qué devolver para que el código del juego siga como si el mixin no existiera, y el mixin
 * dice a qué mod pertenece. Al principio de cada handler de un mod apagado se inserta
 * {@code if (SpGuard.vanilla()) return <neutro>;}:
 *
 *   handler$ (@Inject), args$ (@ModifyArgs)         → return
 *   localvar$, modify$, constant$ y los modify* de MixinExtras → return del primer parámetro (el valor sin tocar)
 *   wrapWithCondition$                               → return true
 *   wrapOperation$, wrapMethod$                      → return operation.call(argumentos originales)
 *   redirect$                                        → hace la llamada ORIGINAL (se deduce comparando con la clase cruda)
 *   @Overwrite (sin prefijo)                         → llama a una copia del cuerpo original (de la clase cruda)
 */
final class HandlerGating implements Opcodes {
    static final String MIXIN_MERGED = "Lorg/spongepowered/asm/mixin/transformer/meta/MixinMerged;";
    static final String MIXIN_MERGED_MARKER = "org/spongepowered/asm/mixin/transformer/meta/MixinMerged";
    private static final String OPERATION_DESC = "Lcom/llamalad7/mixinextras/injector/wrapoperation/Operation;";
    private static final String OPERATION = "com/llamalad7/mixinextras/injector/wrapoperation/Operation";

    private HandlerGating() {}

    static final class Result {
        /** Bytes nuevos, o null si no cambió nada. */
        byte[] bytes;
        int gated;
        int kept;
        /** Métodos que el mixin solo añade (accessors, auxiliares): no cambian el juego vanilla, no hay nada que apagar. */
        int added;
        /** Handlers de mods apagados que se dejan activos porque definen estado (p. ej. datos sincronizados). */
        int stateful;
        /** Handlers de mods apagados que no se pudieron neutralizar (nombre + descriptor). */
        final List<String> unsupported = new ArrayList<>();
        /** Mixins (clase) de los handlers neutralizados. */
        final Set<String> mixins = new LinkedHashSet<>();
    }

    /** Handlers de esta clase que se llaman desde un método de definición de estado (nombre en {@code stateMethods}). */
    private static Set<String> stateCallees(ClassNode cn, String[] stateMethods) {
        Set<String> out = new java.util.HashSet<>();
        if (stateMethods == null || stateMethods.length == 0) return out;
        Set<String> names = new java.util.HashSet<>(java.util.Arrays.asList(stateMethods));
        for (MethodNode m : cn.methods) {
            if (!names.contains(m.name)) continue;
            for (AbstractInsnNode n = m.instructions.getFirst(); n != null; n = n.getNext()) {
                if (n instanceof MethodInsnNode && ((MethodInsnNode) n).owner.equals(cn.name)) {
                    out.add(((MethodInsnNode) n).name + ((MethodInsnNode) n).desc);
                }
            }
        }
        return out;
    }

    /** Búsqueda rápida: ¿el .class menciona MixinMerged? Descarta casi todas las clases sin parsear. */
    static boolean hasMarker(byte[] b) {
        byte[] needle = MIXIN_MERGED_MARKER.getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        outer:
        for (int i = 0, end = b.length - needle.length; i <= end; i++) {
            if (b[i] != needle[0]) continue;
            for (int j = 1; j < needle.length; j++) {
                if (b[i + j] != needle[j]) continue outer;
            }
            return true;
        }
        return false;
    }

    static Result apply(byte[] bytes, Predicate<String> mixinDisabled) {
        return apply(bytes, mixinDisabled, null, null);
    }

    static Result apply(byte[] bytes, Predicate<String> mixinDisabled, java.util.function.Function<String, byte[]> rawLookup) {
        return apply(bytes, mixinDisabled, rawLookup, null);
    }

    /** Prefijos que Mixin y MixinExtras ponen a los handlers de inyectores. Cualquier otro nombre con '$' es un añadido. */
    private static final Set<String> INJECTOR_PREFIXES = new java.util.HashSet<>(java.util.Arrays.asList(
            "handler", "args", "localvar", "modify", "constant", "modifyExpressionValue", "modifyReceiver",
            "modifyReturnValue", "wrapWithCondition", "wrapOperation", "wrapMethod", "redirect"));

    /**
     * @param rawLookup da los bytes de una clase SIN mixins por su nombre interno (null si no se puede leer); se usa
     *                  solo si hace falta, para neutralizar @Redirect (deduciendo la llamada original), @Overwrite
     *                  (restaurando el cuerpo original) y los métodos heredados que un mixin sobrescribe (llamando a
     *                  super). Puede ser null.
     */
    static Result apply(byte[] bytes, Predicate<String> mixinDisabled, java.util.function.Function<String, byte[]> rawLookup,
                        String[] neverGateTypes) {
        return apply(bytes, mixinDisabled, rawLookup, neverGateTypes, null);
    }

    /**
     * @param stateMethods antes de 1.20.5 los datos sincronizados se definen en un método (defineSynchedData) en vez de en
     *                     un Builder: los handlers que se llaman desde un método con uno de estos nombres definen estado y
     *                     no se neutralizan.
     */
    static Result apply(byte[] bytes, Predicate<String> mixinDisabled, java.util.function.Function<String, byte[]> rawLookup,
                        String[] neverGateTypes, String[] stateMethods) {
        ClassNode cn = new ClassNode();
        new ClassReader(bytes).accept(cn, 0);
        Result r = new Result();
        // Antes de la versión 50 no hay StackMapTable y el prólogo no necesita frame; no se toca ese código legado.
        if ((cn.version & 0xFFFF) < 50) return r;

        Set<String> stateCallees = stateCallees(cn, stateMethods);
        List<MethodNode> redirects = new ArrayList<>();
        List<MethodNode> overwrites = new ArrayList<>();
        Map<MethodNode, String> mixinOf = new HashMap<>();
        for (MethodNode m : new ArrayList<>(cn.methods)) {
            String mixin = mergedMixin(m);
            if (mixin == null) continue;
            if (!mixinDisabled.test(mixin)) {
                r.kept++;
                continue;
            }
            if (definesState(m, neverGateTypes) || stateCallees.contains(m.name + m.desc)) {
                r.kept++;   // define estado de entidad: neutralizarlo la rompe, se deja activo
                r.stateful++;
                continue;
            }
            String prefix = prefixOf(m.name);
            InsnList neutral = neutralFor(prefix, m);
            if (neutral != null) {
                insertGate(m, neutral);
                r.gated++;
                r.mixins.add(mixin);
            } else if (prefix.equals("redirect")) {
                redirects.add(m);
                mixinOf.put(m, mixin);
            } else if (prefix.isEmpty()) {
                // sin prefijo: un @Overwrite, un override de un método heredado o un método que el mixin solo añade
                overwrites.add(m);
                mixinOf.put(m, mixin);
            } else if (INJECTOR_PREFIXES.contains(prefix)) {
                r.unsupported.add(m.name + m.desc + " [" + mixin + "]");
            } else {
                r.added++;   // accessor, invoker, lambda o auxiliar que el mixin añade: no hay nada que restaurar
            }
        }

        if (!redirects.isEmpty() || !overwrites.isEmpty()) {
            ClassNode raw = null;
            byte[] rawBytes = rawLookup == null ? null : rawLookup.apply(cn.name);
            if (rawBytes != null) {
                raw = new ClassNode();
                new ClassReader(rawBytes).accept(raw, 0);
            }
            for (MethodNode m : redirects) {
                if (!hasSite(cn, m)) {
                    r.added++;   // Mixin no encontro su objetivo y dejo el handler sin usar
                    continue;
                }
                InsnList neutral = raw == null ? null : redirectNeutral(cn, raw, m);
                if (neutral == null) {
                    r.unsupported.add(m.name + m.desc + " [" + mixinOf.get(m) + "]");
                    continue;
                }
                insertGate(m, neutral);
                r.gated++;
                r.mixins.add(mixinOf.get(m));
            }
            for (MethodNode m : overwrites) {
                // 1) @Overwrite de un método de la propia clase: se restaura su cuerpo original
                InsnList neutral = raw == null ? null : overwriteNeutral(cn, raw, m);
                // 2) override de un método heredado: se llama al de la superclase
                if (neutral == null && inheritedDeclares(cn, m, rawLookup)) neutral = superCall(cn, m);
                if (neutral == null) {
                    // 3) lo añade el mixin y nadie lo declaraba antes: nada que restaurar
                    r.added++;
                    continue;
                }
                insertGate(m, neutral);
                r.gated++;
                r.mixins.add(mixinOf.get(m));
            }
        }

        if (r.gated == 0) return r;
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cn.accept(cw);
        r.bytes = cw.toByteArray();
        return r;
    }

    private static boolean definesState(MethodNode m, String[] neverGateTypes) {
        if (neverGateTypes == null) return false;
        for (String t : neverGateTypes) {
            if (m.desc.contains(t)) return true;
        }
        return false;
    }

    /** Inserta al principio del método: if (SpGuard.vanilla()) { neutral }. */
    private static void insertGate(MethodNode m, InsnList neutral) {
        LabelNode go = new LabelNode();
        InsnList pro = new InsnList();
        pro.add(new MethodInsnNode(INVOKESTATIC, ClientPatch.GUARD, "vanilla", "()Z", false));
        pro.add(new JumpInsnNode(IFEQ, go));
        pro.add(neutral);
        pro.add(go);
        ClientPatch.addFrameIfNeeded(m, pro, go);
        m.instructions.insert(pro);
    }

    // ------------------------------------------------------------------ lectura de @MixinMerged y prefijo

    static String mergedMixin(MethodNode m) {
        String v = mergedMixin(m.visibleAnnotations);
        return v != null ? v : mergedMixin(m.invisibleAnnotations);
    }

    private static String mergedMixin(List<AnnotationNode> anns) {
        if (anns == null) return null;
        for (AnnotationNode a : anns) {
            if (!MIXIN_MERGED.equals(a.desc) || a.values == null) continue;
            for (int i = 0; i + 1 < a.values.size(); i += 2) {
                if ("mixin".equals(a.values.get(i)) && a.values.get(i + 1) instanceof String) {
                    return (String) a.values.get(i + 1);
                }
            }
        }
        return null;
    }

    /** "handler$zcj000$mod$nombre" → "handler"; sin '$' (p. ej. un @Overwrite) → "". */
    static String prefixOf(String methodName) {
        int i = methodName.indexOf('$');
        return i < 0 ? "" : methodName.substring(0, i);
    }

    // ------------------------------------------------------------------ qué devolver según el tipo de inyector

    private static InsnList neutralFor(String prefix, MethodNode m) {
        Type ret = Type.getReturnType(m.desc);
        Type[] args = Type.getArgumentTypes(m.desc);
        boolean isStatic = (m.access & ACC_STATIC) != 0;
        InsnList l = new InsnList();
        switch (prefix) {
            case "handler":
            case "args":
                if (ret.getSort() != Type.VOID) return null;
                l.add(new InsnNode(RETURN));
                return l;
            case "localvar":
            case "modify":
            case "constant":
            case "modifyExpressionValue":
            case "modifyReceiver":
            case "modifyReturnValue":
                if (args.length == 0 || !args[0].equals(ret)) return null;
                l.add(new VarInsnNode(ret.getOpcode(ILOAD), isStatic ? 0 : 1));
                l.add(new InsnNode(ret.getOpcode(IRETURN)));
                return l;
            case "wrapWithCondition":
                if (ret.getSort() != Type.BOOLEAN) return null;
                l.add(new InsnNode(ICONST_1));
                l.add(new InsnNode(IRETURN));
                return l;
            case "wrapOperation":
            case "wrapMethod":
                return wrapNeutral(ret, args, isStatic);
            default:
                return null;
        }
    }

    /** return operation.call(new Object[]{ argumentos originales }), con el cast/unboxing del tipo de retorno. */
    private static InsnList wrapNeutral(Type ret, Type[] args, boolean isStatic) {
        int opIndex = -1;
        int opSlot = -1;
        int slot = isStatic ? 0 : 1;
        for (int i = 0; i < args.length; i++) {
            if (args[i].getDescriptor().equals(OPERATION_DESC)) {
                opIndex = i;
                opSlot = slot;
                break;
            }
            slot += args[i].getSize();
        }
        if (opIndex < 0) return null;

        InsnList l = new InsnList();
        l.add(new VarInsnNode(ALOAD, opSlot));
        pushInt(l, opIndex);
        l.add(new TypeInsnNode(ANEWARRAY, "java/lang/Object"));
        int s = isStatic ? 0 : 1;
        for (int i = 0; i < opIndex; i++) {
            l.add(new InsnNode(DUP));
            pushInt(l, i);
            l.add(new VarInsnNode(args[i].getOpcode(ILOAD), s));
            box(l, args[i]);
            l.add(new InsnNode(AASTORE));
            s += args[i].getSize();
        }
        l.add(new MethodInsnNode(INVOKEINTERFACE, OPERATION, "call", "([Ljava/lang/Object;)Ljava/lang/Object;", true));
        unboxAndReturn(l, ret);
        return l;
    }

    private static void pushInt(InsnList l, int v) {
        if (v >= -1 && v <= 5) l.add(new InsnNode(ICONST_0 + v));
        else if (v <= Byte.MAX_VALUE) l.add(new IntInsnNode(BIPUSH, v));
        else l.add(new IntInsnNode(SIPUSH, v));
    }

    private static void box(InsnList l, Type t) {
        String owner;
        String desc;
        switch (t.getSort()) {
            case Type.BOOLEAN: owner = "java/lang/Boolean"; desc = "(Z)Ljava/lang/Boolean;"; break;
            case Type.BYTE: owner = "java/lang/Byte"; desc = "(B)Ljava/lang/Byte;"; break;
            case Type.CHAR: owner = "java/lang/Character"; desc = "(C)Ljava/lang/Character;"; break;
            case Type.SHORT: owner = "java/lang/Short"; desc = "(S)Ljava/lang/Short;"; break;
            case Type.INT: owner = "java/lang/Integer"; desc = "(I)Ljava/lang/Integer;"; break;
            case Type.LONG: owner = "java/lang/Long"; desc = "(J)Ljava/lang/Long;"; break;
            case Type.FLOAT: owner = "java/lang/Float"; desc = "(F)Ljava/lang/Float;"; break;
            case Type.DOUBLE: owner = "java/lang/Double"; desc = "(D)Ljava/lang/Double;"; break;
            default: return;   // referencias: ya son Object
        }
        l.add(new MethodInsnNode(INVOKESTATIC, owner, "valueOf", desc, false));
    }

    private static void unboxAndReturn(InsnList l, Type ret) {
        String owner;
        String method;
        String desc;
        switch (ret.getSort()) {
            case Type.VOID:
                l.add(new InsnNode(POP));
                l.add(new InsnNode(RETURN));
                return;
            case Type.BOOLEAN: owner = "java/lang/Boolean"; method = "booleanValue"; desc = "()Z"; break;
            case Type.BYTE: owner = "java/lang/Byte"; method = "byteValue"; desc = "()B"; break;
            case Type.CHAR: owner = "java/lang/Character"; method = "charValue"; desc = "()C"; break;
            case Type.SHORT: owner = "java/lang/Short"; method = "shortValue"; desc = "()S"; break;
            case Type.INT: owner = "java/lang/Integer"; method = "intValue"; desc = "()I"; break;
            case Type.LONG: owner = "java/lang/Long"; method = "longValue"; desc = "()J"; break;
            case Type.FLOAT: owner = "java/lang/Float"; method = "floatValue"; desc = "()F"; break;
            case Type.DOUBLE: owner = "java/lang/Double"; method = "doubleValue"; desc = "()D"; break;
            default:
                l.add(new TypeInsnNode(CHECKCAST, ret.getInternalName()));
                l.add(new InsnNode(ARETURN));
                return;
        }
        l.add(new TypeInsnNode(CHECKCAST, owner));
        l.add(new MethodInsnNode(INVOKEVIRTUAL, owner, method, desc, false));
        l.add(new InsnNode(ret.getOpcode(IRETURN)));
    }

    // ------------------------------------------------------------------ @Redirect: restaurar la llamada original

    private static final class Callee {
        final int opcode;
        final String owner;
        final String name;
        final String desc;
        final boolean itf;

        Callee(MethodInsnNode n) {
            this.opcode = n.getOpcode();
            this.owner = n.owner;
            this.name = n.name;
            this.desc = n.desc;
            this.itf = n.itf;
        }

        String key() {
            return opcode + "|" + owner + "|" + name + "|" + desc + "|" + itf;
        }
    }

    /** Lo que un @Redirect puede haber sustituido: una llamada o un acceso a campo de la clase cruda. */
    private static final class Original {
        final Callee call;
        final FieldInsnNode field;

        Original(Callee c) {
            this.call = c;
            this.field = null;
        }

        Original(FieldInsnNode f) {
            this.call = null;
            this.field = f;
        }

        String key() {
            return call != null ? "M|" + call.key() : "F|" + field.getOpcode() + "|" + field.owner + "|" + field.name + "|" + field.desc;
        }

        boolean fits(MethodNode handler, String mixedSuper) {
            if (call == null) return fieldShapeMatches(handler.desc, field);
            if (call.opcode == INVOKESPECIAL && !call.name.equals("<init>")) return superCallFits(handler, call, mixedSuper);
            return shapeMatches(handler.desc, call);
        }

        InsnList build(MethodNode handler) {
            if (call == null) return fieldOriginal(handler, field);
            if (call.opcode == INVOKESPECIAL && !call.name.equals("<init>")) return superCallOriginal(handler, call);
            return callOriginal(handler, call);
        }
    }

    /**
     * Deduce lo que el @Redirect sustituyó. En cada método que llama al handler, lo sustituido es lo que aparece
     * MENOS veces en la versión fusionada que en la cruda y cuya firma encaja con la del handler. Si varias cosas
     * encajan (p. ej. dos redirects con la misma firma en el mismo método) se desempata por el ORDEN de aparición.
     */
    private static InsnList redirectNeutral(ClassNode mixed, ClassNode raw, MethodNode handler) {
        Original chosen = null;
        boolean any = false;
        for (MethodNode site : mixed.methods) {
            if (!callsHandler(mixed, site, handler)) continue;
            any = true;
            MethodNode rawSite = findMethod(raw, site.name, site.desc);
            if (rawSite == null) return null;
            Original o = resolveAtSite(mixed, site, rawSite, handler);
            if (o == null) return null;
            if (chosen == null) chosen = o;
            else if (!chosen.key().equals(o.key())) return null;   // el mismo handler debe sustituir siempre lo mismo
        }
        return (!any || chosen == null) ? null : chosen.build(handler);
    }

    private static Original resolveAtSite(ClassNode mixed, MethodNode site, MethodNode rawSite, MethodNode handler) {
        List<Original> rawSeq = elements(rawSite);
        Map<String, Integer> diff = new HashMap<>();
        for (Original o : rawSeq) diff.merge(o.key(), 1, Integer::sum);
        for (Original o : elements(site)) diff.merge(o.key(), -1, Integer::sum);

        Map<String, Original> fit = new HashMap<>();
        for (Original o : rawSeq) {
            if (diff.getOrDefault(o.key(), 0) > 0 && o.fits(handler, mixed.superName)) fit.put(o.key(), o);
        }
        if (fit.size() == 1) return fit.values().iterator().next();
        if (fit.isEmpty()) return null;

        // Ambiguo: lo que desapareció de la cruda, en su orden, se empareja con los handlers que SUSTITUYEN una
        // llamada (redirect y wrapOperation) en el orden en que aparecen en el método fusionado.
        List<Original> gone = new ArrayList<>();
        Map<String, Integer> left = new HashMap<>(diff);
        for (Original o : rawSeq) {
            int d = left.getOrDefault(o.key(), 0);
            if (d > 0) {
                gone.add(o);
                left.put(o.key(), d - 1);
            }
        }
        List<MethodInsnNode> replacing = replacingCalls(mixed, site);
        if (gone.size() != replacing.size()) return null;
        for (int i = 0; i < replacing.size(); i++) {
            MethodInsnNode r = replacing.get(i);
            if (targetsHandler(mixed, r, handler)) {
                Original o = gone.get(i);
                return o.fits(handler, mixed.superName) ? o : null;
            }
        }
        return null;
    }

    /** Llamadas y accesos a campo de un método, en orden, ignorando los que añade la maquinaria de Mixin. */
    private static List<Original> elements(MethodNode m) {
        List<Original> out = new ArrayList<>();
        for (AbstractInsnNode n = m.instructions.getFirst(); n != null; n = n.getNext()) {
            if (n instanceof MethodInsnNode) {
                MethodInsnNode mi = (MethodInsnNode) n;
                if (mi.owner.startsWith("org/spongepowered/asm/") || mi.owner.startsWith("com/llamalad7/mixinextras/")) continue;
                out.add(new Original(new Callee(mi)));
            } else if (n instanceof FieldInsnNode) {
                out.add(new Original((FieldInsnNode) n));
            }
        }
        return out;
    }

    /** Llamadas, en orden, a handlers que sustituyen una llamada original (@Redirect y @WrapOperation). */
    private static List<MethodInsnNode> replacingCalls(ClassNode mixed, MethodNode site) {
        List<MethodInsnNode> out = new ArrayList<>();
        for (AbstractInsnNode n = site.instructions.getFirst(); n != null; n = n.getNext()) {
            if (!(n instanceof MethodInsnNode)) continue;
            MethodInsnNode mi = (MethodInsnNode) n;
            if (!mi.owner.equals(mixed.name)) continue;
            if (mi.name.startsWith(BRIDGE + "redirect$") || mi.name.startsWith(BRIDGE + "wrapOperation$")) {
                out.add(mi);   // un puente de MixinExtras hacia un handler que sustituye una llamada
                continue;
            }
            MethodNode target = findMethod(mixed, mi.name, mi.desc);
            if (target == null || mergedMixin(target) == null) continue;
            String prefix = prefixOf(target.name);
            if (prefix.equals("redirect") || prefix.equals("wrapOperation")) out.add(mi);
        }
        return out;
    }

    /** Solo desarrollo: explica por qué un redirect no se resolvió (qué desapareció, qué encaja, qué sustituye). */
    static String explainRedirect(byte[] mixedBytes, byte[] rawBytes, String handlerName) {
        ClassNode mixed = new ClassNode();
        new ClassReader(mixedBytes).accept(mixed, 0);
        ClassNode raw = new ClassNode();
        new ClassReader(rawBytes).accept(raw, 0);
        StringBuilder sb = new StringBuilder();
        for (MethodNode h : mixed.methods) {
            if (!h.name.equals(handlerName)) continue;
            for (MethodNode site : mixed.methods) {
                if (!callsHandler(mixed, site, h)) continue;
                MethodNode rawSite = findMethod(raw, site.name, site.desc);
                sb.append("sitio ").append(site.name).append(site.desc).append(rawSite == null ? " (SIN equivalente en la cruda)" : "").append(System.lineSeparator());
                if (rawSite == null) continue;
                List<Original> rawSeq = elements(rawSite);
                Map<String, Integer> diff = new HashMap<>();
                for (Original o : rawSeq) diff.merge(o.key(), 1, Integer::sum);
                for (Original o : elements(site)) diff.merge(o.key(), -1, Integer::sum);
                for (Map.Entry<String, Integer> e : diff.entrySet()) {
                    if (e.getValue() > 0) sb.append("   desaparecio ").append(e.getValue()).append("x ").append(e.getKey()).append(System.lineSeparator());
                }
                sb.append("   handler: ").append(h.desc).append(System.lineSeparator());
                sb.append("   sustituyen: ");
                for (MethodInsnNode r : replacingCalls(mixed, site)) sb.append(r.name).append(' ');
                sb.append(System.lineSeparator());
            }
        }
        return sb.toString();
    }

    /** ¿La firma del handler encaja con reemplazar este acceso a campo? (get: (obj)T / ()T; put: (obj,T)V / (T)V) */
    private static boolean fieldShapeMatches(String handlerDesc, FieldInsnNode f) {
        if (f == null) return false;
        Type[] h = Type.getArgumentTypes(handlerDesc);
        Type hret = Type.getReturnType(handlerDesc);
        Type ft = Type.getType(f.desc);
        switch (f.getOpcode()) {
            case GETFIELD:
                return h.length >= 1 && h[0].getSort() >= Type.ARRAY && sameKind(hret, ft);
            case GETSTATIC:
                return sameKind(hret, ft);
            case PUTFIELD:
                return h.length >= 2 && h[0].getSort() >= Type.ARRAY && sameKind(h[1], ft) && hret.getSort() == Type.VOID;
            case PUTSTATIC:
                return h.length >= 1 && sameKind(h[0], ft) && hret.getSort() == Type.VOID;
            default:
                return false;
        }
    }

    /** Hace el acceso al campo original con los parámetros del handler. */
    private static InsnList fieldOriginal(MethodNode handler, FieldInsnNode f) {
        Type[] hargs = Type.getArgumentTypes(handler.desc);
        Type hret = Type.getReturnType(handler.desc);
        Type ft = Type.getType(f.desc);
        boolean isStatic = (handler.access & ACC_STATIC) != 0;
        boolean instanceField = f.getOpcode() == GETFIELD || f.getOpcode() == PUTFIELD;
        InsnList l = new InsnList();
        int slot = isStatic ? 0 : 1;
        boolean put = f.getOpcode() == PUTFIELD || f.getOpcode() == PUTSTATIC;
        int needed = (instanceField ? 1 : 0) + (put ? 1 : 0);
        for (int i = 0; i < needed; i++) {
            l.add(new VarInsnNode(hargs[i].getOpcode(ILOAD), slot));
            Type expected = (instanceField && i == 0) ? Type.getObjectType(f.owner) : ft;
            if (hargs[i].getSort() >= Type.ARRAY && !hargs[i].equals(expected)) {
                l.add(new TypeInsnNode(CHECKCAST, expected.getInternalName()));
            }
            slot += hargs[i].getSize();
        }
        l.add(new FieldInsnNode(f.getOpcode(), f.owner, f.name, f.desc));
        if (hret.getSort() == Type.VOID) {
            l.add(new InsnNode(RETURN));
        } else {
            if (hret.getSort() >= Type.ARRAY && !hret.equals(ft)) {
                l.add(new TypeInsnNode(CHECKCAST, hret.getInternalName()));
            }
            l.add(new InsnNode(hret.getOpcode(IRETURN)));
        }
        return l;
    }

    private static final String BRIDGE = "mixinextras$bridge$";

    /** ¿Esta llamada es al handler, o a un puente de MixinExtras que lo llama? */
    private static boolean targetsHandler(ClassNode mixed, MethodInsnNode mi, MethodNode handler) {
        if (!mi.owner.equals(mixed.name)) return false;
        if (mi.name.equals(handler.name) && mi.desc.equals(handler.desc)) return true;
        if (!mi.name.startsWith(BRIDGE)) return false;
        MethodNode bridge = findMethod(mixed, mi.name, mi.desc);
        if (bridge == null) return false;
        for (AbstractInsnNode n = bridge.instructions.getFirst(); n != null; n = n.getNext()) {
            if (n instanceof MethodInsnNode) {
                MethodInsnNode in = (MethodInsnNode) n;
                if (in.owner.equals(mixed.name) && in.name.equals(handler.name) && in.desc.equals(handler.desc)) return true;
            }
        }
        return false;
    }

    private static boolean hasSite(ClassNode mixed, MethodNode handler) {
        for (MethodNode site : mixed.methods) {
            if (callsHandler(mixed, site, handler)) return true;
        }
        return false;
    }

    private static boolean callsHandler(ClassNode mixed, MethodNode site, MethodNode handler) {
        if (site == handler || site.name.startsWith(BRIDGE)) return false;
        for (AbstractInsnNode n = site.instructions.getFirst(); n != null; n = n.getNext()) {
            if (n instanceof MethodInsnNode && targetsHandler(mixed, (MethodInsnNode) n, handler)) return true;
        }
        return false;
    }

    /** ¿La firma de la llamada, con el receptor delante si es de instancia, encaja con la del handler? */
    private static boolean shapeMatches(String handlerDesc, Callee c) {
        if (c == null) return false;
        Type[] h = Type.getArgumentTypes(handlerDesc);
        Type[] a = Type.getArgumentTypes(c.desc);
        if (c.opcode == INVOKESPECIAL) {
            // new X(args): el handler recibe los argumentos del constructor y devuelve la instancia
            if (!c.name.equals("<init>") || h.length < a.length || Type.getReturnType(handlerDesc).getSort() < Type.ARRAY) return false;
            for (int i = 0; i < a.length; i++) {
                if (!sameKind(h[i], a[i])) return false;
            }
            return true;
        }
        boolean instance = c.opcode != INVOKESTATIC;
        // Mixin deja que un @Redirect reciba, tras los de la llamada, los parametros del metodo que la contiene.
        if (h.length < a.length + (instance ? 1 : 0)) return false;
        int off = instance ? 1 : 0;
        if (instance && h[0].getSort() < Type.ARRAY) return false;
        for (int i = 0; i < a.length; i++) {
            if (!sameKind(h[i + off], a[i])) return false;
        }
        return sameKind(Type.getReturnType(handlerDesc), Type.getReturnType(c.desc));
    }

    /** super.m(args): el handler es un metodo de instancia de esta clase y recibe this como primer parametro. */
    private static boolean superCallFits(MethodNode handler, Callee c, String mixedSuper) {
        if ((handler.access & ACC_STATIC) != 0 || !c.owner.equals(mixedSuper)) return false;
        Type[] h = Type.getArgumentTypes(handler.desc);
        Type[] a = Type.getArgumentTypes(c.desc);
        if (h.length < a.length + 1 || h[0].getSort() < Type.ARRAY) return false;
        for (int i = 0; i < a.length; i++) {
            if (!sameKind(h[i + 1], a[i])) return false;
        }
        return sameKind(Type.getReturnType(handler.desc), Type.getReturnType(c.desc));
    }

    private static InsnList superCallOriginal(MethodNode handler, Callee c) {
        Type[] hargs = Type.getArgumentTypes(handler.desc);
        Type hret = Type.getReturnType(handler.desc);
        Type[] cargs = Type.getArgumentTypes(c.desc);
        Type cret = Type.getReturnType(c.desc);
        InsnList l = new InsnList();
        l.add(new VarInsnNode(ALOAD, 0));
        int slot = 1 + hargs[0].getSize();
        for (int i = 0; i < cargs.length; i++) {
            l.add(new VarInsnNode(hargs[i + 1].getOpcode(ILOAD), slot));
            if (hargs[i + 1].getSort() >= Type.ARRAY && !hargs[i + 1].equals(cargs[i])) {
                l.add(new TypeInsnNode(CHECKCAST, cargs[i].getInternalName()));
            }
            slot += hargs[i + 1].getSize();
        }
        l.add(new MethodInsnNode(INVOKESPECIAL, c.owner, c.name, c.desc, c.itf));
        if (hret.getSort() == Type.VOID) {
            if (cret.getSize() == 1) l.add(new InsnNode(POP));
            else if (cret.getSize() == 2) l.add(new InsnNode(POP2));
            l.add(new InsnNode(RETURN));
        } else {
            if (hret.getSort() >= Type.ARRAY && !hret.equals(cret)) l.add(new TypeInsnNode(CHECKCAST, hret.getInternalName()));
            l.add(new InsnNode(hret.getOpcode(IRETURN)));
        }
        return l;
    }

    private static boolean sameKind(Type x, Type y) {
        boolean xr = x.getSort() >= Type.ARRAY;
        boolean yr = y.getSort() >= Type.ARRAY;
        if (xr || yr) return xr && yr;
        return x.getSort() == y.getSort();
    }

    /** Carga los parámetros del handler tal cual y hace la llamada original, devolviendo su resultado. */
    private static InsnList callOriginal(MethodNode handler, Callee c) {
        Type[] hargs = Type.getArgumentTypes(handler.desc);
        Type hret = Type.getReturnType(handler.desc);
        Type[] cargs = Type.getArgumentTypes(c.desc);
        Type cret = Type.getReturnType(c.desc);
        boolean ctor = c.opcode == INVOKESPECIAL && c.name.equals("<init>");
        boolean instance = c.opcode != INVOKESTATIC && !ctor;
        boolean isStatic = (handler.access & ACC_STATIC) != 0;
        InsnList l = new InsnList();
        if (ctor) {
            l.add(new TypeInsnNode(NEW, c.owner));
            l.add(new InsnNode(DUP));
        }
        int slot = isStatic ? 0 : 1;
        int needed = ctor ? cargs.length : (instance ? cargs.length + 1 : cargs.length);
        for (int i = 0; i < needed; i++) {
            l.add(new VarInsnNode(hargs[i].getOpcode(ILOAD), slot));
            Type expected = instance ? (i == 0 ? Type.getObjectType(c.owner) : cargs[i - 1]) : cargs[i];
            if (hargs[i].getSort() >= Type.ARRAY && !hargs[i].equals(expected)) {
                l.add(new TypeInsnNode(CHECKCAST, expected.getInternalName()));
            }
            slot += hargs[i].getSize();
        }
        l.add(new MethodInsnNode(c.opcode, c.owner, c.name, c.desc, c.itf));
        if (ctor) {
            Type made = Type.getObjectType(c.owner);
            if (hret.getSort() >= Type.ARRAY && !hret.equals(made)) {
                l.add(new TypeInsnNode(CHECKCAST, hret.getInternalName()));
            }
            l.add(new InsnNode(ARETURN));
            return l;
        }
        if (hret.getSort() == Type.VOID) {
            if (cret.getSize() == 1) l.add(new InsnNode(POP));
            else if (cret.getSize() == 2) l.add(new InsnNode(POP2));
            l.add(new InsnNode(RETURN));
        } else {
            if (cret.getSort() == Type.VOID) return null;
            if (hret.getSort() >= Type.ARRAY && !hret.equals(cret)) {
                l.add(new TypeInsnNode(CHECKCAST, hret.getInternalName()));
            }
            l.add(new InsnNode(hret.getOpcode(IRETURN)));
        }
        return l;
    }

    // ------------------------------------------------------------------ @Overwrite: restaurar el cuerpo original

    /** Copia el cuerpo original (de la clase cruda) a un método auxiliar y el neutro lo llama. */
    private static InsnList overwriteNeutral(ClassNode mixed, ClassNode raw, MethodNode merged) {
        if (merged.name.startsWith("<")) return null;
        MethodNode orig = findMethod(raw, merged.name, merged.desc);
        if (orig == null || (orig.access & (ACC_ABSTRACT | ACC_NATIVE)) != 0) return null;
        boolean isStatic = (merged.access & ACC_STATIC) != 0;
        if (((orig.access & ACC_STATIC) != 0) != isStatic) return null;
        if ((mixed.access & ACC_INTERFACE) != 0) return null;
        String helperName = merged.name + "$eth_van";
        if (findMethod(mixed, helperName, merged.desc) == null) {
            orig.name = helperName;
            orig.access = ACC_PRIVATE | ACC_SYNTHETIC | (isStatic ? ACC_STATIC : 0);
            orig.visibleAnnotations = null;
            orig.invisibleAnnotations = null;
            orig.visibleParameterAnnotations = null;
            orig.invisibleParameterAnnotations = null;
            mixed.methods.add(orig);
        }
        Type[] args = Type.getArgumentTypes(merged.desc);
        Type ret = Type.getReturnType(merged.desc);
        InsnList l = new InsnList();
        int slot = 0;
        if (!isStatic) {
            l.add(new VarInsnNode(ALOAD, 0));
            slot = 1;
        }
        for (Type a : args) {
            l.add(new VarInsnNode(a.getOpcode(ILOAD), slot));
            slot += a.getSize();
        }
        l.add(new MethodInsnNode(isStatic ? INVOKESTATIC : INVOKESPECIAL, mixed.name, helperName, merged.desc, false));
        l.add(new InsnNode(ret.getOpcode(IRETURN)));
        return l;
    }

    /**
     * ¿Algún ancestro (clase) declara este método como heredable? Si es así, el método del mixin lo SOBRESCRIBE y el
     * comportamiento vanilla es el de la superclase. Se sigue la cadena leyendo las clases crudas.
     */
    private static boolean inheritedDeclares(ClassNode mixed, MethodNode m, java.util.function.Function<String, byte[]> rawLookup) {
        if (rawLookup == null || (m.access & (ACC_STATIC | ACC_PRIVATE)) != 0 || m.name.startsWith("<")) return false;
        String sup = mixed.superName;
        for (int depth = 0; sup != null && !sup.equals("java/lang/Object") && depth < 24; depth++) {
            byte[] b = rawLookup.apply(sup);
            if (b == null) return false;
            ClassNode s = new ClassNode();
            new ClassReader(b).accept(s, ClassReader.SKIP_CODE | ClassReader.SKIP_DEBUG | ClassReader.SKIP_FRAMES);
            MethodNode found = findMethod(s, m.name, m.desc);
            if (found != null) {
                int acc = found.access;
                return (acc & (ACC_STATIC | ACC_PRIVATE | ACC_ABSTRACT | ACC_FINAL)) == 0;
            }
            sup = s.superName;
        }
        return false;
    }

    /** return super.m(argumentos). */
    private static InsnList superCall(ClassNode mixed, MethodNode m) {
        Type[] args = Type.getArgumentTypes(m.desc);
        Type ret = Type.getReturnType(m.desc);
        InsnList l = new InsnList();
        l.add(new VarInsnNode(ALOAD, 0));
        int slot = 1;
        for (Type a : args) {
            l.add(new VarInsnNode(a.getOpcode(ILOAD), slot));
            slot += a.getSize();
        }
        l.add(new MethodInsnNode(INVOKESPECIAL, mixed.superName, m.name, m.desc, false));
        l.add(new InsnNode(ret.getOpcode(IRETURN)));
        return l;
    }

    private static MethodNode findMethod(ClassNode cn, String name, String desc) {
        for (MethodNode m : cn.methods) {
            if (m.name.equals(name) && m.desc.equals(desc)) return m;
        }
        return null;
    }
}
