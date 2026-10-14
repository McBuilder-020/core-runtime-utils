//! Estado del launcher por instancia, FUERA de la carpeta del juego.
//!
//! La carpeta de la instancia (`instances/<id>/`) es del juego: opciones, mods, logs de Minecraft…
//! y lo mínimo del launcher (`instance_config.json`, `launch_terminal.log`, `minecraft.log`).
//! Todo lo demás que el launcher genera por instancia (el pid, el perfil de Fabric, los marcadores
//! y los logs de Bigotes y de su agente) vive en la carpeta por instancia de la caché de Bigotes,
//! donde ya está su `modpack.ethmodpkg` cifrado:
//!
//!   Windows:  %LOCALAPPDATA%\.ethernalclient\guardian-bundle-cache\<id>\
//!   resto:    $HOME/.ethernalclient/guardian-bundle-cache/<id>/
//!
//! La ruta y el saneado del id DEBEN coincidir con `bigotes_cache_root()` y `sanitize_component()`
//! de bigotes/src/net/handshake.cpp. Ojo: Bigotes solo borra ahí lo que empieza por `bundle-`, los
//! `*.tmp` y la carpeta `packs/`. No pongas nada con esos nombres.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};

const CACHE_DIR: &str = "guardian-bundle-cache";

/// Lo que el launcher dejaba antes dentro de la carpeta de la instancia y que ya no se genera allí.
/// Se borra al lanzar. (`fabric-profile.json` no está: se MUEVE, ver `purge_legacy`.)
const LEGACY_FILES: &[&str] = &[
    ".ethernal-libs-relocated-v100",
    ".ethernal-libs-rebuilt-v099",
    ".ethernal-loader-fresh",
    ".pid",
    ".guardian-detection",
    "bigotes-agent.log",
    "bigotes-nativo.log",
    "minecraft-profile.json",
];

/// Igual que `sanitize_component` de Bigotes: por BYTES (un carácter no ASCII da un `_` por byte),
/// solo `[A-Za-z0-9_-]`, vacío → `_`, máximo 80.
pub(crate) fn sanitize_component(s: &str) -> String {
    let mut out: String = s
        .bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b == b'-' || b == b'_' { b as char } else { '_' })
        .collect();
    if out.is_empty() {
        out.push('_');
    }
    out.truncate(80); // todo es ASCII, así que cortar por bytes es seguro
    out
}

fn root_from(windows: bool, local_appdata: Option<OsString>, home: Option<OsString>) -> Option<PathBuf> {
    let base = if windows { local_appdata } else { home }?;
    if base.is_empty() {
        return None;
    }
    Some(PathBuf::from(base).join(".ethernalclient").join(CACHE_DIR))
}

/// Raíz de la caché de Bigotes. `None` si el entorno no la deja resolver.
pub(crate) fn root() -> Option<PathBuf> {
    root_from(cfg!(windows), std::env::var_os("LOCALAPPDATA"), std::env::var_os("HOME"))
}

/// Carpeta de estado de una instancia. NO la crea (se consulta a menudo, p. ej. para saber si la
/// instancia está corriendo, y no hay que dejar carpetas de instancias que no se tienen).
/// Sin raíz resoluble cae a la carpeta de la propia instancia, como era antes.
pub(crate) fn dir(instance_id: &str) -> PathBuf {
    match root() {
        Some(r) => r.join(sanitize_component(instance_id)),
        None => crate::get_instances_dir().join(instance_id),
    }
}

/// Un archivo de estado de la instancia (sin crear nada).
pub(crate) fn file(instance_id: &str, name: &str) -> PathBuf {
    dir(instance_id).join(name)
}

/// La carpeta de estado, creada. Para quien va a escribir.
pub(crate) fn ensure_dir(instance_id: &str) -> PathBuf {
    let d = dir(instance_id);
    if let Err(e) = fs::create_dir_all(&d) {
        println!("[instance_state] no se pudo crear {}: {}", d.display(), e);
    }
    d
}

/// ¿La instancia conserva el diseño de <=0.9.9 (`libraries/` dentro de la instancia o las cachés de
/// metadatos que filtraban nombres de mods)? Solo entonces hace falta la migración a 0.10.0. Se
/// decide mirando el estado y no un marcador en disco: tras migrar no queda nada de eso y no vuelve
/// a dispararse, y una instancia nueva nunca la hace.
pub(crate) fn libs_migration_needed(instance_path: &Path) -> bool {
    ["libraries", ".mod_names.json", ".sync_manifest.json"]
        .iter()
        .any(|n| instance_path.join(n).exists())
}

/// Limpia lo que versiones anteriores dejaban en la carpeta de la instancia: borra los archivos de
/// `LEGACY_FILES` y MUEVE el perfil de Fabric (es una caché útil sin red) a la carpeta de estado.
/// No hace nada si ambas carpetas coinciden (entorno sin raíz resoluble): sería borrar lo vigente.
pub(crate) fn purge_legacy(instance_path: &Path, state_dir: &Path) {
    if instance_path == state_dir {
        return;
    }
    for name in LEGACY_FILES {
        let _ = fs::remove_file(instance_path.join(name));
    }
    let old = instance_path.join("fabric-profile.json");
    if old.exists() {
        let new = state_dir.join("fabric-profile.json");
        if new.exists() {
            let _ = fs::remove_file(&old); // ya hay uno vigente: el viejo sobra
        } else if fs::rename(&old, &new).is_err() {
            // rename falla entre volúmenes distintos: copiar y borrar
            if fs::copy(&old, &new).is_ok() {
                let _ = fs::remove_file(&old);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Carpeta temporal única por test, borrada al salir.
    struct Tmp(PathBuf);
    impl Tmp {
        fn new(name: &str) -> Self {
            let p = std::env::temp_dir().join(format!("eth-instance-state-{}-{}", std::process::id(), name));
            let _ = fs::remove_dir_all(&p);
            fs::create_dir_all(&p).unwrap();
            Tmp(p)
        }
        fn sub(&self, name: &str) -> PathBuf {
            let p = self.0.join(name);
            fs::create_dir_all(&p).unwrap();
            p
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn touch(dir: &Path, name: &str, content: &str) {
        fs::write(dir.join(name), content).unwrap();
    }

    #[test]
    fn sanitize_coincide_con_el_de_bigotes() {
        assert_eq!(sanitize_component("proyecto-k"), "proyecto-k");
        assert_eq!(sanitize_component("battle_royale-1211"), "battle_royale-1211");
        assert_eq!(sanitize_component("a b/c.d"), "a_b_c_d");
        assert_eq!(sanitize_component(""), "_");
        // por bytes: «ñ» son 2 bytes UTF-8, así que 2 guiones bajos (igual que el `for (char c : s)` de C++)
        assert_eq!(sanitize_component("ñ"), "__");
        assert_eq!(sanitize_component(&"a".repeat(100)).len(), 80);
    }

    #[test]
    fn raiz_usa_localappdata_en_windows_y_home_en_el_resto() {
        let la = Some(OsString::from("C:\\Users\\x\\AppData\\Local"));
        let home = Some(OsString::from("/home/x"));
        let w = root_from(true, la.clone(), home.clone()).unwrap();
        assert!(w.starts_with("C:\\Users\\x\\AppData\\Local"));
        assert!(w.ends_with(Path::new(".ethernalclient").join("guardian-bundle-cache")));
        let u = root_from(false, la, home).unwrap();
        assert!(u.starts_with("/home/x"));
        assert!(u.ends_with(Path::new(".ethernalclient").join("guardian-bundle-cache")));
    }

    #[test]
    fn raiz_vacia_o_ausente_no_se_resuelve() {
        assert!(root_from(true, None, Some(OsString::from("/h"))).is_none());
        assert!(root_from(true, Some(OsString::new()), None).is_none());
        assert!(root_from(false, Some(OsString::from("C:\\x")), None).is_none());
    }

    #[test]
    fn migracion_solo_con_el_diseno_viejo() {
        let t = Tmp::new("mig");
        let inst = t.sub("inst");
        assert!(!libs_migration_needed(&inst), "instancia limpia o nueva: nada que migrar");

        // el marcador viejo NO cuenta: ya no se genera ni se consulta
        touch(&inst, ".ethernal-libs-relocated-v100", "x");
        assert!(!libs_migration_needed(&inst));

        fs::create_dir_all(inst.join("libraries")).unwrap();
        assert!(libs_migration_needed(&inst), "libraries/ dentro de la instancia = diseño <=0.9.9");
        fs::remove_dir_all(inst.join("libraries")).unwrap();
        assert!(!libs_migration_needed(&inst), "tras migrar no vuelve a dispararse");

        touch(&inst, ".mod_names.json", "{}");
        assert!(libs_migration_needed(&inst));
        fs::remove_file(inst.join(".mod_names.json")).unwrap();
        touch(&inst, ".sync_manifest.json", "{}");
        assert!(libs_migration_needed(&inst));
    }

    #[test]
    fn purge_borra_lo_viejo_y_respeta_lo_que_se_queda_en_la_instancia() {
        let t = Tmp::new("purge");
        let inst = t.sub("inst");
        let state = t.sub("state");
        for n in LEGACY_FILES {
            touch(&inst, n, "viejo");
        }
        // lo que SÍ se queda en la carpeta de la instancia
        for n in ["instance_config.json", "launch_terminal.log", "minecraft.log", "options.txt", "usercache.json"] {
            touch(&inst, n, "queda");
        }

        purge_legacy(&inst, &state);

        for n in LEGACY_FILES {
            assert!(!inst.join(n).exists(), "{n} debía borrarse de la instancia");
        }
        for n in ["instance_config.json", "launch_terminal.log", "minecraft.log", "options.txt", "usercache.json"] {
            assert_eq!(fs::read_to_string(inst.join(n)).unwrap(), "queda", "{n} no se debe tocar");
        }
    }

    #[test]
    fn purge_mueve_el_perfil_de_fabric_sin_pisar_uno_vigente() {
        let t = Tmp::new("perfil");
        let inst = t.sub("inst");
        let state = t.sub("state");

        // sin perfil nuevo: se mueve
        touch(&inst, "fabric-profile.json", "viejo");
        purge_legacy(&inst, &state);
        assert!(!inst.join("fabric-profile.json").exists());
        assert_eq!(fs::read_to_string(state.join("fabric-profile.json")).unwrap(), "viejo");

        // con perfil nuevo ya presente: gana el nuevo y el viejo se borra
        touch(&state, "fabric-profile.json", "nuevo");
        touch(&inst, "fabric-profile.json", "viejo-otra-vez");
        purge_legacy(&inst, &state);
        assert!(!inst.join("fabric-profile.json").exists());
        assert_eq!(fs::read_to_string(state.join("fabric-profile.json")).unwrap(), "nuevo");
    }

    #[test]
    fn purge_no_hace_nada_si_la_carpeta_de_estado_es_la_de_la_instancia() {
        let t = Tmp::new("misma");
        let inst = t.sub("inst");
        touch(&inst, ".pid", "123");
        touch(&inst, "fabric-profile.json", "vigente");
        purge_legacy(&inst, &inst);
        assert_eq!(fs::read_to_string(inst.join(".pid")).unwrap(), "123");
        assert_eq!(fs::read_to_string(inst.join("fabric-profile.json")).unwrap(), "vigente");
    }

    #[test]
    fn purge_con_la_instancia_sin_nada_no_falla() {
        let t = Tmp::new("vacia");
        purge_legacy(&t.sub("inst"), &t.sub("state"));
    }
}
