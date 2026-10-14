package com.ethernal.bigotes.agent.sp;

import java.lang.reflect.Field;
import java.util.Map;

/**
 * Nombres de las clases y métodos de Minecraft que el control de singleplayer necesita enganchar, por versión del
 * juego. Hasta 1.21.11 los nombres en ejecución son los "intermediary" de Fabric (class_310...); desde 26.x el juego ya
 * no está ofuscado y se usan los nombres oficiales.
 *
 * Las tablas NO se escriben a mano: {@link McTables} las genera {@code tools/mcversions/gen.py} a partir de los mapeos
 * oficiales de cada versión (Mojang + Fabric). Un campo que la versión no tiene queda a null y la parte del control que
 * lo necesita se desactiva (ver {@link #hasContent}, {@link #hasWorld}, {@link #hasDeep}, {@link #hasHot}); una versión
 * que no tenga tabla NO tiene control de singleplayer (el agente lo registra y no engancha nada).
 *
 * Nombres internos de clase con '/' (para ASM) o con '.' (para reflexión), según el campo; los descriptores son los de
 * ejecución.
 */
final class McTable {
    // --- clase cliente
    /** startIntegratedServer (doWorldLoad): arranque del mundo local. */
    String client;
    String startName;
    String startDesc;
    /** LevelStorageAccess (interno): el tipo de la sesión del mundo, para localizarla entre los parámetros de startIntegratedServer. */
    String sessionClass;
    /** Minecraft.getInstance() (estático): en 26.2+ el gancho de pantallas se ejecuta en Gui y hay que llegar al cliente por aquí. */
    String clientGetInstance;
    /** disconnect / clearLevel: cierre del mundo local; ya espera a que el servidor integrado termine. */
    String stopName;
    String stopDesc;

    // --- cambio de pantalla (hasta 1.21.11 es la propia clase cliente; en 26.x es Gui)
    String screenClass;
    String screenName;
    String screenDesc;
    /** Tipo base de pantalla (interno) para el checkcast tras filtrar. */
    String screenType;
    /** Método de la clase cliente (por reflexión) para MOSTRAR una pantalla. */
    String showScreenName;

    // --- reflexión del aviso (nombres con '.')
    String selectWorldScreen;
    String createWorldScreen;
    String disconnectedScreen;
    String titleScreen;
    String textClass;
    String textLiteralMethod;
    /**
     * Tipos cuyos handlers DEFINEN estado de entidad y por eso no se neutralizan nunca: neutralizar uno rompe la
     * entidad al construirse (p. ej. el Builder de los datos sincronizados: si un mod registró un dato y su handler
     * no lo define, Entity.<init> lanza "has not defined synched data value"). Desde 1.20.5.
     */
    String[] stateTypes;
    /**
     * Antes de 1.20.5 los datos sincronizados se definen en Entity.defineSynchedData(): los handlers de mixin que se
     * llaman desde un método con este nombre también definen estado y no se neutralizan.
     */
    String[] stateMethods;

    // --- contenido de mods (nivel 1, ver SpContent)
    /** Interfaz FeatureElement (interno) y su método por defecto isEnabled(FeatureFlagSet). */
    String featureElement;
    String isEnabledName;
    String isEnabledDesc;
    /** BuiltInRegistries (con '.') y sus campos ITEM, BLOCK y ENTITY_TYPE. */
    String registries;
    String itemRegistry;
    String blockRegistry;
    String entityRegistry;
    /** Registry.getKey(T) → Identifier; Identifier.getNamespace(). */
    String registryGetKey;
    String idNamespace;
    /** CreativeModeTabs (con '.') y su caché estática de parámetros de las pestañas. */
    String creativeTabs;
    String creativeCache;
    /** CreativeModeTabs.getDefaultTab(); la pantalla del creativo (con '.') y su pestaña seleccionada (estática). */
    String creativeDefaultTab;
    String creativeScreen;
    String creativeSelected;
    /** Campo de la pantalla actual: en la clase cliente o, si se indica currentScreenHolder (26.2+), en el objeto de ese campo del cliente (el Gui). */
    String currentScreen;
    String currentScreenHolder;
    /** SharedSuggestionProvider (interno) y sus filterResources: por ahí pasan las sugerencias de ids de TODOS los comandos. */
    String suggestionClass;
    String[] suggestionFilters;
    /** Identifier (interno) y sus read(StringReader): por ahí pasa cada id que se escribe en un comando. */
    String idClass;
    String[] idReaders;

    // --- quitar contenido de mods de los datos del mundo (nivel 2, ver SpWorld)
    /** ItemStack (interna): sus constructores canónicos ponen count=0 a los items de mods (queda "vacío"). */
    String stackClass;
    String stackGetItem;
    String stackCountField;
    String stackEmpty;
    /** ChunkAccess y LevelChunk (internas): setBlockEntityNbt descarta las block entities de mods; runPostLoad quita sus bloques. */
    String chunkAccess;
    String chunkSetBeNbt;
    String chunkSetBeNbtDesc;
    String levelChunk;
    String chunkPostLoad;
    String chunkPostLoadDesc;
    /** Reflexión sobre chunks, secciones y estados (nombres de método). */
    String chunkSections;
    String chunkSetLightOn;
    String chunkHeightmaps;
    /** Marcar el chunk como pendiente de guardar (setUnsaved(boolean) hasta 1.21.1, markUnsaved() desde 1.21.2; chunkMarkUnsavedArg = "true" si recibe un boolean). */
    String chunkMarkUnsaved;
    String chunkMarkUnsavedArg;
    String chunkBottomY;
    String sectionHasAny;
    String sectionGet;
    String sectionSet;
    String stateGetBlock;
    String nbtGetString;
    String heightmapClass;
    String heightmapPopulate;
    String blocksClass;
    String blockAir;
    String blockDefaultState;
    /** La sesión de un mundo (LevelStorage.Session): id de la carpeta y ruta de la raíz (a partir de LevelResource.ROOT). */
    String sessionLevelId;
    String sessionPath;
    String savePathClass;
    String savePathRoot;

    // --- armado temprano y datos (modo estricto, ver SpGuard / SpWorld)
    /** WorldOpenFlows.createWorldAccess(nombre): por ahí pasan abrir Y crear un mundo, ANTES de cargar sus datos. */
    String sessionCreateClass;
    String sessionCreateName;
    String sessionCreateDesc;
    /** MultiPackResourceManager(ResourceType, List&lt;PackResources&gt;): aquí se decide qué packs de datos ve el servidor. */
    String packManagerClass;
    String packManagerDesc;
    /** PackResources.packId(). */
    String packId;
    /**
     * MinecraftServer.configurePackRepository(repo, config, ...) → la configuración de datapacks que se GUARDA en
     * level.dat: los activos que no están disponibles se descartan ("Missing data pack"); en el modo estricto se conservan.
     */
    String serverClass;
    String configName;
    String configDesc;
    /** WorldDataConfiguration (con '.') con sus componentes y DataPackConfig (con '.') con sus accesores. */
    String worldConfigClass;
    String worldConfigPacks;
    String worldConfigFlags;
    String packConfigClass;
    String packConfigEnabled;
    String packConfigDisabled;

    // --- quitar lo ya cargado con el mundo abierto (nivel 2 en caliente, ver SpWorld#hotSweep). Todo por reflexión.
    String clientGetServer;
    String serverLevels;
    String serverSave;
    String serverPlayerList;
    String playerListPlayers;
    String playerListViewDistance;
    String levelPlayers;
    String levelEntities;
    String levelChunkCache;
    String cacheGetNow;
    String levelSetBlock;
    String entityType;
    String entityDiscard;
    String entityBlockPos;
    String posX;
    String posZ;
    String playerInventory;
    String playerEnderChest;
    String containerClass;
    String chunkBlockEntities;
    String containerSize;
    String containerGet;
    String containerSet;
    String itemEntityClass;
    String itemEntityGet;
    String blockPosClass;

    private McTable() {}

    /**
     * Versiones PROBADAS EN VIVO con el banco de tools/mcversions/rig: arranque, mundo local con y sin mods (estricto y en
     * caliente), bloqueo, cierre limpio y quitado real de bloques, items de un cofre y entidades del mundo guardado. Una
     * versión nueva tiene tabla generada y los parches se aplican a sus clases reales (MultiVersionPatchTest), pero no se
     * engancha hasta que pase el banco y se añada aquí, salvo con {@code -Dethernal.sp.experimental=true}.
     */
    static final java.util.Set<String> VERIFIED = new java.util.HashSet<>(java.util.Arrays.asList(
            "1.20.1", "1.20.2", "1.20.3", "1.20.4", "1.20.5", "1.20.6", "1.21", "1.21.1", "1.21.2", "1.21.3", "1.21.4",
            "1.21.5", "1.21.6", "1.21.7", "1.21.8", "1.21.9", "1.21.10", "1.21.11", "26.1", "26.1.1", "26.1.2", "26.2", "26.3"));

    /** Versión sin tabla o sin verificar = null (sin control de singleplayer). */
    static McTable forVersion(String mcVersion) {
        if (mcVersion == null) return null;
        String v = mcVersion.trim();
        Map<String, String> values = McTables.get(v);
        if (values == null) return null;
        if (!VERIFIED.contains(v) && !Boolean.getBoolean("ethernal.sp.experimental")) {
            SpLog.log("Minecraft " + v + " tiene tabla pero aún no está verificada en vivo: sin control de singleplayer (-Dethernal.sp.experimental=true lo fuerza)");
            return null;
        }
        return fromMap(values);
    }

    /** Rellena un McTable con {nombre de campo → valor}; las listas van separadas por comas. Un nombre desconocido es un error. */
    static McTable fromMap(Map<String, String> values) {
        McTable t = new McTable();
        for (Map.Entry<String, String> e : values.entrySet()) {
            try {
                Field f = McTable.class.getDeclaredField(e.getKey());
                if (f.getType() == String.class) f.set(t, e.getValue());
                else if (f.getType() == String[].class) f.set(t, e.getValue().split(","));
                else throw new IllegalStateException("tipo no soportado: " + f);
            } catch (ReflectiveOperationException ex) {
                throw new IllegalStateException("campo de tabla desconocido: " + e.getKey(), ex);
            }
        }
        return t;
    }

    // ------------------------------------------------------------------ qué partes soporta esta versión

    boolean hasClient() {
        return client != null && startName != null && startDesc != null && stopName != null && stopDesc != null
                && screenClass != null && screenName != null && screenDesc != null && screenType != null;
    }

    /** Nivel 1: ocultar contenido (creativo, comandos, items, bloques). */
    boolean hasContent() {
        return featureElement != null && isEnabledName != null && isEnabledDesc != null && registries != null
                && itemRegistry != null && blockRegistry != null && registryGetKey != null && idNamespace != null;
    }

    /** Nivel 2: quitar contenido de los chunks, inventarios y entidades al cargar el mundo. */
    boolean hasWorld() {
        return hasContent() && stackClass != null && stackGetItem != null && stackCountField != null
                && chunkAccess != null && chunkSetBeNbt != null && levelChunk != null && chunkPostLoad != null
                && chunkSections != null && sectionHasAny != null && sectionGet != null && sectionSet != null
                && stateGetBlock != null && blocksClass != null && blockAir != null && blockDefaultState != null
                && sessionLevelId != null && sessionPath != null && savePathClass != null && savePathRoot != null
                && entityRegistry != null;
    }

    /** Modo estricto: armado antes de cargar el mundo, datos de mods fuera y lista de datapacks conservada. */
    boolean hasDeep() {
        return hasWorld() && sessionCreateClass != null && sessionCreateName != null && sessionCreateDesc != null
                && packManagerClass != null && packManagerDesc != null && packId != null;
    }

    // --- efectos de mods activos
    /** LivingEntity.getActiveEffects() → Collection<MobEffectInstance>. */
    String effGetActive;
    /** MobEffectInstance.getEffect() → Holder<MobEffect>. */
    String effGetType;
    /** Holder.unwrapKey() → Optional<ResourceKey>, y ResourceKey.location() → Identifier (1.20.5+: el efecto va en un Holder). */
    String effHolderKey;
    String effKeyLocation;
    /** Antes de 1.20.5 el MobEffect va suelto: su id sale de BuiltInRegistries.MOB_EFFECT (campo estático). */
    String effRegistry;
    /** LivingEntity.removeEffect(Holder<MobEffect>). */
    String effRemove;

    // --- altas a las pestañas del creativo
    /** ItemDisplayBuilder (interno) y su add(ItemStack, TabVisibility): el único sumidero de TODAS las altas a una pestaña. */
    String creativeAdd;
    String creativeAddName;
    String creativeAddDesc;
    /** ItemStack.isEmpty(). */
    String stackIsEmptyName;

    boolean hasCreativeAdd() {
        return creativeAdd != null && creativeAddName != null && creativeAddDesc != null && stackIsEmptyName != null;
    }

    boolean hasEffects() {
        boolean viaHolder = effHolderKey != null && effKeyLocation != null;
        boolean viaRegistry = effRegistry != null && registries != null && registryGetKey != null;
        return effGetActive != null && effGetType != null && effRemove != null && (viaHolder || viaRegistry)
                && idNamespace != null && serverPlayerList != null && playerListPlayers != null;
    }

    /** Quitado en caliente con el mundo abierto. */
    boolean hasHot() {
        return hasWorld() && clientGetServer != null && serverLevels != null && serverSave != null
                && serverPlayerList != null && playerListPlayers != null && playerListViewDistance != null
                && levelPlayers != null && levelEntities != null && levelChunkCache != null && cacheGetNow != null
                && levelSetBlock != null && entityType != null && entityDiscard != null && entityBlockPos != null
                && posX != null && posZ != null && playerInventory != null && playerEnderChest != null
                && containerSize != null && containerGet != null && containerSet != null && itemEntityClass != null
                && itemEntityGet != null && blockPosClass != null && stackEmpty != null && chunkBottomY != null;
    }

    /** Resumen de lo que esta versión puede hacer, para el log. */
    String capabilities() {
        return "cliente=" + hasClient() + " nivel1=" + hasContent() + " nivel2=" + hasWorld() + " estricto=" + hasDeep()
                + " caliente=" + hasHot();
    }
}
