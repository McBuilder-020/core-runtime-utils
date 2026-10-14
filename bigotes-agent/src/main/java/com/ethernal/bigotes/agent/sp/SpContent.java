package com.ethernal.bigotes.agent.sp;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Collection;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Map;
import java.util.Set;
import java.util.WeakHashMap;

/**
 * Nivel 1 del apagado en singleplayer: el CONTENIDO de los mods deja de verse y de usarse mientras se juega un mundo
 * local con los mods apagados (ver {@link SpGuard#vanilla()}), y vuelve en cuanto se sale.
 *
 * <ul>
 *   <li>Items y bloques: el parche de {@code FeatureElement.isEnabled} devuelve false para todo lo que no sea del
 *   namespace {@code minecraft}. El propio juego ya consulta ese interruptor en el creativo (las pestañas de mods se
 *   ocultan solas al quedar vacías), el buscador, {@code /give}, {@code /setblock}, el pick-block, colocar y usar.</li>
 *   <li>Comandos: el parche de {@code CommandNode.canUse} (Brigadier) niega los nodos cuyo comando es código de un mod:
 *   salen del autocompletado y dan «comando desconocido».</li>
 * </ul>
 *
 * No desregistra nada (los registros se congelan al arrancar): solo cambia lo que el juego deja ver y hacer, así que es
 * reversible al instante y no destruye datos de mundos. Vive en el classloader de arranque: todo es por reflexión.
 */
public final class SpContent {
    /**
     * SOLO PRUEBAS: {@code -Dethernal.sp.testhide=minecraft:glass,minecraft:diamond,minecraft:cow} trata esos ids de Minecraft
     * como contenido de un mod. Así el banco de pruebas puede ejercitar el ocultar y el quitar contenido en cualquier versión
     * con contenido vanilla, sin tener un mod compilado para cada una.
     */
    private static final Set<String> TEST_HIDE = new java.util.HashSet<>(java.util.Arrays.asList(
            System.getProperty("ethernal.sp.testhide", "").split(",")));

    private static volatile McTable table;
    /** Items y bloques que no son de Minecraft. Se calcula una vez: los registros no cambian tras el arranque. */
    private static volatile Set<Object> hiddenElements;
    /** Tipos de entidad que no son de Minecraft. Solo se ocultan si se quita contenido del mundo (ver {@link SpWorld}). */
    private static volatile Set<Object> hiddenEntityTypes;
    private static volatile boolean buildFailed;
    private static final Map<Object, Boolean> commandCache = Collections.synchronizedMap(new WeakHashMap<>());
    private static volatile ClassLoader gameLoader;

    private SpContent() {}

    static void configure(McTable t) {
        table = t;
    }

    static boolean enabled() {
        McTable t = table;
        return t != null && t.hasContent();
    }

    static ClassLoader gameLoader() {
        return gameLoader;
    }

    static void rememberLoader(ClassLoader cl) {
        if (cl != null) gameLoader = cl;
    }

    // ------------------------------------------------------------------ items y bloques

    /** ¿Es este item/bloque de un mod? Solo se consulta en modo singleplayer apagado. */
    static boolean isHiddenElement(Object element) {
        Set<Object> set = hiddenElements;
        if (set == null) {
            if (buildFailed) return false;
            set = build(element.getClass().getClassLoader());
            if (set == null) return false;
        }
        return set.contains(element);
    }

    /** ¿Es este tipo de entidad de un mod? Solo se consulta con el contenido del mundo quitándose. */
    static boolean isHiddenEntityType(Object element) {
        if (hiddenElements == null && !buildFailed) build(element.getClass().getClassLoader());
        Set<Object> set = hiddenEntityTypes;
        return set != null && set.contains(element);
    }

    private static synchronized Set<Object> build(ClassLoader cl) {
        if (hiddenElements != null) return hiddenElements;
        McTable t = table;
        try {
            Class<?> registries = Class.forName(t.registries, true, cl);
            Set<Object> set = Collections.newSetFromMap(new IdentityHashMap<>());
            int items = addModEntries(registries.getField(t.itemRegistry).get(null), t, set);
            int blocks = addModEntries(registries.getField(t.blockRegistry).get(null), t, set);
            hiddenElements = set;
            if (t.entityRegistry != null) {
                Set<Object> types = Collections.newSetFromMap(new IdentityHashMap<>());
                int entities = addModEntries(registries.getField(t.entityRegistry).get(null), t, types);
                hiddenEntityTypes = types;
                SpLog.log("contenido de mods oculto en singleplayer: " + items + " items, " + blocks + " bloques y " + entities
                        + " tipos de entidad (estos solo al quitar contenido del mundo)");
            } else {
                SpLog.log("contenido de mods oculto en singleplayer: " + items + " items y " + blocks + " bloques");
            }
            return set;
        } catch (Throwable e) {
            buildFailed = true;
            SpLog.log("no se pudo calcular el contenido de mods (items/bloques NO se ocultan): " + e);
            return null;
        }
    }

    private static int addModEntries(Object registry, McTable t, Set<Object> out) throws ReflectiveOperationException {
        Method getKey = registry.getClass().getMethod(t.registryGetKey, Object.class);
        Method namespace = null;
        int n = 0;
        for (Object entry : (Iterable<?>) registry) {
            Object id = getKey.invoke(registry, entry);
            if (id == null) continue;
            if (namespace == null) namespace = id.getClass().getMethod(t.idNamespace);
            if (!isVanillaNamespace((String) namespace.invoke(id)) || TEST_HIDE.contains(String.valueOf(id))) {
                out.add(entry);
                n++;
            }
        }
        return n;
    }

    /** Solo Minecraft (y las etiquetas comunes / Fabric API, que no añaden contenido jugable) se queda visible. */
    static boolean isVanillaNamespace(String ns) {
        return ns == null || ns.equals("minecraft") || ns.equals("c") || ns.equals("fabric")
                || ns.startsWith("fabric-") || ns.startsWith("fabric_");
    }

    // ------------------------------------------------------------------ ids en comandos (entidades, efectos, sonidos...)

    private static volatile Method namespaceOfId;

    private static String namespaceOf(Object id) throws ReflectiveOperationException {
        Method m = namespaceOfId;
        if (m == null || m.getDeclaringClass() != id.getClass()) {
            m = id.getClass().getMethod(table.idNamespace);
            namespaceOfId = m;
        }
        return (String) m.invoke(id);
    }

    /** Copia de las sugerencias sin las de mods (con la de Minecraft intacta si no se puede leer el id). */
    static Iterable<?> withoutModIds(Iterable<?> resources, java.util.function.Function<Object, Object> idOf)
            throws ReflectiveOperationException {
        java.util.List<Object> kept = new java.util.ArrayList<>();
        for (Object r : resources) {
            Object id = idOf.apply(r);
            if (id == null || isVanillaNamespace(namespaceOf(id))) kept.add(r);
        }
        return kept;
    }

    /**
     * Un id de mod escrito en un comando ({@code /summon battleroyale:bike}) se rechaza como argumento incorrecto. Así
     * quedan fuera, en los comandos, las entidades, efectos, sonidos, partículas, estructuras... de mods, sin tocar el
     * mundo (deshabilitar los tipos de entidad borraría al guardar las entidades de mods que ya hubiera en él).
     */
    static void rejectModId(Object id) {
        String ns;
        try {
            ns = namespaceOf(id);
        } catch (Throwable t) {
            return;
        }
        if (isVanillaNamespace(ns)) return;
        Throwable error;
        try {
            Class<?> cse = Class.forName("com.mojang.brigadier.exceptions.CommandSyntaxException", true, id.getClass().getClassLoader());
            Object builtIn = cse.getField("BUILT_IN_EXCEPTIONS").get(null);
            Object type = builtIn.getClass().getMethod("dispatcherUnknownArgument").invoke(builtIn);
            error = (Throwable) type.getClass().getMethod("create").invoke(type);
        } catch (Throwable t) {
            return;   // sin la excepción de Brigadier no se puede rechazar limpiamente: el comando sigue su curso
        }
        SpContent.<RuntimeException>sneakyThrow(error);
    }

    @SuppressWarnings("unchecked")
    private static <E extends Throwable> void sneakyThrow(Throwable t) throws E {
        throw (E) t;
    }

    private static volatile Method stackIsEmpty;

    static boolean isEmptyStack(Object stack) throws ReflectiveOperationException {
        Method m = stackIsEmpty;
        if (m == null || !m.getDeclaringClass().isInstance(stack)) {
            m = stack.getClass().getMethod(table.stackIsEmptyName);
            stackIsEmpty = m;
        }
        return (Boolean) m.invoke(stack);
    }

    // ------------------------------------------------------------------ comandos

    private static final String ROOT_NODE = "com.mojang.brigadier.tree.RootCommandNode";

    /** ¿Es este nodo de Brigadier un comando de un mod? Solo se consulta en modo singleplayer apagado. */
    static boolean isHiddenCommand(Object node) {
        Boolean cached = commandCache.get(node);
        if (cached != null) return cached;
        boolean hidden;
        try {
            hidden = !node.getClass().getName().equals(ROOT_NODE) && modOwned(node, 0, Collections.newSetFromMap(new IdentityHashMap<>()));
        } catch (Throwable t) {
            hidden = false;
        }
        commandCache.put(node, hidden);
        return hidden;
    }

    /**
     * Dueño de un nodo: la clase de su comando (un lambda vive en la clase que lo escribió: {@code net.minecraft...$$Lambda}
     * para los de Minecraft). Si el nodo no ejecuta nada, decide el primer descendiente o la redirección que sí lo haga.
     */
    private static boolean modOwned(Object node, int depth, Set<Object> seen) throws ReflectiveOperationException {
        if (node == null || depth > 8 || !seen.add(node)) return false;
        Class<?> c = node.getClass();
        Object command = method(c, "getCommand").invoke(node);
        if (command != null) return !isVanillaClass(command.getClass().getName());
        Object redirect = method(c, "getRedirect").invoke(node);
        if (redirect != null) return modOwned(redirect, depth + 1, seen);
        for (Object child : (Collection<?>) method(c, "getChildren").invoke(node)) {
            Object command2 = method(child.getClass(), "getCommand").invoke(child);
            if (command2 != null) return !isVanillaClass(command2.getClass().getName());
        }
        for (Object child : (Collection<?>) method(c, "getChildren").invoke(node)) {
            return modOwned(child, depth + 1, seen);
        }
        return false;
    }

    private static final Map<String, Method> methods = new java.util.concurrent.ConcurrentHashMap<>();

    private static Method method(Class<?> c, String name) throws NoSuchMethodException {
        String key = c.getName() + '#' + name;
        Method m = methods.get(key);
        if (m == null) {
            m = c.getMethod(name);
            methods.put(key, m);
        }
        return m;
    }

    static boolean isVanillaClass(String className) {
        return className.startsWith("net.minecraft.") || className.startsWith("com.mojang.")
                || className.startsWith("net.fabricmc.");
    }

    // ------------------------------------------------------------------ cambio de modo

    /**
     * Al entrar o salir del modo: el creativo guarda sus pestañas ya construidas y solo las rehace si cambian las
     * features o los permisos. Se borra esa caché para que se rehagan sin (o de nuevo con) el contenido de mods.
     */
    static void onModeChange(boolean vanilla) {
        commandCache.clear();
        SpLog.log(vanilla ? "contenido de mods OCULTO (mundo local sin mods)" : "contenido de mods visible de nuevo");
        McTable t = table;
        Object client = clientRef;
        if (vanilla && client != null) SpWorld.startEffectWatcher(client);   // quita los efectos de mods ya puestos
        if (t == null || t.creativeTabs == null || client == null) return;
        // El cambio puede llegar desde el hilo de la política con el creativo ABIERTO y una pestaña de mod seleccionada:
        // tocar sus pestañas mientras se dibuja revienta (el paginador de Fabric API recibe null). Se hace en el hilo del
        // cliente: primero se cierra el creativo y se vuelve a la pestaña por defecto, y luego se borra la caché.
        try {
            client.getClass().getMethod("execute", Runnable.class).invoke(client, (Runnable) () -> resetCreative(client, t));
        } catch (Throwable e) {
            SpLog.log("no se pudo programar el reinicio del creativo: " + e);
        }
    }

    private static void resetCreative(Object client, McTable t) {
        try {
            ClassLoader cl = client.getClass().getClassLoader();
            Object holder = t.currentScreenHolder == null ? client : client.getClass().getField(t.currentScreenHolder).get(client);
            Object screen = holder.getClass().getField(t.currentScreen).get(holder);
            if (screen != null && screen.getClass().getName().equals(t.creativeScreen)) {
                Class<?> screenBase = Class.forName(t.screenType.replace('/', '.'), false, cl);
                client.getClass().getMethod(t.showScreenName, screenBase).invoke(client, (Object) null);
                SpLog.log("creativo abierto al cambiar de modo: se cierra para rehacer sus pestañas");
            }
            Class<?> tabs = Class.forName(t.creativeTabs, true, cl);
            Field selected = Class.forName(t.creativeScreen, true, cl).getDeclaredField(t.creativeSelected);
            selected.setAccessible(true);
            selected.set(null, tabs.getMethod(t.creativeDefaultTab).invoke(null));
            Field cache = tabs.getDeclaredField(t.creativeCache);
            cache.setAccessible(true);
            cache.set(null, null);
        } catch (Throwable e) {
            SpLog.log("no se pudo reiniciar el creativo: " + e);
        }
    }

    private static volatile Object clientRef;

    static Object clientRef() {
        return clientRef;
    }

    static void rememberClient(Object client) {
        client = normalizeClient(client);
        if (client != null) {
            clientRef = client;
            gameLoader = client.getClass().getClassLoader();
        }
    }

    /**
     * El objeto que recibe un gancho puede no ser el cliente: en 26.2+ {@code setScreen} vive en {@code Gui}. Si no lo es,
     * se llega al cliente por {@code Minecraft.getInstance()}. Ante cualquier duda se devuelve el objeto tal cual.
     */
    static Object normalizeClient(Object o) {
        McTable t = table;
        if (o == null || t == null || t.client == null || t.clientGetInstance == null) return o;
        try {
            if (o.getClass().getName().equals(t.client.replace('/', '.'))) return o;
            Object mc = Class.forName(t.client.replace('/', '.'), true, o.getClass().getClassLoader())
                    .getMethod(t.clientGetInstance).invoke(null);
            return mc != null ? mc : o;
        } catch (Throwable e) {
            return o;
        }
    }

    // ------------------------------------------------------------------ solo pruebas

    static void resetForTests() {
        table = null;
        hiddenElements = null;
        hiddenEntityTypes = null;
        buildFailed = false;
        commandCache.clear();
        gameLoader = null;
        clientRef = null;
    }
}
