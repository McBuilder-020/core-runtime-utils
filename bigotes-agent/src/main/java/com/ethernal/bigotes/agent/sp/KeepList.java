package com.ethernal.bigotes.agent.sp;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * Mods que NO se apagan en singleplayer: la infraestructura sin la que el juego deja de funcionar
 * (loader, Fabric API y librerías de configuración), los mods de rendimiento y de motor gráfico, que
 * reemplazan partes del juego y apagarlos lo rompe (no cambian la jugabilidad), y lo nuestro de seguridad.
 * Un mod que no está aquí SÍ se apaga. {@code -Dethernal.sp.keep=id1,id2} añade más.
 */
final class KeepList {
    private static final Set<String> EXACT = new HashSet<>(Arrays.asList(
            // base
            "minecraft", "java", "fabricloader", "fabric", "fabric-api", "mixinextras", "mixinsquared",
            // configuración / librerías de las que cuelgan otros mods
            "cloth-config", "cloth-basic-math", "forgeconfigapiport", "geckolib", "placeholder-api",
            "yet_another_config_lib_v3", "konkrete", "melody", "mcef", "watermedia", "wm_binaries",
            // rendimiento y motor gráfico
            "sodium", "indium", "lithium", "iris", "ferritecore", "immediatelyfast", "entityculling", "krypton",
            "dynamic_fps", "loading-window", "cubes-without-borders", "transition", "trender",
            // rendimiento que REEMPLAZA estructuras internas del juego (registros, chunks, datafixers): apagar sus
            // mixins a mitad de vida deja datos guardados con su estructura que el código vanilla ya no encuentra
            // (con ModernFix: "Missing key in minecraft:damage_type" al crear un mundo)
            "modernfix", "c2me", "smoothboot", "lazydfu", "memoryleakfix", "starlight", "noisium", "moreculling",
            "badoptimizations", "fastload", "scalablelux", "nvidium",
            // VMP reescribe PalettedContainer (el almacén de bloques de cada chunk): sin él, guardar un chunk da NPE
            "vmp", "sodium-extra", "bobby", "sparklens", "spark",
            // librerías de las que cuelgan otros mods
            "owo",
            // nuestro (seguridad): marca de agua y núcleo del cliente
            "ethernalcore", "ethernalwatermark"));

    private static final String[] PREFIXES = {"fabric-", "fabric_", "cardinal-components"};

    private final Set<String> extra = new HashSet<>();

    KeepList(String extraCsv) {
        if (extraCsv != null) {
            for (String s : extraCsv.split(",")) {
                String id = s.trim();
                if (!id.isEmpty()) extra.add(id);
            }
        }
    }

    /** modId null = no se pudo determinar el origen: se conserva (más seguro que apagar a ciegas). */
    boolean isKept(String modId) {
        if (modId == null) return true;
        if (EXACT.contains(modId) || extra.contains(modId)) return true;
        for (String p : PREFIXES) {
            if (modId.startsWith(p)) return true;
        }
        return false;
    }
}
