// Bridge launcher ↔ mod de capes.
//
// El launcher escribe el estado actual del usuario (cape equipada + apiBaseUrl)
// a `~/.ethernalclient/capes-state.json` (path absoluto, no per-instance).
// El mod Fabric lo lee al startup y cuando cambia (file watcher) para reemplazar
// la cape del jugador con la textura del API.
//
// El mod localiza el path via:
//   1. Env var ETHERNAL_CAPES_STATE (seteada por el launcher al spawn de Java)
//   2. Fallback: resolver el mismo path por convención (~/.ethernalclient/capes-state.json)
//
// La env var es la fuente preferida porque sobrevive a una eventual relocación
// del config dir y permite override en dev.
use std::env;
use std::fs;
use std::path::PathBuf;
use serde_json::Value;

pub fn capes_state_dir() -> PathBuf {
    let mut dir = if cfg!(target_os = "windows") {
        let appdata = env::var("APPDATA").unwrap_or_default();
        PathBuf::from(appdata)
    } else if cfg!(target_os = "macos") {
        let home = env::var("HOME").unwrap_or_default();
        let mut p = PathBuf::from(home);
        p.push("Library");
        p.push("Application Support");
        p
    } else {
        let home = env::var("HOME").unwrap_or_default();
        PathBuf::from(home)
    };
    dir.push(".ethernalclient");
    dir
}

pub fn capes_state_path() -> PathBuf {
    let mut p = capes_state_dir();
    p.push("capes-state.json");
    p
}

#[tauri::command]
pub fn write_capes_state(state: Value) -> Result<String, String> {
    let path = capes_state_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("crear dir: {e}"))?;
    }
    // Escritura atómica: tmp + rename. Evita que el mod lea un JSON a medio escribir.
    let tmp = path.with_extension("json.tmp");
    let body = serde_json::to_string_pretty(&state).map_err(|e| format!("serializar: {e}"))?;
    fs::write(&tmp, body).map_err(|e| format!("escribir tmp: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("rename: {e}"))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn read_capes_state() -> Result<Option<Value>, String> {
    let path = capes_state_path();
    if !path.exists() {
        return Ok(None);
    }
    let body = fs::read_to_string(&path).map_err(|e| format!("leer: {e}"))?;
    let v: Value = serde_json::from_str(&body).map_err(|e| format!("parsear: {e}"))?;
    Ok(Some(v))
}

#[tauri::command]
pub fn get_capes_state_path() -> Result<String, String> {
    Ok(capes_state_path().to_string_lossy().to_string())
}
