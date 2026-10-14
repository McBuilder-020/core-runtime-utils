//! Memoria de si el launcher consiguió pintar, para elegir GPU o CPU sin adivinar.
//!
//! ## El problema
//!
//! En Linux, el compositing acelerado de webkit2gtk hace un handshake EGL/GLX al
//! arrancar. En algunas combinaciones de driver ese handshake falla en silencio y
//! el WebView no rasteriza: **el launcher arranca en pantalla negra** (v0.9.20).
//!
//! El parche de entonces fue apagar el compositing a todo el mundo, y en la 0.9.23
//! se limitó a una heurística (Xwayland, NVIDIA, VM, container). El problema de la
//! heurística es que Xwayland es HOY casi todo el Linux de escritorio —GNOME y KDE
//! sobre Wayland—, así que la mayoría acaba pintando por CPU con cairo sin
//! necesitarlo, y ahí cualquier cosa que se mueva (un banner en vídeo, un GIF, el
//! blur que va encima) pasa de gratis a fundir el equipo.
//!
//! ## Lo que hace este módulo
//!
//! En vez de adivinar por el entorno, se mide el resultado:
//!
//! 1. Al arrancar se marca `pending_boot = true` en disco.
//! 2. Cuando el frontend pinta su primer fotograma llama a `ui_ready`, que lo
//!    borra. Si el launcher se ve, esa llamada llega siempre.
//! 3. Si al arrancar encontramos el `pending_boot` del arranque ANTERIOR sin
//!    borrar, es que aquella vez no llegó a pintar. Se cuenta el fallo, y a los
//!    dos seguidos se pasa a CPU compositing de forma permanente.
//!
//! Dos fallos y no uno porque cerrar el launcher en el primer segundo (o un
//! apagón) también deja el `pending_boot` puesto, y eso no es una pantalla negra.
//!
//! Resultado: quien tiene GPU que funciona —la mayoría— la usa; quien de verdad
//! tiene el bug lo arregla solo, con un reinicio de por medio en vez de un ticket.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Fallos de arranque seguidos antes de rendirse y pintar por CPU.
const FAILED_BOOTS_BEFORE_CPU: u32 = 2;

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
pub struct GraphicsState {
    /// Este arranque todavía no ha pintado. Si sigue puesto en el siguiente
    /// arranque, aquel murió sin enseñar nada.
    #[serde(default)]
    pub pending_boot: bool,
    /// Arranques seguidos que no llegaron a pintar.
    #[serde(default)]
    pub failed_gpu_boots: u32,
    /// Decisión ya tomada: este equipo pinta por CPU y no se vuelve a intentar.
    #[serde(default)]
    pub force_cpu: bool,
}

fn state_path() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))?;
    let dir = base.join("ethernalclient");
    let _ = std::fs::create_dir_all(&dir);
    Some(dir.join("graphics.json"))
}

pub fn load() -> GraphicsState {
    state_path()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Guarda best-effort: si el disco está lleno o no hay permisos, el launcher
/// sigue arrancando (como mucho pierde la memoria del intento anterior).
pub fn save(state: &GraphicsState) {
    if let Some(p) = state_path() {
        if let Ok(json) = serde_json::to_string_pretty(state) {
            let _ = std::fs::write(p, json);
        }
    }
}

/// Se llama al arrancar, ANTES de crear la ventana.
///
/// Devuelve true si toca pintar por CPU porque los intentos anteriores no
/// llegaron a enseñar nada.
pub fn begin_boot() -> bool {
    let mut state = load();

    if state.pending_boot {
        // El arranque anterior nunca llamó a ui_ready: no pintó.
        state.failed_gpu_boots += 1;
        if state.failed_gpu_boots >= FAILED_BOOTS_BEFORE_CPU && !state.force_cpu {
            state.force_cpu = true;
            crate::linux_debug::log(&format!(
                "[graphics] {} arranques seguidos sin pintar → se fija compositing por CPU",
                state.failed_gpu_boots
            ));
        } else if !state.force_cpu {
            crate::linux_debug::log(&format!(
                "[graphics] el arranque anterior no llegó a pintar ({}/{})",
                state.failed_gpu_boots, FAILED_BOOTS_BEFORE_CPU
            ));
        }
    }

    state.pending_boot = true;
    save(&state);
    state.force_cpu
}

/// El frontend ya pintó: se limpia la marca y se olvidan los fallos.
pub fn mark_ui_ready() {
    let mut state = load();
    if !state.pending_boot && state.failed_gpu_boots == 0 {
        return; // ya estaba limpio, no reescribimos el archivo en cada render
    }
    state.pending_boot = false;
    state.failed_gpu_boots = 0;
    save(&state);
}

/// Vuelve a intentar la GPU (para un botón de "restablecer" en ajustes).
pub fn reset() {
    save(&GraphicsState::default());
}
