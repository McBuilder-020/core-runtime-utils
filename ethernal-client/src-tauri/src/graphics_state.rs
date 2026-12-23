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
//!    borra. Si el launcher se ve, esa llamada llega siempre. Al revés NO vale:
//!    puede llegar con la ventana en negro, así que `paint_probe` lee después los
//!    píxeles de la ventana. Si no hay nada, se fija CPU sin esperar a un segundo
//!    fallo (`mark_blank`): ahí no hay duda que resolver.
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

/// Pasado este tiempo en modo CPU se vuelve a probar la GPU UNA vez (drivers nuevos, el fallo ya no existe, o el modo
/// CPU se fijó por error). 30 días: un equipo que de verdad no puede pintar con GPU pierde una vez al mes un arranque.
const RETRY_GPU_AFTER_SECS: u64 = 30 * 24 * 3600;

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
pub struct GraphicsState {
    /// Este arranque todavía no ha pintado. Se sigue escribiendo porque lo leen las pruebas de humo del CI y soporte;
    /// la decisión de si el anterior falló ya no sale de aquí sino de `boot_probe`, que distingue un fallo de un cierre rápido.
    #[serde(default)]
    pub pending_boot: bool,
    /// Arranques seguidos que no llegaron a pintar.
    #[serde(default)]
    pub failed_gpu_boots: u32,
    /// Decisión ya tomada: este equipo pinta por CPU (se reintenta la GPU cada `RETRY_GPU_AFTER_SECS`).
    #[serde(default)]
    pub force_cpu: bool,
    /// Cuándo se fijó el modo CPU (segundos Unix). 0 = estado de una versión anterior, que no lo guardaba.
    #[serde(default)]
    pub forced_at: u64,
    /// Esta es la prueba de la GPU tras un periodo en CPU: un único fallo basta para volver a CPU.
    #[serde(default)]
    pub probation: bool,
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

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// ¿Toca probar otra vez la GPU en un equipo fijado en CPU? `forced_at == 0` (estado de una versión que no lo
/// guardaba) cuenta como «hace mucho»: así se recupera una vez el equipo que quedó en CPU por un falso positivo.
fn retry_due(forced_at: u64, now: u64) -> bool {
    forced_at == 0 || now.saturating_sub(forced_at) >= RETRY_GPU_AFTER_SECS
}

/// Aplica el resultado del arranque anterior al estado. Lógica pura (sin disco) para poder probarla.
/// `prev_failed`: el anterior estuvo vivo sin pintar (ver `boot_probe`). Devuelve el mensaje de registro, si procede.
fn apply_boot(state: &mut GraphicsState, prev_failed: bool, now: u64) -> Option<String> {
    let mut log = None;
    if state.force_cpu && retry_due(state.forced_at, now) {
        state.force_cpu = false;
        state.failed_gpu_boots = 0;
        state.probation = true;
        log = Some("[graphics] se vuelve a probar la GPU (una sola oportunidad)".to_string());
    }
    if prev_failed {
        state.failed_gpu_boots += 1;
        let limit = if state.probation { 1 } else { FAILED_BOOTS_BEFORE_CPU };
        if state.failed_gpu_boots >= limit && !state.force_cpu {
            state.force_cpu = true;
            state.forced_at = now;
            state.probation = false;
            log = Some(format!(
                "[graphics] {} arranques seguidos sin pintar → se fija compositing por CPU",
                state.failed_gpu_boots
            ));
        } else if !state.force_cpu {
            log = Some(format!(
                "[graphics] el arranque anterior no llegó a pintar ({}/{})",
                state.failed_gpu_boots, limit
            ));
        }
    }
    log
}

/// Se llama al arrancar, ANTES de crear la ventana (y después de `boot_probe::begin`).
///
/// Devuelve true si toca pintar por CPU porque los intentos anteriores no
/// llegaron a enseñar nada.
pub fn begin_boot() -> bool {
    let mut state = load();
    if let Some(msg) = apply_boot(&mut state, crate::boot_probe::prev_failed(), now_secs()) {
        crate::linux_debug::log(&msg);
    }
    state.pending_boot = true;
    save(&state);
    state.force_cpu
}

/// El frontend arrancó: se limpia la marca y se olvidan los fallos. NO da por superada la prueba de la GPU
/// (`probation`): eso solo lo hace `mark_paint_verified`, que ha visto los píxeles.
pub fn mark_ui_ready() {
    let mut state = load();
    if !state.pending_boot && state.failed_gpu_boots == 0 {
        return; // ya estaba limpio, no reescribimos el archivo en cada render
    }
    state.pending_boot = false;
    state.failed_gpu_boots = 0;
    save(&state);
}

/// `paint_probe` vio los píxeles en la ventana: la GPU funciona en este equipo.
pub fn mark_paint_verified() {
    let mut state = load();
    if state.probation {
        state.probation = false;
        save(&state);
    }
}

/// `paint_probe` leyó la ventana y no hay nada pintado: los próximos arranques van por CPU.
pub fn mark_blank() {
    let mut state = load();
    apply_blank(&mut state, now_secs());
    save(&state);
}

fn apply_blank(state: &mut GraphicsState, now: u64) {
    state.pending_boot = false;
    state.failed_gpu_boots += 1;
    state.force_cpu = true;
    state.forced_at = now;
    state.probation = false;
}

/// Vuelve a intentar la GPU (para un botón de "restablecer" en ajustes).
pub fn reset() {
    save(&GraphicsState::default());
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: u64 = 24 * 3600;

    #[test]
    fn dos_fallos_reales_fijan_cpu_y_uno_solo_no() {
        let mut s = GraphicsState::default();
        apply_boot(&mut s, true, 1000);
        assert!(!s.force_cpu && s.failed_gpu_boots == 1);
        apply_boot(&mut s, true, 2000);
        assert!(s.force_cpu && s.forced_at == 2000);
    }

    #[test]
    fn un_arranque_que_no_fallo_no_suma() {
        let mut s = GraphicsState::default();
        apply_boot(&mut s, false, 1000);
        assert!(!s.force_cpu && s.failed_gpu_boots == 0);
    }

    #[test]
    fn el_estado_antiguo_sin_fecha_reintenta_la_gpu_una_vez() {
        // Equipo que quedó en CPU con una versión que no guardaba forced_at (el falso positivo del panel).
        let mut s = GraphicsState { force_cpu: true, failed_gpu_boots: 0, ..Default::default() };
        let log = apply_boot(&mut s, false, 50 * DAY);
        assert!(!s.force_cpu && s.probation);
        assert!(log.is_some());
    }

    #[test]
    fn no_se_reintenta_antes_de_tiempo() {
        let mut s = GraphicsState { force_cpu: true, forced_at: 10 * DAY, ..Default::default() };
        apply_boot(&mut s, false, 10 * DAY + 29 * DAY);
        assert!(s.force_cpu && !s.probation);
        apply_boot(&mut s, false, 10 * DAY + 30 * DAY);
        assert!(!s.force_cpu && s.probation);
    }

    #[test]
    fn en_la_prueba_basta_un_fallo_para_volver_a_cpu() {
        let mut s = GraphicsState { force_cpu: true, forced_at: 0, ..Default::default() };
        apply_boot(&mut s, false, 100 * DAY); // arranca la prueba
        assert!(s.probation && !s.force_cpu);
        apply_boot(&mut s, true, 101 * DAY); // la prueba no pintó
        assert!(s.force_cpu && !s.probation && s.forced_at == 101 * DAY);
    }

    #[test]
    fn si_la_prueba_pinta_la_gpu_se_queda() {
        let mut s = GraphicsState { force_cpu: true, forced_at: 0, ..Default::default() };
        apply_boot(&mut s, false, 100 * DAY);
        assert!(s.probation);
        // mark_ui_ready limpia probation (lo hace con el disco; aquí se comprueba el efecto sobre el estado)
        s.pending_boot = false;
        s.failed_gpu_boots = 0;
        s.probation = false;
        apply_boot(&mut s, false, 101 * DAY);
        assert!(!s.force_cpu && !s.probation);
    }

    #[test]
    fn ventana_vacia_fija_cpu_a_la_primera_y_se_mantiene() {
        let mut s = GraphicsState::default();
        apply_blank(&mut s, 50 * DAY);
        assert!(s.force_cpu && !s.probation && s.forced_at == 50 * DAY);
        // El siguiente arranque ve el fallo anotado por boot_probe: sigue en CPU, sin reintentar la GPU todavía.
        apply_boot(&mut s, true, 50 * DAY + 60);
        assert!(s.force_cpu && !s.probation && s.forced_at == 50 * DAY);
    }
}
