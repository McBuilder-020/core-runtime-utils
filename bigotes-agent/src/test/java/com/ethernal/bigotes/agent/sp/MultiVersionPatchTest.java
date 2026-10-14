package com.ethernal.bigotes.agent.sp;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.io.File;
import java.io.InputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.tree.ClassNode;
import org.objectweb.asm.tree.FieldInsnNode;
import org.objectweb.asm.tree.LdcInsnNode;
import org.objectweb.asm.tree.MethodInsnNode;
import org.objectweb.asm.tree.MethodNode;

/**
 * Aplica TODOS los parches a las clases REALES de cada versión de Minecraft cuando están a mano (variable de entorno
 * ETH_MC_JARS = carpeta con una subcarpeta por versión que contiene {@code client-int.jar}, el cliente ya remapeado a los
 * nombres de ejecución de Fabric, o {@code client.jar} para 26.x, que no está ofuscado). Sin ella la prueba se omite, para
 * no depender de descargas en el CI. Los jars y el generador de tablas salen de {@code tools/mcversions}.
 *
 * Comprueba que cada punto de enganche de la tabla existe con el nombre y el descriptor exactos y que el parche se aplica.
 */
class MultiVersionPatchTest {
    private static ZipFile jar(String version) throws Exception {
        String base = System.getenv("ETH_MC_JARS");
        assumeTrue(base != null, "ETH_MC_JARS no definida");
        File f = new File(base, version + File.separator + "client-int.jar");
        if (!f.isFile()) f = new File(base, version + File.separator + "client.jar");
        assumeTrue(f.isFile(), "falta el jar de " + version);
        return new ZipFile(f);
    }

    private static byte[] bytes(ZipFile z, String internal) throws Exception {
        ZipEntry e = z.getEntry(internal + ".class");
        assertNotNull(e, "la clase " + internal + " no está en el jar");
        try (InputStream in = z.getInputStream(e)) {
            return in.readAllBytes();
        }
    }

    private static boolean calls(byte[] patched, String guardMethod) {
        ClassNode cn = new ClassNode();
        new ClassReader(patched).accept(cn, 0);
        for (MethodNode m : cn.methods) {
            for (var n = m.instructions.getFirst(); n != null; n = n.getNext()) {
                if (n instanceof MethodInsnNode && ((MethodInsnNode) n).owner.equals(ClientPatch.GUARD)
                        && ((MethodInsnNode) n).name.equals(guardMethod)) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * Busca un método por nombre en una clase de la versión: la clase se localiza por su nombre de Mojang (26.x, sin
     * ofuscar) o, en las demás, por ser la que declara el método de la tabla (los nombres intermediary no llevan el nombre
     * de Mojang). Devuelve null si ninguna clase del jar lo declara.
     */
    private static MethodNode findMethod(ZipFile z, String mojangClass, McTable t, String name) throws Exception {
        ZipEntry direct = z.getEntry(mojangClass + ".class");
        if (direct != null) {
            ClassNode cn = new ClassNode();
            try (InputStream in = z.getInputStream(direct)) {
                new ClassReader(in).accept(cn, ClassReader.SKIP_CODE);
            }
            return cn.methods.stream().filter(m -> m.name.equals(name)).findFirst().orElse(null);
        }
        // ofuscado: LivingEntity es la clase que declara getActiveEffects (nombre de la tabla); se busca en net/minecraft/class_*
        var entries = z.entries();
        while (entries.hasMoreElements()) {
            ZipEntry e = entries.nextElement();
            if (!e.getName().startsWith("net/minecraft/class_") || !e.getName().endsWith(".class") || e.getName().contains("$")) continue;
            ClassNode cn = new ClassNode();
            try (InputStream in = z.getInputStream(e)) {
                new ClassReader(in).accept(cn, ClassReader.SKIP_CODE);
            }
            if (cn.superName != null && cn.superName.startsWith("net/minecraft/class_")) {
                for (MethodNode m : cn.methods) {
                    if (m.name.equals(name) && (m.access & Opcodes.ACC_PUBLIC) != 0 && !m.desc.startsWith("()V")) return m;
                }
            }
        }
        return null;
    }

    static final String[] OBFUSCATED = {"1.20.1", "1.20.2", "1.20.3", "1.20.4", "1.20.5", "1.20.6", "1.21", "1.21.1",
            "1.21.2", "1.21.3", "1.21.4", "1.21.5", "1.21.6", "1.21.7", "1.21.8", "1.21.9", "1.21.10", "1.21.11"};

    @ParameterizedTest
    @ValueSource(strings = {"1.20.1", "1.20.2", "1.20.3", "1.20.4", "1.20.5", "1.20.6", "1.21", "1.21.1", "1.21.2",
            "1.21.3", "1.21.4", "1.21.5", "1.21.6", "1.21.7", "1.21.8", "1.21.9", "1.21.10", "1.21.11",
            "26.1", "26.1.1", "26.1.2", "26.2", "26.3"})
    void todosLosPuntosDeEngancheDeLaVersion(String version) throws Exception {
        try (ZipFile z = jar(version)) {
            McTable t = McTable.fromMap(McTables.get(version));
            assertNotNull(t, "sin tabla para " + version);
            assertTrue(t.hasClient() && t.hasContent() && t.hasWorld() && t.hasDeep() && t.hasHot(), t.capabilities());

            // las pantallas viven en la clase cliente (hasta 26.1) o en Gui (26.2+)
            boolean screensInClient = t.screenClass.equals(t.client);
            byte[] client = ClientPatch.apply(bytes(z, t.client), t, true, screensInClient);
            assertNotNull(client, "cliente: arranque y cierre");
            assertTrue(calls(client, "beforeStart") && calls(client, "started") && calls(client, "afterStop"));
            if (screensInClient) {
                assertTrue(calls(client, "filterScreen"));
            } else {
                byte[] gui = ClientPatch.apply(bytes(z, t.screenClass), t, false, true);
                assertNotNull(gui, "Gui.setScreen");
                assertTrue(calls(gui, "filterScreen"));
            }

            assertNotNull(ContentPatch.patchIsEnabled(bytes(z, t.featureElement), t), "FeatureElement.isEnabled");
            assertNotNull(ContentPatch.patchSuggestions(bytes(z, t.suggestionClass), t), "sugerencias de ids");
            assertNotNull(ContentPatch.patchIdReaders(bytes(z, t.idClass), t), "ids escritos en comandos");

            byte[] stacks = ContentPatch.patchStackCtors(bytes(z, t.stackClass), t);
            assertNotNull(stacks, "constructores de ItemStack");
            assertTrue(calls(stacks, "afterStack"));
            byte[] access = ContentPatch.patchDropBlockEntity(bytes(z, t.chunkAccess), t);
            assertNotNull(access, "ChunkAccess.setBlockEntityNbt");
            assertTrue(calls(access, "dropBlockEntity"));
            byte[] chunk = ContentPatch.patchPostLoad(bytes(z, t.levelChunk), t);
            assertNotNull(chunk, "LevelChunk.runPostLoad");
            assertTrue(calls(chunk, "beforePostLoad"));

            // altas vacías a las pestañas del creativo (items de mods vaciados): se omiten en vez de lanzar el validador
            assertTrue(t.hasCreativeAdd(), "tabla: ItemDisplayBuilder.add");
            byte[] tab = ContentPatch.patchCreativeAdd(bytes(z, t.creativeAdd), t);
            assertNotNull(tab, "ItemDisplayBuilder.add");
            assertTrue(calls(tab, "skipStack"));

            // efectos de mods activos: los métodos que usa SpWorld.clearModEffects existen en las clases reales
            assertTrue(t.hasEffects(), "tabla: efectos");
            assertNotNull(findMethod(z, "net/minecraft/world/entity/LivingEntity", t, t.effGetActive), "LivingEntity.getActiveEffects");
            assertNotNull(findMethod(z, "net/minecraft/world/entity/LivingEntity", t, t.effRemove), "LivingEntity.removeEffect");

            byte[] loader = ContentPatch.patchSessionCreate(bytes(z, t.sessionCreateClass), t);
            assertNotNull(loader, "sesión del mundo");
            assertTrue(calls(loader, "onSession"));
            byte[] packs = ContentPatch.patchPackManager(bytes(z, t.packManagerClass), t);
            assertNotNull(packs, "MultiPackResourceManager");
            assertTrue(calls(packs, "filterDataPacks"));
            byte[] config = ContentPatch.patchPackConfig(bytes(z, t.serverClass), t);
            assertNotNull(config, "configurePackRepository");
            assertTrue(calls(config, "keepMissingPacks"));
        }
    }

    /** El campo que la tabla llama ROOT de LevelResource es de verdad el que se construye con el texto ".". */
    @ParameterizedTest
    @ValueSource(strings = {"1.20.1", "1.20.5", "1.21.1", "1.21.11", "26.1", "26.3"})
    void rutaRaizDelMundo(String version) throws Exception {
        try (ZipFile z = jar(version)) {
            McTable t = McTable.fromMap(McTables.get(version));
            ClassNode cn = new ClassNode();
            new ClassReader(bytes(z, t.savePathClass.replace('.', '/'))).accept(cn, 0);
            MethodNode clinit = cn.methods.stream().filter(m -> m.name.equals("<clinit>")).findFirst().orElseThrow();
            boolean seenDot = false;
            String field = null;
            for (var n = clinit.instructions.getFirst(); n != null; n = n.getNext()) {
                if (n instanceof LdcInsnNode && ".".equals(((LdcInsnNode) n).cst)) seenDot = true;
                else if (seenDot && n instanceof FieldInsnNode && n.getOpcode() == Opcodes.PUTSTATIC) {
                    field = ((FieldInsnNode) n).name;
                    break;
                }
            }
            assertEquals(field, t.savePathRoot, "LevelResource.ROOT en " + version);
        }
    }
}
