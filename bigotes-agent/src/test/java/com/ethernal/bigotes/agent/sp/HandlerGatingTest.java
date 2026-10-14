package com.ethernal.bigotes.agent.sp;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.lang.reflect.Method;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.AnnotationVisitor;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;

class HandlerGatingTest implements Opcodes {
    private static final String OPERATION = "com/llamalad7/mixinextras/injector/wrapoperation/Operation";
    private static final String DISABLED = "com.dis.Mixin";
    private static final String KEPT = "com.keep.Mixin";

    @AfterEach
    void reset() {
        SpGuard.resetForTests();
    }

    // ------------------------------------------------------------------ clases sintéticas

    private static byte[] operationInterface() {
        ClassWriter cw = new ClassWriter(0);
        cw.visit(V17, ACC_PUBLIC | ACC_INTERFACE | ACC_ABSTRACT, OPERATION, null, "java/lang/Object", null);
        cw.visitMethod(ACC_PUBLIC | ACC_ABSTRACT | ACC_VARARGS, "call", "([Ljava/lang/Object;)Ljava/lang/Object;", null, null).visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    private static MethodVisitor merged(ClassWriter cw, int access, String name, String desc, String mixin) {
        MethodVisitor mv = cw.visitMethod(access, name, desc, null, null);
        AnnotationVisitor av = mv.visitAnnotation(HandlerGating.MIXIN_MERGED, true);
        av.visit("mixin", mixin);
        av.visit("priority", 1000);
        av.visit("sessionId", "test");
        av.visitEnd();
        mv.visitCode();
        return mv;
    }

    /** Clase "ya fusionada" con un handler de cada tipo; el cuerpo original deja una marca visible. */
    private static byte[] target(String mixin) {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(V17, ACC_PUBLIC, "gen/Target", null, "java/lang/Object", null);
        cw.visitField(ACC_PUBLIC | ACC_STATIC, "hits", "I", null, null).visitEnd();

        // handler$: hits++
        MethodVisitor mv = merged(cw, ACC_PUBLIC, "handler$aaa000$onTick", "(Ljava/lang/Object;)V", mixin);
        mv.visitFieldInsn(GETSTATIC, "gen/Target", "hits", "I");
        mv.visitInsn(ICONST_1);
        mv.visitInsn(IADD);
        mv.visitFieldInsn(PUTSTATIC, "gen/Target", "hits", "I");
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();

        // localvar$: devuelve el doble
        mv = merged(cw, ACC_PUBLIC, "localvar$aaa000$twice", "(I)I", mixin);
        mv.visitVarInsn(ILOAD, 1);
        mv.visitInsn(ICONST_2);
        mv.visitInsn(IMUL);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();

        // modify$ estático con long: devuelve 99
        mv = merged(cw, ACC_PUBLIC | ACC_STATIC, "modify$aaa000$big", "(JI)J", mixin);
        mv.visitLdcInsn(99L);
        mv.visitInsn(LRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();

        // modifyExpressionValue$ con String
        mv = merged(cw, ACC_PUBLIC, "modifyExpressionValue$aaa000$bang", "(Ljava/lang/String;)Ljava/lang/String;", mixin);
        mv.visitVarInsn(ALOAD, 1);
        mv.visitLdcInsn("!");
        mv.visitMethodInsn(INVOKEVIRTUAL, "java/lang/String", "concat", "(Ljava/lang/String;)Ljava/lang/String;", false);
        mv.visitInsn(ARETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();

        // wrapWithCondition$: false
        mv = merged(cw, ACC_PUBLIC, "wrapWithCondition$aaa000$veto", "(Ljava/lang/Object;)Z", mixin);
        mv.visitInsn(ICONST_0);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();

        // wrapOperation$ (int, long, String, Operation): ignora la operación y devuelve -1
        mv = merged(cw, ACC_PUBLIC, "wrapOperation$aaa000$wrap", "(IJLjava/lang/String;L" + OPERATION + ";)I", mixin);
        mv.visitInsn(ICONST_M1);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();

        // wrapOperation$ que devuelve void
        mv = merged(cw, ACC_PUBLIC, "wrapOperation$aaa000$vwrap", "(IL" + OPERATION + ";)V", mixin);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();

        // redirect$: no soportado a nivel de handler
        mv = merged(cw, ACC_PUBLIC, "redirect$aaa000$call", "(Ljava/lang/String;)Ljava/lang/String;", mixin);
        mv.visitLdcInsn("redirected");
        mv.visitInsn(ARETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();

        // método normal sin @MixinMerged
        mv = cw.visitMethod(ACC_PUBLIC, "plain", "()I", null, null);
        mv.visitCode();
        mv.visitIntInsn(BIPUSH, 7);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();

        // constructor
        mv = cw.visitMethod(ACC_PUBLIC, "<init>", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    private static final class Loader extends ClassLoader {
        Loader() {
            super(HandlerGatingTest.class.getClassLoader());
        }

        Class<?> define(String name, byte[] b) {
            return defineClass(name, b, 0, b.length);
        }
    }

    private static Object[] load(byte[] targetBytes) throws Exception {
        Loader l = new Loader();
        l.define("com.llamalad7.mixinextras.injector.wrapoperation.Operation", operationInterface());
        Class<?> c = l.define("gen.Target", targetBytes);
        return new Object[]{c, c.getDeclaredConstructor().newInstance(), l};
    }

    private static Object call(Class<?> c, Object inst, String prefixedName, Class<?>[] types, Object... args) throws Exception {
        for (Method m : c.getDeclaredMethods()) {
            if (m.getName().startsWith(prefixedName)) {
                m.setAccessible(true);
                return m.invoke(java.lang.reflect.Modifier.isStatic(m.getModifiers()) ? null : inst, args);
            }
        }
        throw new AssertionError("no existe " + prefixedName);
    }

    // ------------------------------------------------------------------ @Redirect y @Overwrite con la clase cruda

    /** Clase tal como está en el jar: tick() devuelve s.length(); value() devuelve 5. */
    private static byte[] rawClass() {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(V17, ACC_PUBLIC, "gen/R", null, "java/lang/Object", null);
        MethodVisitor mv = cw.visitMethod(ACC_PUBLIC, "tick", "(Ljava/lang/String;)I", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 1);
        mv.visitMethodInsn(INVOKEVIRTUAL, "java/lang/String", "length", "()I", false);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = cw.visitMethod(ACC_PUBLIC, "value", "()I", null, null);
        mv.visitCode();
        mv.visitInsn(ICONST_5);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = cw.visitMethod(ACC_PUBLIC, "<init>", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    /** La misma clase ya fusionada: el redirect sustituyó length() por el handler (100) y el overwrite devuelve 99. */
    private static byte[] mixedClass(String mixin) {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(V17, ACC_PUBLIC, "gen/R", null, "java/lang/Object", null);
        MethodVisitor mv = cw.visitMethod(ACC_PUBLIC, "tick", "(Ljava/lang/String;)I", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitVarInsn(ALOAD, 1);
        mv.visitMethodInsn(INVOKESPECIAL, "gen/R", "redirect$aaa000$len", "(Ljava/lang/String;)I", false);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();

        mv = merged(cw, ACC_PRIVATE, "redirect$aaa000$len", "(Ljava/lang/String;)I", mixin);
        mv.visitIntInsn(BIPUSH, 100);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();

        mv = merged(cw, ACC_PUBLIC, "value", "()I", mixin);
        mv.visitIntInsn(BIPUSH, 99);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();

        mv = cw.visitMethod(ACC_PUBLIC, "<init>", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    @Test
    void redirectYOverwriteRestauranLoOriginalConLaClaseCruda() throws Exception {
        HandlerGating.Result r = HandlerGating.apply(mixedClass(DISABLED), DISABLED::equals, n -> n.equals("gen/R") ? rawClass() : null);
        assertNotNull(r.bytes);
        assertEquals(2, r.gated);
        assertTrue(r.unsupported.isEmpty(), r.unsupported.toString());

        Loader l = new Loader();
        Class<?> c = l.define("gen.R", r.bytes);
        Object inst = c.getDeclaredConstructor().newInstance();
        Method tick = c.getMethod("tick", String.class);
        Method value = c.getMethod("value");

        SpGuard.forceVanillaForTests(false);
        assertEquals(100, tick.invoke(inst, "abcd"));    // con los mods: el handler del redirect
        assertEquals(99, value.invoke(inst));            // con los mods: el @Overwrite

        SpGuard.forceVanillaForTests(true);
        assertEquals(4, tick.invoke(inst, "abcd"));      // sin mods: vuelve la llamada original s.length()
        assertEquals(5, value.invoke(inst));             // sin mods: vuelve el cuerpo original
    }

    @Test
    void sinClaseCrudaElRedirectSeInformaYElSinPrefijoCuentaComoAnadido() {
        HandlerGating.Result r = HandlerGating.apply(mixedClass(DISABLED), DISABLED::equals, n -> null);
        assertNull(r.bytes);
        assertEquals(1, r.unsupported.size());
        assertTrue(r.unsupported.get(0).startsWith("redirect$"));
        assertEquals(1, r.added);
    }

    /** Clase cruda con un campo v y un método read() que lo lee. */
    private static byte[] rawFieldClass() {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(V17, ACC_PUBLIC, "gen/F", null, "java/lang/Object", null);
        cw.visitField(ACC_PUBLIC, "v", "I", null, null).visitEnd();
        MethodVisitor mv = cw.visitMethod(ACC_PUBLIC, "read", "()I", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitFieldInsn(GETFIELD, "gen/F", "v", "I");
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = cw.visitMethod(ACC_PUBLIC, "<init>", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    /** La misma clase fusionada: el @Redirect de un GETFIELD sustituyó la lectura por el handler (que devuelve 77). */
    private static byte[] mixedFieldClass(String mixin) {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(V17, ACC_PUBLIC, "gen/F", null, "java/lang/Object", null);
        cw.visitField(ACC_PUBLIC, "v", "I", null, null).visitEnd();
        MethodVisitor mv = cw.visitMethod(ACC_PUBLIC, "read", "()I", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "gen/F", "redirect$aaa000$fld", "(Lgen/F;)I", false);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = merged(cw, ACC_PRIVATE, "redirect$aaa000$fld", "(Lgen/F;)I", mixin);
        mv.visitIntInsn(BIPUSH, 77);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = cw.visitMethod(ACC_PUBLIC, "<init>", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    @Test
    void redirectDeCampoRestauraLaLecturaOriginal() throws Exception {
        HandlerGating.Result r = HandlerGating.apply(mixedFieldClass(DISABLED), DISABLED::equals,
                n -> n.equals("gen/F") ? rawFieldClass() : null);
        assertNotNull(r.bytes);
        assertEquals(1, r.gated);
        assertTrue(r.unsupported.isEmpty(), r.unsupported.toString());

        Class<?> c = new Loader().define("gen.F", r.bytes);
        Object inst = c.getDeclaredConstructor().newInstance();
        c.getField("v").setInt(inst, 3);
        Method read = c.getMethod("read");
        SpGuard.forceVanillaForTests(false);
        assertEquals(77, read.invoke(inst));    // con los mods: el handler
        SpGuard.forceVanillaForTests(true);
        assertEquals(3, read.invoke(inst));     // sin mods: la lectura del campo
    }

    // ---- override de un método heredado: la superclase declara speed()=1, el mixin lo sobrescribe (9)

    private static byte[] baseClass() {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(V17, ACC_PUBLIC, "gen/Base", null, "java/lang/Object", null);
        MethodVisitor mv = cw.visitMethod(ACC_PUBLIC, "speed", "()I", null, null);
        mv.visitCode();
        mv.visitInsn(ICONST_1);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = cw.visitMethod(ACC_PUBLIC, "<init>", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    private static byte[] childClass(String mixin) {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(V17, ACC_PUBLIC, "gen/Child", null, "gen/Base", null);
        MethodVisitor mv = merged(cw, ACC_PUBLIC, "speed", "()I", mixin);
        mv.visitIntInsn(BIPUSH, 9);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        // método que el mixin solo añade: ningún ancestro lo declara
        mv = merged(cw, ACC_PUBLIC, "extra", "()I", mixin);
        mv.visitIntInsn(BIPUSH, 5);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = cw.visitMethod(ACC_PUBLIC, "<init>", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "gen/Base", "<init>", "()V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    @Test
    void overrideDeUnMetodoHeredadoLlamaAlSuperSinMods() throws Exception {
        HandlerGating.Result r = HandlerGating.apply(childClass(DISABLED), DISABLED::equals, n -> {
            if (n.equals("gen/Base")) return baseClass();
            return null;   // la clase cruda de Child no existe en el jar: el método speed() es un override, no un overwrite
        });
        assertNotNull(r.bytes);
        assertEquals(1, r.gated);       // speed()
        assertEquals(1, r.added);       // extra(): no existía en ningún ancestro

        Loader l = new Loader();
        l.define("gen.Base", baseClass());
        Class<?> c = l.define("gen.Child", r.bytes);
        Object inst = c.getDeclaredConstructor().newInstance();
        SpGuard.forceVanillaForTests(false);
        assertEquals(9, c.getMethod("speed").invoke(inst));
        assertEquals(5, c.getMethod("extra").invoke(inst));
        SpGuard.forceVanillaForTests(true);
        assertEquals(1, c.getMethod("speed").invoke(inst));   // vuelve la implementación de la superclase
        assertEquals(5, c.getMethod("extra").invoke(inst));   // lo añadido sigue igual (nada que restaurar)
    }


    // ---- @Redirect con parametros extra (los del metodo que contiene la llamada) y super.m() redirigido

    private static byte[] mixedClassExtraParams(String mixin) {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(V17, ACC_PUBLIC, "gen/R", null, "java/lang/Object", null);
        MethodVisitor mv = cw.visitMethod(ACC_PUBLIC, "tick", "(Ljava/lang/String;)I", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitVarInsn(ALOAD, 1);      // receptor original
        mv.visitVarInsn(ALOAD, 1);      // parametro extra: el del metodo que contiene la llamada
        mv.visitMethodInsn(INVOKESPECIAL, "gen/R", "redirect$aaa000$len", "(Ljava/lang/String;Ljava/lang/String;)I", false);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = merged(cw, ACC_PRIVATE, "redirect$aaa000$len", "(Ljava/lang/String;Ljava/lang/String;)I", mixin);
        mv.visitIntInsn(BIPUSH, 100);
        mv.visitInsn(IRETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = cw.visitMethod(ACC_PUBLIC, "<init>", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    @Test
    void redirectConParametrosExtraRestauraLaLlamadaOriginal() throws Exception {
        HandlerGating.Result r = HandlerGating.apply(mixedClassExtraParams(DISABLED), DISABLED::equals,
                n -> n.equals("gen/R") ? rawClass() : null);
        assertNotNull(r.bytes);
        assertTrue(r.unsupported.isEmpty(), r.unsupported.toString());
        Class<?> c = new Loader().define("gen.R", r.bytes);
        Object inst = c.getDeclaredConstructor().newInstance();
        Method tick = c.getMethod("tick", String.class);
        SpGuard.forceVanillaForTests(false);
        assertEquals(100, tick.invoke(inst, "abcd"));
        SpGuard.forceVanillaForTests(true);
        assertEquals(4, tick.invoke(inst, "abcd"));
    }

    private static byte[] base2Class() {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(V17, ACC_PUBLIC, "gen/Base2", null, "java/lang/Object", null);
        cw.visitField(ACC_PUBLIC, "v", "I", null, null).visitEnd();
        MethodVisitor mv = cw.visitMethod(ACC_PUBLIC, "finish", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitInsn(ICONST_1);
        mv.visitFieldInsn(PUTFIELD, "gen/Base2", "v", "I");
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = cw.visitMethod(ACC_PUBLIC, "<init>", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "java/lang/Object", "<init>", "()V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    private static byte[] subRaw() {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(V17, ACC_PUBLIC, "gen/Sub", null, "gen/Base2", null);
        MethodVisitor mv = cw.visitMethod(ACC_PUBLIC, "finish", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "gen/Base2", "finish", "()V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = cw.visitMethod(ACC_PUBLIC, "<init>", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "gen/Base2", "<init>", "()V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    /** finish() de la subclase: el @Redirect sustituyo super.finish() por el handler (que deja v = 9). */
    private static byte[] subMixed(String mixin) {
        ClassWriter cw = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        cw.visit(V17, ACC_PUBLIC, "gen/Sub", null, "gen/Base2", null);
        MethodVisitor mv = cw.visitMethod(ACC_PUBLIC, "finish", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "gen/Sub", "redirect$aaa000$fin", "(Lgen/Base2;)V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = merged(cw, ACC_PRIVATE, "redirect$aaa000$fin", "(Lgen/Base2;)V", mixin);
        mv.visitVarInsn(ALOAD, 1);
        mv.visitIntInsn(BIPUSH, 9);
        mv.visitFieldInsn(PUTFIELD, "gen/Base2", "v", "I");
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        mv = cw.visitMethod(ACC_PUBLIC, "<init>", "()V", null, null);
        mv.visitCode();
        mv.visitVarInsn(ALOAD, 0);
        mv.visitMethodInsn(INVOKESPECIAL, "gen/Base2", "<init>", "()V", false);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
        cw.visitEnd();
        return cw.toByteArray();
    }

    @Test
    void redirectDeSuperLlamaAlMetodoDeLaSuperclaseSinMods() throws Exception {
        HandlerGating.Result r = HandlerGating.apply(subMixed(DISABLED), DISABLED::equals,
                n -> n.equals("gen/Sub") ? subRaw() : null);
        assertNotNull(r.bytes);
        assertTrue(r.unsupported.isEmpty(), r.unsupported.toString());
        Loader l = new Loader();
        Class<?> base = l.define("gen.Base2", base2Class());
        Class<?> sub = l.define("gen.Sub", r.bytes);
        Object inst = sub.getDeclaredConstructor().newInstance();
        SpGuard.forceVanillaForTests(false);
        sub.getMethod("finish").invoke(inst);
        assertEquals(9, base.getField("v").getInt(inst));
        SpGuard.forceVanillaForTests(true);
        sub.getMethod("finish").invoke(inst);
        assertEquals(1, base.getField("v").getInt(inst));
    }

    // ------------------------------------------------------------------ pruebas

    @Test
    void marcadorDetectaClasesFusionadas() {
        assertTrue(HandlerGating.hasMarker(target(DISABLED)));
        ClassWriter cw = new ClassWriter(0);
        cw.visit(V17, ACC_PUBLIC, "gen/Plain", null, "java/lang/Object", null);
        cw.visitEnd();
        assertTrue(!HandlerGating.hasMarker(cw.toByteArray()));
    }

    @Test
    void handlersDeModsApagadosSeNeutralizanSoloEnModoVanilla() throws Exception {
        HandlerGating.Result r = HandlerGating.apply(target(DISABLED), DISABLED::equals);
        assertNotNull(r.bytes);
        assertEquals(7, r.gated);   // handler, localvar, modify, modifyExpressionValue, wrapWithCondition, 2 wrapOperation
    }

    @Test
    void comportamientoConLosMods() throws Exception {
        HandlerGating.Result r = HandlerGating.apply(target(DISABLED), DISABLED::equals);
        Object[] o = load(r.bytes);
        Class<?> c = (Class<?>) o[0];
        Object inst = o[1];
        java.lang.reflect.Field hits = c.getField("hits");

        // mods activos → comportamiento original de cada handler
        SpGuard.forceVanillaForTests(false);
        hits.setInt(null, 0);
        call(c, inst, "handler$", null, new Object[]{null});
        assertEquals(1, hits.getInt(null));
        assertEquals(10, call(c, inst, "localvar$", null, 5));
        assertEquals(99L, call(c, inst, "modify$", null, 3L, 4));
        assertEquals("hola!", call(c, inst, "modifyExpressionValue$", null, "hola"));
        assertEquals(false, call(c, inst, "wrapWithCondition$", null, new Object[]{null}));
        assertEquals(-1, call(c, inst, "wrapOperation$aaa000$wrap", null, 1, 2L, "x", null));

        // mods apagados → neutros
        SpGuard.forceVanillaForTests(true);
        hits.setInt(null, 0);
        call(c, inst, "handler$", null, new Object[]{null});
        assertEquals(0, hits.getInt(null));                                  // no actuó
        assertEquals(5, call(c, inst, "localvar$", null, 5));                // devuelve el valor sin tocar
        assertEquals(3L, call(c, inst, "modify$", null, 3L, 4));             // estático + long de dos slots
        assertEquals("hola", call(c, inst, "modifyExpressionValue$", null, "hola"));
        assertEquals(true, call(c, inst, "wrapWithCondition$", null, new Object[]{null}));

        // wrapOperation: llama a la operación original con los argumentos (con boxing) y devuelve su resultado
        Class<?> opIface = Class.forName("com.llamalad7.mixinextras.injector.wrapoperation.Operation", true, (ClassLoader) o[2]);
        Object op = java.lang.reflect.Proxy.newProxyInstance((ClassLoader) o[2], new Class<?>[]{opIface}, (proxy, m, a) -> {
            Object[] args = (Object[]) a[0];
            assertEquals(3, args.length);
            assertEquals(Integer.valueOf(1), args[0]);
            assertEquals(Long.valueOf(2L), args[1]);
            assertEquals("x", args[2]);
            return Integer.valueOf(42);
        });
        assertEquals(42, call(c, inst, "wrapOperation$aaa000$wrap", null, 1, 2L, "x", op));

        // wrapOperation void
        Object opVoid = java.lang.reflect.Proxy.newProxyInstance((ClassLoader) o[2], new Class<?>[]{opIface}, (proxy, m, a) -> {
            assertEquals(1, ((Object[]) a[0]).length);
            return null;
        });
        call(c, inst, "wrapOperation$aaa000$vwrap", null, 7, opVoid);

        // el redirect NO se toca (no soportado): sigue devolviendo lo suyo
        assertEquals("redirected", call(c, inst, "redirect$", null, "orig"));
        // y un método normal tampoco
        assertEquals(7, call(c, inst, "plain", null));
    }

    @Test
    void handlersDeModsConservadosNoSeTocan() throws Exception {
        HandlerGating.Result r = HandlerGating.apply(target(KEPT), DISABLED::equals);
        assertNull(r.bytes);
        assertEquals(0, r.gated);
        assertEquals(8, r.kept);
    }

    @Test
    void unRedirectSinSitioDeLlamadaNoTieneNadaQueNeutralizar() {
        // Mixin no encontro su objetivo y dejo el handler fusionado sin usar: no es un fallo ni hay que apagarlo.
        HandlerGating.Result r = HandlerGating.apply(target(DISABLED), DISABLED::equals);
        assertTrue(r.unsupported.isEmpty(), r.unsupported.toString());
        assertEquals(1, r.added);
    }
}
