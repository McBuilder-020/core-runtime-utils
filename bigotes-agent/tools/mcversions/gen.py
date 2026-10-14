"""Genera la tabla de nombres del agente para cada version ofuscada (1.20.1 .. 1.21.11) a partir de los mapeos.

Cada campo se declara con nombres de MOJANG y se resuelve a los nombres de ejecucion (intermediary de Fabric).
Un campo que no se puede resolver queda sin valor y se informa: la funcion que lo usa queda desactivada en esa version.
"""
import sys, json
from mm import Mapping
from mm26 import Mapping26

VERS = ("1.20.1 1.20.2 1.20.3 1.20.4 1.20.5 1.20.6 1.21 1.21.1 1.21.2 1.21.3 1.21.4 1.21.5 1.21.6 1.21.7 1.21.8 1.21.9 1.21.10 1.21.11 "
        "26.1 26.1.1 26.1.2 26.2 26.3").split()

MC = "net.minecraft.client.Minecraft"
SCREEN = "net.minecraft.client.gui.screens.Screen"


class R:
    """Resolutor con acumulacion de faltas."""

    def __init__(self, m):
        self.m = m
        self.t = {}
        self.missing = []

    def put(self, key, value, why=""):
        if value is None or value == "" or value == []:
            self.missing.append(key + (" (" + why + ")" if why else ""))
            return
        self.t[key] = value if isinstance(value, str) else ",".join(value)

    # --- clases: interno con '/'  |  con '.'
    def cls_i(self, moj):
        return self.m.cls(moj)

    def cls_d(self, moj):
        c = self.m.cls(moj)
        return c.replace("/", ".") if c else None

    # --- metodos: (nombre, desc) o solo nombre. Si hay varios overloads sin filtro se elige 'pick'
    def meth(self, moj_class, names, args=None, ret=None, pick="first", hint=None):
        found = []
        for n in ([names] if isinstance(names, str) else names):
            found += self.m.method(moj_class, n, args=args, ret=ret, hint=hint)
        if not found:
            return None
        if len(found) == 1 or pick == "first":
            return found[0]
        if pick == "maxargs":
            return sorted(found, key=lambda f: -len(f[2]))[0]
        if pick == "only":
            return None   # ambiguo: no se adivina
        raise ValueError(pick)

    def mname(self, moj_class, names, **kw):
        f = self.meth(moj_class, names, **kw)
        return f[0] if f else None

    def mdesc(self, moj_class, names, **kw):
        f = self.meth(moj_class, names, **kw)
        return f[1] if f else None


def is_unobfuscated(ver):
    return int(ver.split(".")[0]) >= 26


def build(ver):
    m = Mapping26(ver) if is_unobfuscated(ver) else Mapping(ver)
    r = R(m)
    v = tuple(int(x) for x in ver.split("."))
    while len(v) < 3:
        v = v + (0,)

    def ge(a, b=0, c=0):
        return v >= (a, b, c)

    # ------------------------------------------------------------------ cliente
    r.put("client", r.cls_i(MC))
    f = r.meth(MC, "doWorldLoad")
    r.put("startName", f[0] if f else None); r.put("startDesc", f[1] if f else None)
    r.put("sessionClass", r.cls_i("net.minecraft.world.level.storage.LevelStorageSource$LevelStorageAccess"))
    r.put("clientGetInstance", r.mname(MC, "getInstance"))
    f = r.meth(MC, ["disconnect", "clearLevel"], pick="maxargs")
    r.put("stopName", f[0] if f else None); r.put("stopDesc", f[1] if f else None)
    GUI = "net.minecraft.client.gui.Gui"
    if is_unobfuscated(ver):
        # 26.1: setScreen sigue en Minecraft; desde 26.2 vive en Gui. Mostrar una pantalla es Minecraft.setScreenAndShow
        owner = MC if r.meth(MC, "setScreen") else GUI
        f = r.meth(owner, "setScreen")
        r.put("screenClass", r.cls_i(owner))
        r.put("showScreenName", r.mname(MC, "setScreenAndShow"))
        r.put("currentScreen", m.field(owner, "screen"))
        if owner == GUI:   # la pantalla actual esta en el Gui, que es un campo de Minecraft
            r.put("currentScreenHolder", m.field_of_type(MC, GUI))
    else:
        f = r.meth(MC, "setScreen")
        r.put("screenClass", r.cls_i(MC))
        r.put("showScreenName", f[0] if f else None)
        r.put("currentScreen", m.field(MC, "screen"))
    r.put("screenName", f[0] if f else None); r.put("screenDesc", f[1] if f else None)
    r.put("screenType", r.cls_i(SCREEN))
    r.put("selectWorldScreen", r.cls_d("net.minecraft.client.gui.screens.worldselection.SelectWorldScreen"))
    r.put("createWorldScreen", r.cls_d("net.minecraft.client.gui.screens.worldselection.CreateWorldScreen"))
    r.put("disconnectedScreen", r.cls_d("net.minecraft.client.gui.screens.DisconnectedScreen"))
    r.put("titleScreen", r.cls_d("net.minecraft.client.gui.screens.TitleScreen"))
    r.put("textClass", r.cls_d("net.minecraft.network.chat.Component"))
    r.put("textLiteralMethod", r.mname("net.minecraft.network.chat.Component", "literal"))
    sd = "net.minecraft.network.syncher.SynchedEntityData$Builder"
    if m.cls(sd):   # 1.20.5+: los datos sincronizados se definen en un Builder; antes con defineSynchedData()
        r.put("stateTypes", "L%s;" % m.cls(sd))
    else:
        r.put("stateMethods", [x[0] for x in m.method("net.minecraft.world.entity.Entity", "defineSynchedData")])

    # ------------------------------------------------------------------ contenido (nivel 1)
    FE = "net.minecraft.world.flag.FeatureElement"
    r.put("featureElement", r.cls_i(FE))
    r.put("isEnabledName", r.mname(FE, "isEnabled")); r.put("isEnabledDesc", r.mdesc(FE, "isEnabled"))
    BR = "net.minecraft.core.registries.BuiltInRegistries"
    r.put("registries", r.cls_d(BR))
    r.put("itemRegistry", m.field(BR, "ITEM")); r.put("blockRegistry", m.field(BR, "BLOCK"))
    r.put("registryGetKey", r.mname("net.minecraft.core.Registry", "getKey"))
    RL = next((c for c in ("net.minecraft.resources.ResourceLocation", "net.minecraft.resources.Identifier") if m.cls(c)), "net.minecraft.resources.ResourceLocation")
    r.put("idNamespace", r.mname(RL, "getNamespace"))
    CT = "net.minecraft.world.item.CreativeModeTabs"
    r.put("creativeTabs", r.cls_d(CT)); r.put("creativeCache", m.field(CT, "CACHED_PARAMETERS"))
    r.put("creativeDefaultTab", r.mname(CT, "getDefaultTab"))
    CS = "net.minecraft.client.gui.screens.inventory.CreativeModeInventoryScreen"
    r.put("creativeScreen", r.cls_d(CS)); r.put("creativeSelected", m.field(CS, "selectedTab"))
    SP = "net.minecraft.commands.SharedSuggestionProvider"
    flt = [x for x in m.method(SP, "filterResources") if x[2] and x[2][0] == "java.lang.Iterable"]
    r.put("suggestionClass", r.cls_i(SP)); r.put("suggestionFilters", sorted({x[0] for x in flt}))
    r.put("idClass", r.cls_i(RL))
    rd = [x[0] for n in ("read", "readNonEmpty") for x in m.method(RL, n, args=["com.mojang.brigadier.StringReader"])]
    r.put("idReaders", sorted(set(rd)))

    # ------------------------------------------------------------------ mundo (nivel 2)
    r.put("entityRegistry", m.field(BR, "ENTITY_TYPE"))
    r.put("stackClass", r.cls_i("net.minecraft.world.item.ItemStack"))
    r.put("stackGetItem", r.mname("net.minecraft.world.item.ItemStack", "getItem"))
    r.put("stackCountField", m.field("net.minecraft.world.item.ItemStack", "count"))
    r.put("stackEmpty", m.field("net.minecraft.world.item.ItemStack", "EMPTY"))
    CA = "net.minecraft.world.level.chunk.ChunkAccess"
    LC = "net.minecraft.world.level.chunk.LevelChunk"
    r.put("chunkAccess", r.cls_i(CA)); r.put("levelChunk", r.cls_i(LC))
    r.put("chunkSections", r.mname(CA, "getSections"))
    r.put("chunkSetLightOn", r.mname(CA, "setLightCorrect"))
    r.put("chunkHeightmaps", r.mname(CA, "getHeightmaps"))
    # marcar el chunk como "sin guardar": setUnsaved(boolean) hasta 1.21.1, markUnsaved() desde 1.21.2
    f1 = r.meth(CA, "setUnsaved", args=["boolean"])
    f2 = r.meth(CA, "markUnsaved", args=[])
    r.put("chunkMarkUnsaved", f1[0] if f1 else (f2[0] if f2 else None))
    r.put("chunkMarkUnsavedArg", "true" if f1 else "false")
    f = r.meth(CA, "setBlockEntityNbt", args=["net.minecraft.nbt.CompoundTag"])
    r.put("chunkSetBeNbt", f[0] if f else None); r.put("chunkSetBeNbtDesc", f[1] if f else None)
    f = r.meth(LC, "runPostLoad")
    r.put("chunkPostLoad", f[0] if f else None); r.put("chunkPostLoadDesc", f[1] if f else None)
    r.put("chunkBottomY", r.mname(CA, ["getMinBuildHeight", "getMinY"]))
    r.put("chunkBlockEntities", r.mname(LC, "getBlockEntities"))
    SEC = "net.minecraft.world.level.chunk.LevelChunkSection"
    r.put("sectionHasAny", r.mname(SEC, "maybeHas"))
    r.put("sectionGet", r.mname(SEC, "getBlockState"))
    r.put("sectionSet", r.mname(SEC, "setBlockState", args=["int", "int", "int", "net.minecraft.world.level.block.state.BlockState"]))
    r.put("stateGetBlock", r.mname("net.minecraft.world.level.block.state.BlockBehaviour$BlockStateBase", "getBlock"))
    r.put("nbtGetString", r.mname("net.minecraft.nbt.CompoundTag", "getString"))
    HM = "net.minecraft.world.level.levelgen.Heightmap"
    r.put("heightmapClass", r.cls_d(HM)); r.put("heightmapPopulate", r.mname(HM, "primeHeightmaps"))
    r.put("blocksClass", r.cls_d("net.minecraft.world.level.block.Blocks")); r.put("blockAir", m.field("net.minecraft.world.level.block.Blocks", "AIR"))
    r.put("blockDefaultState", r.mname("net.minecraft.world.level.block.Block", "defaultBlockState"))
    LS = "net.minecraft.world.level.storage.LevelStorageSource$LevelStorageAccess"
    r.put("sessionLevelId", r.mname(LS, "getLevelId")); r.put("sessionPath", r.mname(LS, "getLevelPath"))
    r.put("savePathClass", r.cls_d("net.minecraft.world.level.storage.LevelResource")); r.put("savePathRoot", m.field("net.minecraft.world.level.storage.LevelResource", "ROOT"))

    # ------------------------------------------------------------------ armado temprano y datos
    WO = "net.minecraft.client.gui.screens.worldselection.WorldOpenFlows"
    r.put("sessionCreateClass", r.cls_i(WO))
    f = r.meth(WO, "createWorldAccess", args=["java.lang.String"])
    r.put("sessionCreateName", f[0] if f else None); r.put("sessionCreateDesc", f[1] if f else None)
    PM = "net.minecraft.server.packs.resources.MultiPackResourceManager"
    r.put("packManagerClass", r.cls_i(PM))
    f = r.meth(PM, "<init>")
    r.put("packManagerDesc", f[1] if f else None)
    r.put("packId", r.mname("net.minecraft.server.packs.PackResources", "packId"))
    MS = "net.minecraft.server.MinecraftServer"
    r.put("serverClass", r.cls_i(MS))
    f = r.meth(MS, "configurePackRepository")
    r.put("configName", f[0] if f else None); r.put("configDesc", f[1] if f else None)
    WDC = "net.minecraft.world.level.WorldDataConfiguration"
    DPC = "net.minecraft.world.level.DataPackConfig"
    r.put("worldConfigClass", r.cls_d(WDC))
    r.put("worldConfigPacks", r.mname(WDC, ["dataPacks"]) or m.field(WDC, "dataPacks"))
    r.put("worldConfigFlags", r.mname(WDC, ["enabledFeatures"]) or m.field(WDC, "enabledFeatures"))
    r.put("packConfigClass", r.cls_d(DPC))
    r.put("packConfigEnabled", r.mname(DPC, "getEnabled")); r.put("packConfigDisabled", r.mname(DPC, "getDisabled"))

    # ------------------------------------------------------------------ caliente
    r.put("clientGetServer", r.mname(MC, "getSingleplayerServer"))
    r.put("serverLevels", r.mname(MS, "getAllLevels")); r.put("serverSave", r.mname(MS, ["saveAllChunks", "saveEverything"], args=["boolean", "boolean", "boolean"]))
    r.put("serverPlayerList", r.mname(MS, "getPlayerList"))
    PL = "net.minecraft.server.players.PlayerList"
    r.put("playerListPlayers", r.mname(PL, "getPlayers")); r.put("playerListViewDistance", r.mname(PL, "getViewDistance"))
    SL = "net.minecraft.server.level.ServerLevel"
    r.put("levelPlayers", r.mname(SL, "players", hint="method_18456") or r.mname("net.minecraft.world.level.Level", "players", hint="method_18456"))
    r.put("levelEntities", r.mname(SL, "getAllEntities"))
    r.put("levelChunkCache", r.mname(SL, "getChunkSource"))
    r.put("cacheGetNow", r.mname("net.minecraft.server.level.ServerChunkCache", "getChunkNow"))
    r.put("levelSetBlock", r.mname("net.minecraft.world.level.Level", "setBlock", args=["net.minecraft.core.BlockPos", "net.minecraft.world.level.block.state.BlockState", "int"]))
    ET = "net.minecraft.world.entity.Entity"
    r.put("entityType", r.mname(ET, "getType")); r.put("entityDiscard", r.mname(ET, "discard"))
    r.put("entityBlockPos", r.mname(ET, "blockPosition"))
    BP = "net.minecraft.core.BlockPos"
    VI = "net.minecraft.core.Vec3i"
    r.put("posX", r.mname(VI, "getX")); r.put("posZ", r.mname(VI, "getZ"))
    PLY = "net.minecraft.world.entity.player.Player"
    r.put("playerInventory", r.mname(PLY, "getInventory")); r.put("playerEnderChest", r.mname(PLY, "getEnderChestInventory"))
    CON = "net.minecraft.world.Container"
    r.put("containerClass", r.cls_d(CON))
    r.put("containerSize", r.mname(CON, "getContainerSize")); r.put("containerGet", r.mname(CON, "getItem")); r.put("containerSet", r.mname(CON, "setItem"))
    r.put("itemEntityClass", r.cls_d("net.minecraft.world.entity.item.ItemEntity")); r.put("itemEntityGet", r.mname("net.minecraft.world.entity.item.ItemEntity", "getItem"))
    r.put("blockPosClass", r.cls_d(BP))

    # ------------------------------------------------------------------ efectos activos de mods y altas al creativo
    LE = "net.minecraft.world.entity.LivingEntity"
    MEI = "net.minecraft.world.effect.MobEffectInstance"
    r.put("effGetActive", r.mname(LE, "getActiveEffects"))
    r.put("effGetType", r.mname(MEI, "getEffect"))
    r.put("effRemove", r.mname(LE, "removeEffect"))
    if ge(1, 20, 5):   # los efectos van en un Holder<MobEffect>: se saca su clave con unwrapKey().location()
        r.put("effHolderKey", r.mname("net.minecraft.core.Holder", "unwrapKey"))
        r.put("effKeyLocation", r.mname("net.minecraft.resources.ResourceKey", ["location", "identifier"]))
    else:              # antes el MobEffect va suelto: su id sale del registro BuiltInRegistries.MOB_EFFECT
        r.put("effRegistry", m.field(BR, "MOB_EFFECT"))
    IS = "net.minecraft.world.item.ItemStack"
    r.put("stackIsEmptyName", r.mname(IS, "isEmpty"))
    DB = "net.minecraft.world.item.CreativeModeTab$ItemDisplayBuilder"
    r.put("creativeAdd", r.cls_i(DB))
    f = r.meth(DB, "accept", args=[IS, "net.minecraft.world.item.CreativeModeTab$TabVisibility"])
    r.put("creativeAddName", f[0] if f else None); r.put("creativeAddDesc", f[1] if f else None)
    return r


# ---------------------------------------------------------------------------------------------- emision de McTables.java
def java_str(s):
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def emit(path, tables):
    """tables: {version: {campo: valor}} -> McTables.java (las versiones con la misma tabla comparten metodo)."""
    groups = {}
    for ver, t in tables.items():
        key = json.dumps(t, sort_keys=True)
        groups.setdefault(key, []).append(ver)
    out = []
    out.append("package com.ethernal.bigotes.agent.sp;\n")
    out.append("import java.util.HashMap;\nimport java.util.Map;\n")
    out.append("/**\n * GENERADO por tools/mcversions/gen.py a partir de los mapeos de cada versión (Mojang + Fabric). NO EDITAR A MANO:\n"
               " * vuelve a generar el archivo. Versiones con la misma tabla comparten método.\n */")
    out.append("final class McTables {\n    private McTables() {}\n")
    out.append("    /** {campo de McTable → valor} de una versión de Minecraft, o null si no tiene tabla. */")
    out.append("    static Map<String, String> get(String version) {\n        switch (version) {")
    for i, (key, vers) in enumerate(groups.items()):
        for v in vers:
            out.append("            case %s:" % java_str(v))
        out.append("                return t%d();" % i)
    out.append("            default:\n                return null;\n        }\n    }\n")
    for i, (key, vers) in enumerate(groups.items()):
        t = json.loads(key)
        out.append("    /** %s */" % ", ".join(vers))
        out.append("    private static Map<String, String> t%d() {\n        Map<String, String> m = new HashMap<>();" % i)
        for k in sorted(t):
            out.append("        m.put(%s, %s);" % (java_str(k), java_str(t[k])))
        out.append("        return m;\n    }\n")
    out.append("}\n")
    open(path, "w", encoding="utf-8", newline="\n").write("\n".join(out))
    return {i: v for i, (k, v) in enumerate(groups.items())}


import os
DEFAULT_OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "src", "main", "java", "com", "ethernal", "bigotes", "agent", "sp", "McTables.java")


def main(argv):
    do_emit = "--emit" in argv
    versions = [a for a in argv if a != "--emit"] or VERS
    out = {}
    for ver in versions:
        r = build(ver)
        out[ver] = r.t
        print("%-8s campos=%d  FALTAN=%s" % (ver, len(r.t), r.missing))
    if do_emit:
        full = dict(out)
        groups = emit(DEFAULT_OUT, full)
        print("emitido", os.path.abspath(DEFAULT_OUT), "-", len(groups), "tablas distintas para", len(full), "versiones")


if __name__ == "__main__":
    main(sys.argv[1:])
