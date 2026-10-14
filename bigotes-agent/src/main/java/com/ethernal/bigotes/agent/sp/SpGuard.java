package com.ethernal.bigotes.agent.sp;

/**
 * Estado del control de singleplayer y punto de entrada de los hooks que el transformador inyecta
 * en las clases del juego. Solo usa java.base: se carga por el classloader de ARRANQUE (el jar se
 * añade a su búsqueda en {@link SpLauncher}), así que cualquier clase —del juego, de un mod o de
 * Fabric— la resuelve sea cual sea su classloader.
 *
 * Dos interruptores independientes, ambos vienen de la política firmada ({@link SpPolicy}):
 *  - {@code block}: no se puede abrir un mundo local.
 *  - {@code modsOff}: mientras se juega un mundo local, los mods (salvo la infraestructura) no actúan.
 */
public final class SpGuard {
    private static volatile boolean sp;
    private static volatile boolean block;
    private static volatile boolean modsOff;
    /** Lo que leen los hooks calientes: mundo local activo Y mods apagados. */
    private static volatile boolean vanilla;
    /**
     * Una vez que en esta sesión de mundo local los mods se apagaron, siguen apagados hasta salir del mundo aunque el
     * admin los reactive: su estado interno se inicializa al entrar al mundo, y reactivarlos a medias los hace leer
     * estado que nunca se creó (p. ej. un mapa vacío) y revienta el servidor. Apagarlos a mitad de partida sí es seguro.
     */
    private static volatile boolean latched;
    private static volatile ScreenKit screens;
    /**
     * Quitar de los datos del mundo lo que sea de los mods (ver {@link SpWorld}). Solo con la copia de seguridad del mundo
     * hecha ANTES de abrirlo (ver {@link SpBackup}) y con los mods ya apagados al entrar: quitar es destructivo al guardar.
     */
    private static volatile boolean stripOk;
    private static volatile java.nio.file.Path worldDir;
    private static volatile String levelId;
    private static volatile long levelMtimeAtStart;
    /** La sesión del mundo local en curso (para la copia de seguridad si los mods se apagan con el mundo ya abierto). */
    private static volatile Object currentSession;
    /**
     * El mundo se está CARGANDO con los mods apagados y todo armado desde antes de leer sus datos ("modo estricto"): se
     * arma al crear la sesión del mundo (ver {@link #onSession}), antes de que se carguen datapacks y registros, y
     * {@link #started} lo hereda. Mientras tanto {@link #vanilla()} ya es true.
     */
    private static volatile boolean loading;
    /** Modo estricto: datos de mods fuera del servidor integrado y eventos de ciclo de vida de mods apagados. */
    private static volatile boolean deep;
    /** Dentro del tramo de startIntegratedServer entre {@link #beforeStart} y {@link #started}: su disconnect() interno no cierra nada. */
    private static volatile boolean starting;

    private SpGuard() {}

    // ------------------------------------------------------------------ lo que llama el código inyectado

    /** true = estamos en un mundo local con los mods apagados; los handlers de mods deben ser neutros. */
    public static boolean vanilla() {
        return vanilla;
    }

    /** Prólogo de FeatureElement.isEnabled: true = item/bloque de un mod en un mundo local sin mods (no habilitado). */
    public static boolean hiddenElement(Object element) {
        if (!vanilla) return false;
        try {
            if (SpContent.isHiddenElement(element)) return true;
            return stripOk && SpContent.isHiddenEntityType(element);
        } catch (Throwable t) {
            return false;
        }
    }

    /** Modo estricto: eventos de ciclo de vida, conexión y comandos de los mods apagados, y sus datos fuera del mundo. */
    public static boolean strict() {
        return deep && vanilla;
    }

    /** Cabeza de MultiPackResourceManager(type, packs): en el modo estricto, los packs de datos de mods fuera. */
    public static Object filterDataPacks(Object type, Object packs) {
        if (!(deep && vanilla) || packs == null) return packs;
        return SpWorld.filterDataPacks(type, packs);
    }

    /**
     * Cola de MinecraftServer.configurePackRepository: la configuración de datapacks que se guarda en level.dat. En el modo
     * estricto, los datapacks de mods que el mundo tenía activos y que ya no están disponibles (su proveedor está apagado)
     * se conservan en la lista: si no, el mundo los olvidaría y al volver con los mods no se activarían.
     */
    public static Object keepMissingPacks(Object result, Object requested) {
        if (!(deep && vanilla) || result == null || requested == null) return result;
        return SpWorld.keepMissingPacks(result, requested);
    }

    /**
     * Cola de IntegratedServerLoader.createSession: por ahí pasan abrir y crear un mundo, ANTES de cargar sus datos.
     * Si los mods están apagados: copia de seguridad del mundo y, solo si sale bien, se arma el modo estricto ya.
     */
    public static void onSession(Object session) {
        try {
            if (session == null || block) return;
            prepareStrip(session);
            deep = stripOk && SpWorld.deepSupported();
            loading = deep;
            recompute();
            if (loading) SpLog.log("mundo '" + levelId + "' se abre con los mods apagados: modo estricto armado antes de cargar sus datos");
        } catch (Throwable t) {
            disarm();
            SpLog.log("onSession falló: " + t);
        }
    }

    /** Se cancela una carga armada (el jugador volvió a la lista de mundos, la carga falló...). */
    private static void disarm() {
        stripOk = false;
        deep = false;
        loading = false;
        recompute();
    }

    /** ¿Se está quitando el contenido de mods de los datos del mundo? (mundo local sin mods Y con copia de seguridad). */
    public static boolean strip() {
        return vanilla && stripOk;
    }

    /** Cola de los constructores canónicos de ItemStack: un item de mod queda vacío (count=0). */
    public static void afterStack(Object stack) {
        if (!(vanilla && stripOk) || stack == null) return;
        SpWorld.afterStack(stack);
    }

    /** Prólogo de ChunkAccess.setBlockEntityNbt: true = se descarta (block entity de un mod). */
    public static boolean dropBlockEntity(Object nbt) {
        if (!(vanilla && stripOk) || nbt == null) return false;
        return SpWorld.dropsBlockEntity(nbt);
    }

    /** Prólogo de LevelChunk.runPostLoad: los bloques de mods del chunk recién cargado pasan a aire. */
    public static void beforePostLoad(Object chunk) {
        if (!(vanilla && stripOk) || chunk == null) return;
        SpWorld.stripLoadedChunk(chunk);
    }

    /** Prólogo de SharedSuggestionProvider.filterResources: las sugerencias de ids sin las entradas de mods. */
    public static Iterable<?> filterSuggestions(Iterable<?> resources, java.util.function.Function<Object, Object> idOf) {
        if (!vanilla || resources == null || idOf == null) return resources;
        try {
            return SpContent.withoutModIds(resources, idOf);
        } catch (Throwable t) {
            return resources;
        }
    }

    /** Antes de devolver Identifier.read(StringReader): un id de mod escrito en un comando se rechaza. */
    public static void checkCommandId(Object id) {
        if (!vanilla || id == null) return;
        SpContent.rejectModId(id);
    }

    /** Prólogo de ItemDisplayBuilder.add: true = pila vacía (item de mod vaciado) en modo sin mods; se omite. */
    public static boolean skipStack(Object stack) {
        if (!vanilla || stack == null) return false;
        try {
            return SpContent.isEmptyStack(stack);
        } catch (Throwable t) {
            return false;
        }
    }

    /** Prólogo de CommandNode.canUse: true = comando de un mod en un mundo local sin mods (no se puede usar). */
    public static boolean hiddenCommand(Object node) {
        if (!vanilla) return false;
        try {
            return SpContent.isHiddenCommand(node);
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * Cabeza de {@code MinecraftClient.startIntegratedServer}. Devuelve true si hay que ABORTAR el
     * arranque del mundo (la política lo bloquea); en ese caso ya se cerró la sesión del mundo y se
     * mostró el aviso.
     */
    public static boolean beforeStart(Object client, Object session) {
        try {
            SpContent.rememberClient(client);
            if (block) {
                SpLog.log("singleplayer BLOQUEADO por la política: se aborta el arranque del mundo local");
                deny(client, session);
                disarm();
                return true;
            }
            currentSession = session;
            // Normalmente la decisión ya se tomó al crear la sesión (onSession). Si ese gancho no está, se toma aquí: el
            // contenido del mundo se quita igual (chunks e items), pero sin el modo estricto, que exige armar antes.
            if (!loading) prepareStrip(session);
            starting = true;
        } catch (Throwable t) {
            stripOk = false;
            SpLog.log("beforeStart falló: " + t);
        }
        return false;
    }

    /**
     * Si el mundo se va a abrir con los mods apagados: copia de seguridad entera y, solo si sale bien, se permite quitar
     * el contenido de mods de sus datos. Sin copia (o sin soporte en esta versión) el mundo se abre solo con el nivel 1.
     */
    private static void prepareStrip(Object session) {
        stripOk = false;
        worldDir = null;
        levelId = null;
        if (!modsOff || !SpWorld.supported() || Boolean.getBoolean("ethernal.sp.nostrip")) return;
        java.nio.file.Path dir = SpWorld.sessionRoot(session);
        String id = SpWorld.sessionLevelId(session);
        if (dir == null || id == null) {
            SpLog.log("no se pudo leer la carpeta del mundo: se abre SIN quitarle contenido de mods");
            return;
        }
        long mtime = SpBackup.levelMtime(dir);
        if (SpBackup.ensure(dir, id)) {
            worldDir = dir;
            levelId = id;
            levelMtimeAtStart = mtime;
            stripOk = true;
        }
    }

    /**
     * Enciende "mundo local activo". Se llama dentro de startIntegratedServer, justo tras su disconnect() interno y
     * ANTES de que arranque el servidor, para que los mods ya estén apagados durante la carga del mundo.
     */
    public static void started() {
        try {
            starting = false;
            sp = true;
            loading = false;
            recompute();
            SpLog.log("mundo local iniciado · mods " + (modsOff ? "APAGADOS" : "activos")
                    + (modsOff ? (deep ? " · modo estricto (datos y eventos de mods fuera, contenido quitado del mundo)"
                    : stripOk ? " · contenido de mods se QUITA del mundo" : " · contenido de mods solo oculto") : ""));
        } catch (Throwable t) {
            SpLog.log("started falló: " + t);
        }
    }

    /** Cola de {@code MinecraftClient.disconnect}: el servidor integrado ya terminó. */
    public static void afterStop() {
        try {
            if (starting) return;   // el disconnect() interno de startIntegratedServer: aún no hay nada que cerrar
            if (sp || loading) {
                if (stripOk && sp) {
                    SpLog.log("contenido de mods quitado del mundo '" + levelId + "' · " + SpWorld.summary());
                    if (latched) SpBackup.markStripped(worldDir, levelId, levelMtimeAtStart);
                }
                boolean wasSp = sp;
                stripOk = false;
                deep = false;
                loading = false;
                sp = false;
                recompute();
                SpLog.log(wasSp ? "mundo local cerrado · mods activos" : "carga de mundo local cancelada · mods activos");
            }
        } catch (Throwable t) {
            SpLog.log("afterStop falló: " + t);
        }
    }

    /**
     * Cabeza de {@code MinecraftClient.setScreen}: con el singleplayer bloqueado, las pantallas de
     * "seleccionar mundo" y "crear mundo" se sustituyen por el aviso. Devuelve la pantalla a usar.
     */
    public static Object filterScreen(Object client, Object screen) {
        try {
            client = SpContent.normalizeClient(client);   // en 26.2+ llega el Gui, no el cliente
            SpContent.rememberClient(client);
            // Si se muestra el título no hay mundo local: p. ej. un mundo que falló al cargar vuelve aquí sin pasar por
            // disconnect, y no debe quedar el flag encendido (los mods apagados en el menú).
            if ((sp || loading) && screen != null) {
                ScreenKit kit0 = screens;
                if (kit0 != null && kit0.isTitleScreen(screen)) {
                    starting = false;
                    afterStop();
                } else if (loading && !sp && !starting && kit0 != null && kit0.isWorldScreen(screen)) {
                    // la lista de mundos o "crear mundo": la carga armada se canceló (el jugador volvió atrás)
                    SpLog.log("carga de mundo local cancelada (pantalla de mundos): se desarma el modo estricto");
                    disarm();
                }
            }
            if (block && screen != null) {
                ScreenKit kit = screens;
                if (kit != null && kit.isWorldScreen(screen)) {
                    Object replacement = kit.denyScreen(client);
                    if (replacement != null) return replacement;
                }
            }
        } catch (Throwable t) {
            SpLog.log("filterScreen falló: " + t);
        }
        return screen;
    }

    // ------------------------------------------------------------------ política

    static void setScreens(ScreenKit kit) {
        screens = kit;
    }

    static void applyPolicy(boolean newBlock, boolean newModsOff) {
        boolean changed = block != newBlock || modsOff != newModsOff;
        block = newBlock;
        modsOff = newModsOff;
        recompute();
        if (changed) {
            SpLog.log("política aplicada · bloquear singleplayer=" + newBlock + " · apagar mods en singleplayer=" + newModsOff
                    + (sp ? " (mundo local activo)" : "")
                    + (sp && !newModsOff && latched ? " · los mods siguen apagados hasta salir de este mundo" : ""));
        }
    }

    private static void recompute() {
        boolean active = sp || loading;
        if (!active) latched = false;
        else if (modsOff) latched = true;
        boolean was = vanilla;
        vanilla = active && latched;
        if (was != vanilla) {
            SpContent.onModeChange(vanilla);
            // Los mods se apagan con el mundo YA abierto (sin el modo estricto armado antes de cargarlo): se quita en
            // caliente lo que ya estaba cargado, con la copia de seguridad previa.
            if (vanilla && sp && !loading && !stripOk && !Boolean.getBoolean("ethernal.sp.nostrip") && SpWorld.hotSupported()) {
                Object client = SpContent.clientRef();
                if (client != null && currentSession != null) SpWorld.scheduleHotSweep(client, currentSession);
            }
        }
    }

    /** Hilo del servidor: guarda, copia el mundo y quita lo cargado. Solo si los mods siguen apagados. */
    static void hotSweepOnServerThread(Object server, Object session) {
        try {
            if (!vanilla || !sp || stripOk) return;
            if (!SpWorld.saveWorld(server)) return;
            java.nio.file.Path dir = SpWorld.sessionRoot(session);
            String id = SpWorld.sessionLevelId(session);
            if (dir == null || id == null) {
                SpLog.log("no se pudo leer la carpeta del mundo: no se quita lo ya cargado (solo nivel 1)");
                return;
            }
            long mtime = SpBackup.levelMtime(dir);
            if (!SpBackup.ensure(dir, id)) {
                SpLog.log("sin copia de seguridad: no se quita lo ya cargado (solo nivel 1)");
                return;
            }
            worldDir = dir;
            levelId = id;
            levelMtimeAtStart = mtime;
            stripOk = true;
            SpLog.log("mods apagados con el mundo abierto: se quita lo ya cargado");
            SpWorld.hotSweep(server);
        } catch (Throwable t) {
            SpLog.log("barrido en caliente falló: " + t);
        }
    }

    private static void deny(Object client, Object session) {
        // Libera el candado del mundo (session.lock) que ya se tomó para abrirlo.
        if (session instanceof AutoCloseable) {
            try {
                ((AutoCloseable) session).close();
            } catch (Throwable ignored) {
                // si no se puede cerrar, el aviso igual debe salir
            }
        }
        ScreenKit kit = screens;
        if (kit != null) kit.showDenied(client);
    }

    // ------------------------------------------------------------------ solo pruebas

    static boolean isSp() {
        return sp;
    }

    static void resetForTests() {
        sp = false;
        block = false;
        modsOff = false;
        vanilla = false;
        latched = false;
        screens = null;
        stripOk = false;
        worldDir = null;
        levelId = null;
        loading = false;
        deep = false;
        starting = false;
    }

    /** Imita onSession: carga armada con los mods apagados (modo estricto) sin tocar el disco. */
    static void armLoadingForTests(boolean strictMode) {
        stripOk = strictMode;
        deep = strictMode;
        loading = strictMode;
        recompute();
    }

    static boolean isLoadingForTests() {
        return loading;
    }

    static void setStripForTests(boolean value) {
        stripOk = value;
    }

    static void forceVanillaForTests(boolean value) {
        vanilla = value;
    }

    static void setSpForTests(boolean value) {
        sp = value;
        recompute();
    }
}
