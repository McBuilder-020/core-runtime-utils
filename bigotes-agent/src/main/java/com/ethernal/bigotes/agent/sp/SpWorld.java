package com.ethernal.bigotes.agent.sp;

import java.lang.reflect.Method;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Predicate;

/**
 * Nivel 2 del apagado de mods en singleplayer: QUITAR del mundo lo que ya tenga de los mods, no solo ocultar lo que se
 * puede obtener (ver {@link SpContent}). Un mundo local que se abre con los mods apagados se carga como si esos mods
 * nunca hubieran existido:
 * <ul>
 *   <li>los bloques de mods de cada chunk que se lee pasan a aire (y se descartan sus block entities);</li>
 *   <li>los items de mods de cualquier NBT que se lee (inventario del jugador, cofre de ender, items sueltos...) se
 *   descartan;</li>
 *   <li>las entidades de mods no se crean (el tipo de entidad queda deshabilitado, ver {@link SpContent}).</li>
 * </ul>
 * Es destructivo al guardar: lo quitado no vuelve al mundo. Por eso solo actúa con la copia de seguridad hecha antes de
 * abrirlo ({@link SpBackup}, ver {@code SpGuard#strip()}).
 *
 * Los registros no cambian: los bloques y items de mods siguen existiendo en el juego, solo se sacan de los DATOS del
 * mundo al cargarlos. Todo por reflexión, igual que {@link SpContent} (vive en el classloader de arranque).
 */
final class SpWorld {
    private static volatile McTable table;
    private static final Map<String, Method> methods = new ConcurrentHashMap<>();
    private static final AtomicLong blocksRemoved = new AtomicLong();
    private static final AtomicLong blockEntitiesRemoved = new AtomicLong();
    private static final AtomicLong stacksRemoved = new AtomicLong();
    private static final AtomicLong chunksTouched = new AtomicLong();
    private static final AtomicLong chunksSeen = new AtomicLong();
    private static final AtomicLong stacksSeen = new AtomicLong();
    private static final AtomicLong beNbtSeen = new AtomicLong();
    private static volatile boolean failedOnce;

    private SpWorld() {}

    static void configure(McTable t, KeepList k) {
        table = t;
        keep = k;
    }

    private static volatile KeepList keep;

    /** ¿Esta versión puede armar el modo estricto (sesión del mundo y packs de datos enganchables)? */
    static boolean deepSupported() {
        McTable t = table;
        return t != null && t.hasDeep();
    }

    static boolean supported() {
        McTable t = table;
        return t != null && t.hasWorld();
    }

    // ------------------------------------------------------------------ chunks

    /**
     * Prólogo de ChunkAccess.setBlockEntityNbt: true = el NBT es de una block entity de un mod y se descarta (su bloque ya
     * será aire; si no, quedaría pendiente de cargarse sobre aire y volvería a guardarse).
     */
    static boolean dropsBlockEntity(Object nbt) {
        McTable t = table;
        beNbtSeen.incrementAndGet();
        try {
            Object id = call(nbt, t.nbtGetString, new Class<?>[]{String.class}, "id");
            if (id instanceof String && !((String) id).isEmpty() && !SpContent.isVanillaNamespace(namespaceOf((String) id))) {
                blockEntitiesRemoved.incrementAndGet();
                return true;
            }
        } catch (Throwable e) {
            warn("NBT de una block entity", e);
        }
        return false;
    }

    /**
     * Prólogo de LevelChunk.runPostLoad: el chunk acaba de cargarse del disco y aún no lo ve nadie. Los bloques de mods de
     * sus secciones pasan a aire, y como el chunk traía luces y alturas guardadas con ellos, se marca para reiluminar y se
     * recalculan sus mapas de altura.
     */
    static void stripLoadedChunk(Object chunk) {
        McTable t = table;
        chunksSeen.incrementAndGet();
        try {
            Object[] sections = (Object[]) call(chunk, t.chunkSections, NO_ARGS);
            if (sections == null) return;
            Predicate<Object> hidden = SpWorld::isHiddenState;
            Object air = airState();
            int removed = 0;
            for (Object section : sections) {
                if (section == null) continue;
                if (!(Boolean) call(section, t.sectionHasAny, new Class<?>[]{Predicate.class}, hidden)) continue;
                Method get = method(section.getClass(), t.sectionGet, int.class, int.class, int.class);
                Method set = method(section.getClass(), t.sectionSet, int.class, int.class, int.class, air.getClass());
                for (int y = 0; y < 16; y++) {
                    for (int z = 0; z < 16; z++) {
                        for (int x = 0; x < 16; x++) {
                            Object state = get.invoke(section, x, y, z);
                            if (hidden.test(state)) {
                                set.invoke(section, x, y, z, air);
                                removed++;
                            }
                        }
                    }
                }
            }
            if (removed > 0) {
                blocksRemoved.addAndGet(removed);
                chunksTouched.incrementAndGet();
                refreshChunk(chunk, t);
            }
        } catch (Throwable e) {
            warn("chunk (bloques)", e);
        }
    }

    /** Sin las luces ni las alturas de lo quitado: el chunk se vuelve a iluminar y se recalculan sus mapas de altura. */
    private static void refreshChunk(Object chunk, McTable t) {
        // Lo quitado hay que GUARDARLO: el chunk se modificó por las secciones directamente, sin pasar por setBlock, y un chunk
        // no marcado como pendiente no se escribe (los bloques de mods volverían al reabrir el mundo con los mods).
        if (t.chunkMarkUnsaved != null) {
            try {
                if ("true".equals(t.chunkMarkUnsavedArg)) call(chunk, t.chunkMarkUnsaved, new Class<?>[]{boolean.class}, true);
                else call(chunk, t.chunkMarkUnsaved, NO_ARGS);
            } catch (Throwable e) {
                warn("chunk (marcar pendiente de guardar)", e);
            }
        }
        if (t.chunkSetLightOn != null) {
            try {
                call(chunk, t.chunkSetLightOn, new Class<?>[]{boolean.class}, false);
            } catch (Throwable e) {
                warn("chunk (luz)", e);
            }
        }
        if (t.chunkHeightmaps == null || t.heightmapClass == null || t.heightmapPopulate == null) return;
        try {
            Object entries = call(chunk, t.chunkHeightmaps, NO_ARGS);
            Set<Object> types = new HashSet<>();
            for (Object e : (Iterable<?>) entries) types.add(((Map.Entry<?, ?>) e).getKey());
            if (types.isEmpty()) return;
            Class<?> heightmap = Class.forName(t.heightmapClass, true, chunk.getClass().getClassLoader());
            for (Method m : heightmap.getMethods()) {
                if (m.getName().equals(t.heightmapPopulate) && m.getParameterCount() == 2
                        && java.lang.reflect.Modifier.isStatic(m.getModifiers())) {
                    m.invoke(null, chunk, types);
                    return;
                }
            }
        } catch (Throwable e) {
            warn("chunk (alturas)", e);
        }
    }

    // ------------------------------------------------------------------ items

    private static volatile Method stackGetItemMethod;
    private static volatile java.lang.reflect.Field stackCount;

    /**
     * Cola de los constructores canónicos de ItemStack: un item de mod queda con count=0, es decir, "vacío" para el juego
     * (isEmpty). Todo item entra al juego por un constructor: leído de un NBT o de un códec (inventario, cofre de ender,
     * contenedores anidados, items sueltos), creado por un comando o por código de un mod. No hace falta saber de dónde viene.
     */
    static void afterStack(Object stack) {
        McTable t = table;
        stacksSeen.incrementAndGet();
        try {
            Method getItem = stackGetItemMethod;
            if (getItem == null || !getItem.getDeclaringClass().isInstance(stack)) {
                getItem = method(stack.getClass(), t.stackGetItem);
                stackGetItemMethod = getItem;
            }
            Object item = getItem.invoke(stack);
            if (item == null || !SpContent.isHiddenElement(item)) return;
            java.lang.reflect.Field f = stackCount;
            if (f == null) {
                f = stack.getClass().getDeclaredField(t.stackCountField);
                f.setAccessible(true);
                stackCount = f;
            }
            f.setInt(stack, 0);
            stacksRemoved.incrementAndGet();
        } catch (Throwable e) {
            warn("item", e);
        }
    }

    // ------------------------------------------------------------------ en caliente (mundo ya abierto)

    private static final AtomicLong sweeps = new AtomicLong();

    static boolean hotSupported() {
        McTable t = table;
        return t != null && t.hasHot();
    }

    /**
     * Los mods se apagaron con el mundo YA abierto: lo que ya estaba cargado (bloques, entidades, inventarios) se quita en
     * el hilo del servidor, tras guardar el mundo y hacer la copia de seguridad. Devuelve false si no se pudo programar.
     * Lo que no se puede quitar así (datos de datapack y eventos de mods, ya cargados) solo cambia al volver a entrar.
     */
    static boolean scheduleHotSweep(Object client, Object session) {
        McTable t = table;
        try {
            Object server = call(client, t.clientGetServer, NO_ARGS);
            if (server == null) return false;   // no es un servidor integrado
            Runnable task = () -> SpGuard.hotSweepOnServerThread(server, session);
            method(server.getClass(), "execute", Runnable.class).invoke(server, task);
            return true;
        } catch (Throwable e) {
            warn("barrido en caliente (programar)", e);
            return false;
        }
    }

    /** Guarda el mundo en el hilo del servidor (nada más escribe a la vez que la copia). */
    static boolean saveWorld(Object server) {
        try {
            call(server, table.serverSave, new Class<?>[]{boolean.class, boolean.class, boolean.class}, true, true, true);
            return true;
        } catch (Throwable e) {
            SpLog.log("no se pudo guardar el mundo antes de la copia: " + e);
            return false;
        }
    }

    /** Quita de lo ya cargado todo lo que sea de mods. Debe llamarse en el hilo del servidor. */
    static void hotSweep(Object server) {
        McTable t = table;
        long blocks = 0, entities = 0, stacks = 0;
        int chunks = 0;
        try {
            Object list = call(server, t.serverPlayerList, NO_ARGS);
            int radius = Math.min(32, ((Number) call(list, t.playerListViewDistance, NO_ARGS)).intValue() + 2);
            Object air = airState();
            Class<?> posClass = Class.forName(t.blockPosClass, true, SpContent.gameLoader());
            java.lang.reflect.Constructor<?> posCtor = posClass.getConstructor(int.class, int.class, int.class);
            Object empty = Class.forName(t.stackClass.replace('/', '.'), true, SpContent.gameLoader()).getField(t.stackEmpty).get(null);
            Predicate<Object> hidden = SpWorld::isHiddenState;

            for (Object level : (Iterable<?>) call(server, t.serverLevels, NO_ARGS)) {
                // 1) bloques: los chunks cargados alrededor de cada jugador de esta dimensión
                Object cache = call(level, t.levelChunkCache, NO_ARGS);
                java.util.Set<Long> done = new HashSet<>();
                for (Object player : (List<?>) call(level, t.levelPlayers, NO_ARGS)) {
                    Object pos = call(player, t.entityBlockPos, NO_ARGS);   // BlockPos del jugador
                    int pcx = ((Number) call(pos, t.posX, NO_ARGS)).intValue() >> 4;
                    int pcz = ((Number) call(pos, t.posZ, NO_ARGS)).intValue() >> 4;
                    for (int cx = pcx - radius; cx <= pcx + radius; cx++) {
                        for (int cz = pcz - radius; cz <= pcz + radius; cz++) {
                            if (!done.add(((long) cx << 32) ^ (cz & 0xffffffffL))) continue;
                            Object chunk = call(cache, t.cacheGetNow, new Class<?>[]{int.class, int.class}, cx, cz);
                            if (chunk == null) continue;
                            long n = sweepChunk(level, chunk, cx, cz, hidden, air, posCtor);
                            if (n > 0) {
                                blocks += n;
                                chunks++;
                            }
                            stacks += clearContainerBlockEntities(chunk, empty);
                        }
                    }
                }
                // 2) entidades de mods y items de mods sueltos
                List<Object> doomed = new java.util.ArrayList<>();
                for (Object entity : (Iterable<?>) call(level, t.levelEntities, NO_ARGS)) {
                    Object type = call(entity, t.entityType, NO_ARGS);
                    if (SpContent.isHiddenEntityType(type)) {
                        doomed.add(entity);
                    } else if (entity.getClass().getName().equals(t.itemEntityClass)) {
                        Object stack = call(entity, t.itemEntityGet, NO_ARGS);
                        Object item = call(stack, t.stackGetItem, NO_ARGS);
                        if (item != null && SpContent.isHiddenElement(item)) doomed.add(entity);
                    }
                }
                for (Object entity : doomed) call(entity, t.entityDiscard, NO_ARGS);
                entities += doomed.size();
                // 3) inventario y cofre de ender de cada jugador
                for (Object player : (List<?>) call(level, t.levelPlayers, NO_ARGS)) {
                    stacks += clearHiddenStacks(call(player, t.playerInventory, NO_ARGS), empty);
                    stacks += clearHiddenStacks(call(player, t.playerEnderChest, NO_ARGS), empty);
                }
            }
            if (effectsSupported()) clearModEffects(server);   // 4) efectos de mods ya activos en los jugadores
        } catch (Throwable e) {
            warn("barrido en caliente", e);
        }
        blocksRemoved.addAndGet(blocks);
        chunksTouched.addAndGet(chunks);
        stacksRemoved.addAndGet(stacks);
        sweeps.incrementAndGet();
        SpLog.log("barrido en caliente: " + blocks + " bloques en " + chunks + " chunks · " + entities + " entidades · " + stacks
                + " items de inventario quitados");
    }

    // ------------------------------------------------------------------ efectos de mods activos

    private static final AtomicLong effectsRemoved = new AtomicLong();
    private static volatile boolean effectWatcher;

    static boolean effectsSupported() {
        McTable t = table;
        return t != null && t.hasEffects();
    }

    /**
     * Quita a cada jugador los efectos activos cuyo efecto es de un mod (los de Minecraft se quedan). Hilo del servidor.
     * Un efecto de mod NO se aplica solo en este modo (su contenido y sus comandos están ocultos), pero los que el
     * jugador ya tenía puestos, o los que trae el archivo de jugador del mundo, seguirían activos y visibles en E.
     */
    static int clearModEffects(Object server) {
        McTable t = table;
        int removed = 0;
        try {
            Object list = call(server, t.serverPlayerList, NO_ARGS);
            for (Object player : (List<?>) call(list, t.playerListPlayers, NO_ARGS)) {
                for (Object inst : new java.util.ArrayList<>((java.util.Collection<?>) call(player, t.effGetActive, NO_ARGS))) {
                    Object effect = call(inst, t.effGetType, NO_ARGS);   // Holder (1.20.5+) o MobEffect suelto
                    Object id;
                    if (t.effHolderKey != null) {
                        Object key = ((java.util.Optional<?>) call(effect, t.effHolderKey, NO_ARGS)).orElse(null);
                        if (key == null) continue;
                        id = call(key, t.effKeyLocation, NO_ARGS);
                    } else {
                        Object registry = Class.forName(t.registries, true, SpContent.gameLoader()).getField(t.effRegistry).get(null);
                        id = call(registry, t.registryGetKey, new Class<?>[]{Object.class}, effect);
                    }
                    if (id == null || SpContent.isVanillaNamespace((String) call(id, t.idNamespace, NO_ARGS))) continue;
                    call(player, t.effRemove, new Class<?>[]{effect.getClass()}, effect);
                    removed++;
                }
            }
        } catch (Throwable e) {
            warn("quitar efectos de mods", e);
        }
        if (removed > 0) {
            effectsRemoved.addAndGet(removed);
            SpLog.log("efectos de mods quitados a los jugadores: " + removed);
        }
        return removed;
    }

    /**
     * Mientras dure el modo sin mods, repasa cada 2 s los efectos de los jugadores: cubre los que ya estaban puestos al
     * apagar los mods con el mundo abierto y los que carga el archivo de jugador al abrir un mundo con los mods apagados.
     */
    static void startEffectWatcher(Object client) {
        if (!effectsSupported() || effectWatcher || !hotSupported()) return;
        effectWatcher = true;
        Thread t = new Thread(() -> {
            try {
                while (SpGuard.vanilla()) {
                    Thread.sleep(2000L);
                    Object server = call(client, table.clientGetServer, NO_ARGS);
                    if (server == null) continue;
                    final Object s = server;
                    method(s.getClass(), "execute", Runnable.class).invoke(s, (Runnable) () -> clearModEffects(s));
                }
            } catch (InterruptedException ignored) {
                // fin
            } catch (Throwable e) {
                warn("vigilante de efectos", e);
            } finally {
                effectWatcher = false;
            }
        }, "eth-bigotes-sp-effects");
        t.setDaemon(true);
        t.start();
    }

    private static long sweepChunk(Object level, Object chunk, int cx, int cz, Predicate<Object> hidden, Object air,
                                   java.lang.reflect.Constructor<?> posCtor) throws ReflectiveOperationException {
        McTable t = table;
        Object[] sections = (Object[]) call(chunk, t.chunkSections, NO_ARGS);
        if (sections == null) return 0;
        int bottom = ((Number) call(chunk, t.chunkBottomY, NO_ARGS)).intValue();
        long removed = 0;
        for (int i = 0; i < sections.length; i++) {
            Object section = sections[i];
            if (section == null || !(Boolean) call(section, t.sectionHasAny, new Class<?>[]{Predicate.class}, hidden)) continue;
            Method get = method(section.getClass(), t.sectionGet, int.class, int.class, int.class);
            Method setBlock = null;
            for (int y = 0; y < 16; y++) {
                for (int z = 0; z < 16; z++) {
                    for (int x = 0; x < 16; x++) {
                        Object state = get.invoke(section, x, y, z);
                        if (!hidden.test(state)) continue;
                        Object pos = posCtor.newInstance((cx << 4) + x, bottom + (i << 4) + y, (cz << 4) + z);
                        if (setBlock == null) setBlock = method(level.getClass(), t.levelSetBlock, pos.getClass(), air.getClass(), int.class);
                        setBlock.invoke(level, pos, air, 3);   // 3 = actualiza vecinos y avisa a los clientes
                        removed++;
                    }
                }
            }
        }
        return removed;
    }

    /** Cofres, barriles, hornos...: los items de mods de las block entities con inventario ya cargadas. Devuelve cuántos. */
    private static long clearContainerBlockEntities(Object chunk, Object empty) throws ReflectiveOperationException {
        McTable t = table;
        if (t.chunkBlockEntities == null || t.containerClass == null) return 0;
        Object map = call(chunk, t.chunkBlockEntities, NO_ARGS);
        if (!(map instanceof Map)) return 0;
        Class<?> container = Class.forName(t.containerClass, true, SpContent.gameLoader());
        long n = 0;
        for (Object be : new java.util.ArrayList<>(((Map<?, ?>) map).values())) {
            if (container.isInstance(be)) n += clearHiddenStacks(be, empty);
        }
        return n;
    }

    /** Vacía los huecos de un contenedor cuyo item sea de un mod. Devuelve cuántos. */
    private static long clearHiddenStacks(Object container, Object empty) throws ReflectiveOperationException {
        McTable t = table;
        long n = 0;
        int size = ((Number) call(container, t.containerSize, NO_ARGS)).intValue();
        for (int slot = 0; slot < size; slot++) {
            Object stack = call(container, t.containerGet, new Class<?>[]{int.class}, slot);
            if (stack == null) continue;
            Object item = call(stack, t.stackGetItem, NO_ARGS);
            if (item != null && SpContent.isHiddenElement(item)) {
                call(container, t.containerSet, new Class<?>[]{int.class, empty.getClass()}, slot, empty);
                n++;
            }
        }
        return n;
    }

    // ------------------------------------------------------------------ datos (packs de datos de mods)

    private static final Object NO_METADATA = new Object();
    private static final Map<Class<?>, Object> metadataMethods = new ConcurrentHashMap<>();
    private static final Map<String, String> PACK_ALIASES = new ConcurrentHashMap<>();

    static {
        // packs que no son de un ModContainer pero llevan los datos de un mod (el id del pack no es el del mod)
        PACK_ALIASES.put("tacz_resources", "tacz");
    }

    /**
     * Quita de los packs de DATOS del servidor integrado los de los mods apagados (recetas, avances, loot, tags,
     * dimensiones...). Los de infraestructura ({@link KeepList}), Minecraft, Fabric API y los datapacks del jugador se
     * quedan. Un pack cuyo mod no se puede determinar se conserva.
     */
    static Object filterDataPacks(Object type, Object packs) {
        try {
            if (!(packs instanceof List) || !(type instanceof Enum) || !"SERVER_DATA".equals(((Enum<?>) type).name())) return packs;
            KeepList k = keep;
            if (k == null) return packs;
            java.util.ArrayList<Object> kept = new java.util.ArrayList<>();
            java.util.ArrayList<String> dropped = new java.util.ArrayList<>();
            java.util.ArrayList<String> stay = new java.util.ArrayList<>();
            for (Object pack : (List<?>) packs) {
                String id = packIdOf(pack);
                String mod = modOfPack(pack, id);
                if (mod != null && !k.isKept(mod)) dropped.add(id + "(" + mod + ")");
                else {
                    kept.add(pack);
                    stay.add(id + "(" + (mod == null ? "?" + pack.getClass().getSimpleName() : mod) + ")");
                }
            }
            SpLog.log("datos del servidor integrado: " + dropped.size() + " pack(s) de mods fuera " + dropped + " · "
                    + kept.size() + " se quedan " + stay);
            packsDropped.addAndGet(dropped.size());
            return kept;
        } catch (Throwable e) {
            warn("packs de datos", e);
            return packs;
        }
    }

    private static final AtomicLong packsDropped = new AtomicLong();

    private static String packIdOf(Object pack) {
        try {
            Object id = method(pack.getClass(), table.packId).invoke(pack);
            return id instanceof String ? (String) id : String.valueOf(id);
        } catch (Throwable e) {
            return "?";
        }
    }

    /** Id del mod dueño de un pack de datos (ModResourcePack de Fabric API, o por alias), o null si no se sabe. */
    private static String modOfPack(Object pack, String id) {
        String alias = PACK_ALIASES.get(id);
        if (alias != null) return alias;
        Class<?> c = pack.getClass();
        Object m = metadataMethods.get(c);
        if (m == null) {
            m = publicMethod(c, "net.fabricmc.fabric.api.resource.ModResourcePack", "getFabricModMetadata");
            if (m == null) m = NO_METADATA;
            metadataMethods.put(c, m);
        }
        if (m == NO_METADATA) return null;
        try {
            Object meta = ((Method) m).invoke(pack);
            if (meta == null) return null;
            Method getId = publicMethod(meta.getClass(), "net.fabricmc.loader.api.metadata.ModMetadata", "getId");
            Object modId = getId == null ? null : getId.invoke(meta);
            return modId instanceof String ? (String) modId : null;
        } catch (Throwable e) {
            return null;
        }
    }

    /**
     * El método de una interfaz PÚBLICA implementada por la clase: las implementaciones de Fabric ({@code ModNioResourcePack},
     * los metadatos del loader) no son públicas y no se pueden invocar desde fuera.
     */
    private static Method publicMethod(Class<?> c, String interfaceName, String name) {
        for (Class<?> k = c; k != null; k = k.getSuperclass()) {
            Method hit = fromInterfaces(k.getInterfaces(), interfaceName, name);
            if (hit != null) return hit;
        }
        return null;
    }

    private static Method fromInterfaces(Class<?>[] interfaces, String interfaceName, String name) {
        for (Class<?> i : interfaces) {
            if (i.getName().equals(interfaceName)) {
                try {
                    return i.getMethod(name);
                } catch (NoSuchMethodException e) {
                    return null;
                }
            }
            Method deeper = fromInterfaces(i.getInterfaces(), interfaceName, name);
            if (deeper != null) return deeper;
        }
        return null;
    }

    /** Ver {@link SpGuard#keepMissingPacks}. Ante cualquier fallo devuelve el resultado tal cual. */
    static Object keepMissingPacks(Object result, Object requested) {
        McTable t = table;
        try {
            ClassLoader cl = result.getClass().getClassLoader();
            // 1.20.1-1.20.4 reciben un DataPackConfig; 1.20.5+ un WorldDataConfiguration que lo contiene
            Object reqPacks = requested.getClass().getName().equals(t.packConfigClass) ? requested
                    : call(requested, t.worldConfigPacks, NO_ARGS);
            Object resPacks = call(result, t.worldConfigPacks, NO_ARGS);
            List<?> reqEnabled = (List<?>) call(reqPacks, t.packConfigEnabled, NO_ARGS);
            List<?> resEnabled = (List<?>) call(resPacks, t.packConfigEnabled, NO_ARGS);
            java.util.ArrayList<Object> enabled = new java.util.ArrayList<>(resEnabled);
            java.util.ArrayList<Object> readded = new java.util.ArrayList<>();
            for (Object id : reqEnabled) {
                if (!enabled.contains(id)) {
                    enabled.add(id);
                    readded.add(id);
                }
            }
            if (readded.isEmpty()) return result;
            Object disabled = call(resPacks, t.packConfigDisabled, NO_ARGS);
            Class<?> packConfig = Class.forName(t.packConfigClass, true, cl);
            Object newPacks = packConfig.getConstructor(List.class, List.class).newInstance(enabled, disabled);
            Class<?> worldConfig = Class.forName(t.worldConfigClass, true, cl);
            Object flags = call(result, t.worldConfigFlags, NO_ARGS);
            Object merged = null;
            for (java.lang.reflect.Constructor<?> c : worldConfig.getConstructors()) {
                if (c.getParameterCount() == 2) {
                    merged = c.newInstance(newPacks, flags);
                    break;
                }
            }
            if (merged == null) return result;
            SpLog.log("datapacks de mods conservados en la lista del mundo (su proveedor está apagado): " + readded);
            return merged;
        } catch (Throwable e) {
            warn("lista de datapacks", e);
            return result;
        }
    }

    // ------------------------------------------------------------------ sesión del mundo

    /** Carpeta raíz del mundo de una sesión (LevelStorage.Session), o null si no se puede leer. */
    static java.nio.file.Path sessionRoot(Object session) {
        McTable t = table;
        try {
            Class<?> savePath = Class.forName(t.savePathClass, true, session.getClass().getClassLoader());
            Object root = savePath.getField(t.savePathRoot).get(null);
            Object path = method(session.getClass(), t.sessionPath, savePath).invoke(session, root);
            return path instanceof java.nio.file.Path ? ((java.nio.file.Path) path).toAbsolutePath().normalize() : null;
        } catch (Throwable e) {
            SpLog.log("no se pudo leer la ruta del mundo: " + e);
            return null;
        }
    }

    /** Nombre de la carpeta del mundo (su id en el disco), o null. */
    static String sessionLevelId(Object session) {
        try {
            Object id = method(session.getClass(), table.sessionLevelId).invoke(session);
            return id instanceof String ? (String) id : null;
        } catch (Throwable e) {
            SpLog.log("no se pudo leer el nombre del mundo: " + e);
            return null;
        }
    }

    // ------------------------------------------------------------------ utilidades

    static String summary() {
        return "packs de datos fuera=" + packsDropped.get() + " · chunks revisados=" + chunksSeen.get() + " · items vistos=" + stacksSeen.get() + " · NBT de block entities vistos=" + beNbtSeen.get() + " · bloques quitados=" + blocksRemoved.get() + " en " + chunksTouched.get() + " chunks · block entities quitadas="
                + blockEntitiesRemoved.get() + " · items quitados=" + stacksRemoved.get();
    }

    static String namespaceOf(String id) {
        int colon = id.indexOf(':');
        return colon < 0 ? "minecraft" : id.substring(0, colon);
    }

    private static volatile Method stateGetBlock;

    private static boolean isHiddenState(Object state) {
        try {
            Method m = stateGetBlock;
            if (m == null || !m.getDeclaringClass().isInstance(state)) {
                m = method(state.getClass(), table.stateGetBlock);
                stateGetBlock = m;
            }
            Object block = m.invoke(state);
            return block != null && SpContent.isHiddenElement(block);
        } catch (Throwable e) {
            return false;
        }
    }

    private static volatile Object airState;

    private static Object airState() throws ReflectiveOperationException {
        Object a = airState;
        if (a == null) {
            McTable t = table;
            ClassLoader cl = SpContent.gameLoader();
            Class<?> blocks = Class.forName(t.blocksClass, true, cl);
            Object air = blocks.getField(t.blockAir).get(null);
            a = call(air, t.blockDefaultState, NO_ARGS);
            airState = a;
        }
        return a;
    }

    private static final Class<?>[] NO_ARGS = new Class<?>[0];

    private static Object call(Object target, String name, Class<?>[] types, Object... args) throws ReflectiveOperationException {
        return method(target.getClass(), name, types).invoke(target, args);
    }

    private static Method method(Class<?> c, String name, Class<?>... types) throws NoSuchMethodException {
        StringBuilder key = new StringBuilder(c.getName()).append('#').append(name);
        for (Class<?> p : types) key.append(',').append(p.getName());
        String k = key.toString();
        Method m = methods.get(k);
        if (m == null) {
            m = findCompatible(c, name, types);
            methods.put(k, m);
        }
        return m;
    }

    /** getMethod exacto, o el método público con ese nombre y aridad cuyos parámetros admiten los tipos dados. */
    private static Method findCompatible(Class<?> c, String name, Class<?>[] types) throws NoSuchMethodException {
        try {
            return c.getMethod(name, types);
        } catch (NoSuchMethodException exact) {
            for (Method m : c.getMethods()) {
                if (!m.getName().equals(name) || m.getParameterCount() != types.length) continue;
                Class<?>[] p = m.getParameterTypes();
                boolean ok = true;
                for (int i = 0; i < p.length && ok; i++) ok = p[i].isAssignableFrom(types[i]) || p[i] == types[i];
                if (ok) return m;
            }
            throw exact;
        }
    }

    private static void warn(String what, Throwable e) {
        if (failedOnce) return;
        failedOnce = true;   // una sola vez: si algo no cuadra con esta versión, no se llena el log por cada chunk
        SpLog.log("no se pudo quitar contenido de mods de " + what + " (se deja tal cual): " + e);
    }

    // ------------------------------------------------------------------ solo pruebas

    static void resetForTests() {
        table = null;
        airState = null;
        failedOnce = false;
        methods.clear();
        blocksRemoved.set(0);
        blockEntitiesRemoved.set(0);
        stacksRemoved.set(0);
        chunksTouched.set(0);
        chunksSeen.set(0);
        stacksSeen.set(0);
        beNbtSeen.set(0);
        packsDropped.set(0);
        keep = null;
    }
}
