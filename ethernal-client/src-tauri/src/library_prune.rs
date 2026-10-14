// Filtro del classpath: descarta las librerías de OTRA versión de Minecraft.
//
// Problema real (visto al lanzar 26.3 en una instancia que antes fue 1.21.11): el launcher arma el
// classpath ESCANEANDO toda la carpeta de librerías de la instancia (collect_jar_files), y nada la
// limpia al cambiar de versión de Minecraft. Quedaban a la vez LWJGL 3.3.3 y 3.4.3, jtracy 1.0.37 y
// 1.14.38, authlib 7.0.61 y 10.0.77, netty... y la JVM carga el primero que encuentra:
//   NoSuchMethodError: com.mojang.jtracy.TracyClient.createSectionCategory
//   [LWJGL] [ERROR] Incompatible Java and native library versions detected.
//
// El dedup que ya existía ("versión más alta") está limitado a ASM y sponge-mixin a propósito: para
// las demás librerías la más alta NO siempre es la correcta (bajar de 26.3 a 1.21.1 necesita las
// VIEJAS). La fuente de verdad es el JSON de la versión que se lanza: si declara
// `org.lwjgl:lwjgl:3.4.3`, cualquier otra versión de `org.lwjgl:lwjgl` sobra.
//
// Solo se tocan artefactos que el JSON de Mojang menciona; fabric-loader, sponge-mixin, ASM,
// intermediary y demás librerías del loader no aparecen ahí y quedan como estaban. Es un filtro del
// classpath, no borra nada del disco (cambiar de versión de ida y vuelta no obliga a redescargar).
use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};

/// (grupo, artefacto) -> versiones que el JSON de la versión declara para él.
pub type Wanted = HashMap<(String, String), HashSet<String>>;

/// Lee `libraries[].name` ("grupo:artefacto:versión[:classifier][@ext]") del JSON de la versión.
/// Sin lista (None o no es un array) devuelve un mapa vacío: entonces no se filtra nada.
pub fn wanted_versions(libraries: Option<&serde_json::Value>) -> Wanted {
    let mut out: Wanted = HashMap::new();
    let arr = match libraries.and_then(|v| v.as_array()) {
        Some(a) => a,
        None => return out,
    };
    for lib in arr {
        let name = match lib.get("name").and_then(|n| n.as_str()) {
            Some(n) => n,
            None => continue,
        };
        let coords = name.split('@').next().unwrap_or(name);
        let parts: Vec<&str> = coords.split(':').collect();
        if parts.len() < 3 {
            continue;
        }
        out.entry((parts[0].to_string(), parts[1].to_string()))
            .or_default()
            .insert(parts[2].to_string());
    }
    out
}

/// (grupo, artefacto, versión) de un jar con layout Maven bajo `libs_dir`:
/// `<libs_dir>/<grupo como ruta>/<artefacto>/<versión>/<fichero>.jar`. None si no encaja.
pub fn coordinates(jar: &Path, libs_dir: &Path) -> Option<(String, String, String)> {
    let rel = jar.strip_prefix(libs_dir).ok()?;
    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => s.to_str().map(String::from),
            _ => None,
        })
        .collect();
    let n = parts.len();
    if n < 4 {
        return None; // grupo (>=1 carpeta) / artefacto / versión / fichero
    }
    Some((parts[..n - 3].join("."), parts[n - 3].clone(), parts[n - 2].clone()))
}

/// ¿Es un jar de una versión de librería que el JSON de esta versión de Minecraft NO declara?
pub fn is_stale(jar: &Path, libs_dir: &Path, wanted: &Wanted) -> bool {
    match coordinates(jar, libs_dir) {
        Some((group, artifact, version)) => wanted
            .get(&(group, artifact))
            .map_or(false, |versions| !versions.contains(&version)),
        None => false,
    }
}

/// Quita del classpath los jars de otras versiones y devuelve los quitados (para el log).
/// Con `wanted` vacío no toca nada.
pub fn drop_stale(classpath: &mut Vec<PathBuf>, libs_dir: &Path, wanted: &Wanted) -> Vec<PathBuf> {
    let mut removed = Vec::new();
    if wanted.is_empty() {
        return removed;
    }
    classpath.retain(|p| {
        if is_stale(p, libs_dir, wanted) {
            removed.push(p.clone());
            false
        } else {
            true
        }
    });
    removed
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn libs() -> PathBuf {
        PathBuf::from("libs")
    }
    fn jar(rel: &str) -> PathBuf {
        libs().join(rel)
    }

    fn json_26_3() -> serde_json::Value {
        json!([
            {"name": "org.lwjgl:lwjgl:3.4.3"},
            {"name": "org.lwjgl:lwjgl:3.4.3:natives-windows"},
            {"name": "com.mojang:jtracy:1.14.38"},
            {"name": "com.mojang:jtracy:1.14.38:natives-windows"},
            {"name": "com.mojang:authlib:10.0.77"},
            {"name": "io.netty:netty-common:4.2.16.Final"}
        ])
    }

    #[test]
    fn wanted_reads_group_artifact_and_version_ignoring_classifier() {
        let w = wanted_versions(Some(&json_26_3()));
        let lw = w.get(&("org.lwjgl".to_string(), "lwjgl".to_string())).unwrap();
        assert_eq!(lw.len(), 1);
        assert!(lw.contains("3.4.3"));
        assert!(w.contains_key(&("com.mojang".to_string(), "jtracy".to_string())));
    }

    #[test]
    fn wanted_tolerates_garbage_and_missing_list() {
        assert!(wanted_versions(None).is_empty());
        assert!(wanted_versions(Some(&json!("no es una lista"))).is_empty());
        assert!(wanted_versions(Some(&json!([{"sin_nombre": 1}, {"name": "solo:dos"}, {"name": 5}]))).is_empty());
        // extensión @ext
        let w = wanted_versions(Some(&json!([{"name": "org.ow2.asm:asm:9.8@jar"}])));
        assert!(w.get(&("org.ow2.asm".to_string(), "asm".to_string())).unwrap().contains("9.8"));
    }

    #[test]
    fn coordinates_from_maven_layout() {
        let c = coordinates(&jar("org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3.jar"), &libs()).unwrap();
        assert_eq!(c, ("org.lwjgl".to_string(), "lwjgl".to_string(), "3.3.3".to_string()));
        let n = coordinates(&jar("org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar"), &libs()).unwrap();
        assert_eq!(n.2, "3.3.3");
        assert!(coordinates(&jar("suelto.jar"), &libs()).is_none());
        assert!(coordinates(&PathBuf::from("otra/ruta/x/1.0/x-1.0.jar"), &libs()).is_none());
    }

    #[test]
    fn the_real_case_stale_lwjgl_jtracy_and_authlib_are_dropped() {
        let wanted = wanted_versions(Some(&json_26_3()));
        let mut cp = vec![
            jar("org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3.jar"),                    // vieja: fuera
            jar("org/lwjgl/lwjgl/3.4.3/lwjgl-3.4.3.jar"),                    // la de 26.3
            jar("org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar"),    // natives viejos: fuera
            jar("org/lwjgl/lwjgl/3.4.3/lwjgl-3.4.3-natives-windows.jar"),
            jar("com/mojang/jtracy/1.0.37/jtracy-1.0.37.jar"),               // fuera
            jar("com/mojang/jtracy/1.14.38/jtracy-1.14.38.jar"),
            jar("com/mojang/authlib/7.0.61/authlib-7.0.61.jar"),             // fuera
            jar("com/mojang/authlib/10.0.77/authlib-10.0.77.jar"),
            jar("io/netty/netty-common/4.2.7.Final/netty-common-4.2.7.Final.jar"),   // fuera
            jar("io/netty/netty-common/4.2.16.Final/netty-common-4.2.16.Final.jar"),
        ];
        let removed = drop_stale(&mut cp, &libs(), &wanted);
        assert_eq!(removed.len(), 5, "{:?}", removed);
        assert_eq!(cp.len(), 5);
        for p in &cp {
            let s = p.to_string_lossy();
            assert!(s.contains("3.4.3") || s.contains("1.14.38") || s.contains("10.0.77") || s.contains("4.2.16"), "{}", s);
        }
    }

    #[test]
    fn downgrade_keeps_the_old_versions_the_older_game_needs() {
        // 1.21.1 declara LWJGL 3.3.3: ahora las "viejas" son las buenas y la 3.4.3 sobra
        let wanted = wanted_versions(Some(&json!([{"name": "org.lwjgl:lwjgl:3.3.3"}])));
        let mut cp = vec![
            jar("org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3.jar"),
            jar("org/lwjgl/lwjgl/3.4.3/lwjgl-3.4.3.jar"),
        ];
        let removed = drop_stale(&mut cp, &libs(), &wanted);
        assert_eq!(removed, vec![jar("org/lwjgl/lwjgl/3.4.3/lwjgl-3.4.3.jar")]);
        assert_eq!(cp, vec![jar("org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3.jar")]);
    }

    #[test]
    fn artifacts_the_json_does_not_mention_are_never_touched() {
        let wanted = wanted_versions(Some(&json_26_3()));
        let mut cp = vec![
            jar("net/fabricmc/fabric-loader/0.17.2/fabric-loader-0.17.2.jar"),
            jar("net/fabricmc/fabric-loader/0.19.5/fabric-loader-0.19.5.jar"),
            jar("net/fabricmc/sponge-mixin/0.17.4+mixin.0.8.7/sponge-mixin-0.17.4+mixin.0.8.7.jar"),
            jar("org/ow2/asm/asm/9.8/asm-9.8.jar"),
            jar("net/fabricmc/intermediary/1.21.11/intermediary-1.21.11.jar"),
            jar("raiz-suelta.jar"),
        ];
        let before = cp.clone();
        assert!(drop_stale(&mut cp, &libs(), &wanted).is_empty());
        assert_eq!(cp, before);
    }

    #[test]
    fn empty_wanted_filters_nothing() {
        let mut cp = vec![jar("org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3.jar"), jar("org/lwjgl/lwjgl/3.4.3/lwjgl-3.4.3.jar")];
        assert!(drop_stale(&mut cp, &libs(), &Wanted::new()).is_empty());
        assert_eq!(cp.len(), 2);
    }

    #[test]
    fn two_declared_versions_are_both_kept() {
        let wanted = wanted_versions(Some(&json!([{"name": "a.b:c:1.0"}, {"name": "a.b:c:2.0"}])));
        let mut cp = vec![jar("a/b/c/1.0/c-1.0.jar"), jar("a/b/c/2.0/c-2.0.jar"), jar("a/b/c/3.0/c-3.0.jar")];
        let removed = drop_stale(&mut cp, &libs(), &wanted);
        assert_eq!(removed, vec![jar("a/b/c/3.0/c-3.0.jar")]);
    }
}
