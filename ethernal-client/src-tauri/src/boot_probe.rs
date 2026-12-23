//! ¿El arranque anterior NO llegó a pintar, o simplemente se cerró enseguida?
//!
//! Un arranque que muere en pantalla gris o negra deja lo mismo que uno que el usuario cierra a los dos segundos: la
//! marca «pendiente» sin borrar. Contarlos igual convertía cualquier par de cierres rápidos (probar el launcher,
//! abrirlo por error) en un «este equipo no sabe pintar con la GPU» PERMANENTE: se fijaba el modo CPU y se apagaba el
//! tema Glass sin que el usuario se enterara (visto en el panel «Gráficos»: un equipo con NVIDIA, que otro usuario
//! con la misma gama pinta bien con GPU, quedó en CPU por esto).
//!
//! Aquí se mide cuánto vivió el arranque: mientras no pinta, un hilo anota cada pocos segundos que sigue vivo. El
//! siguiente arranque solo da el anterior por fallido si estuvo vivo `MIN_ALIVE_SECS` sin pintar; una pantalla negra
//! se queda ahí mirando al usuario mucho más tiempo que eso. Lo usan `graphics_state` (decide GPU o CPU) y
//! `graphics_report` (informe al panel). Funciona en los tres sistemas.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

/// Un arranque vivo menos de esto sin pintar se considera un cierre rápido, no un fallo gráfico.
pub const MIN_ALIVE_SECS: u64 = 15;
const HEARTBEAT_SECS: u64 = 5;

#[derive(Serialize, Deserialize, Default)]
struct Probe {
    /// El arranque todavía no ha pintado.
    #[serde(default)]
    pending: bool,
    #[serde(default)]
    boot_at: u64,
    /// Última vez que ese arranque dio señales de vida.
    #[serde(default)]
    alive_at: u64,
}

static PREV_FAILED: AtomicBool = AtomicBool::new(false);
static PAINTED: AtomicBool = AtomicBool::new(false);

/// Lógica pura: ¿cuenta el arranque anterior como fallo gráfico?
pub fn is_real_failure(pending: bool, boot_at: u64, alive_at: u64) -> bool {
    pending && alive_at.saturating_sub(boot_at) >= MIN_ALIVE_SECS
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn path() -> Option<PathBuf> {
    dirs::data_local_dir().map(|d| d.join("ethernalclient").join("boot-probe.json"))
}

fn load() -> Probe {
    path()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save(probe: &Probe) {
    let Some(p) = path() else { return };
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(bytes) = serde_json::to_vec(probe) {
        let _ = std::fs::write(p, bytes);
    }
}

/// Se llama UNA vez al arrancar, antes de decidir cómo pintar. Evalúa el arranque anterior y marca este.
pub fn begin() {
    let prev = load();
    PREV_FAILED.store(is_real_failure(prev.pending, prev.boot_at, prev.alive_at), Ordering::SeqCst);
    let t = now();
    save(&Probe { pending: true, boot_at: t, alive_at: t });
    std::thread::Builder::new()
        .name("boot-probe".into())
        .spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_secs(HEARTBEAT_SECS));
            if PAINTED.load(Ordering::SeqCst) {
                break;
            }
            save(&Probe { pending: true, boot_at: t, alive_at: now() });
        })
        .ok();
}

/// ¿El arranque anterior se quedó sin pintar estando vivo? (solo vale después de `begin`)
pub fn prev_failed() -> bool {
    PREV_FAILED.load(Ordering::SeqCst)
}

/// El frontend pintó: este arranque está bien.
pub fn mark_painted() {
    if PAINTED.swap(true, Ordering::SeqCst) {
        return;
    }
    save(&Probe { pending: false, boot_at: 0, alive_at: 0 });
}

/// El frontend arrancó pero la ventana está vacía (`paint_probe`): se anota como fallo, así el próximo arranque lo
/// cuenta e informa al panel igual que una pantalla negra de las de siempre.
#[cfg(target_os = "linux")]
pub fn mark_blank() {
    PAINTED.store(true, Ordering::SeqCst); // que el hilo de latidos no pise esta marca
    let t = now();
    save(&Probe { pending: true, boot_at: t.saturating_sub(MIN_ALIVE_SECS), alive_at: t });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_cierre_rapido_no_es_un_fallo() {
        assert!(!is_real_failure(true, 1000, 1002)); // vivo 2 s
        assert!(!is_real_failure(true, 1000, 1014)); // 14 s: aún por debajo
    }

    #[test]
    fn vivo_el_tiempo_minimo_sin_pintar_si_es_un_fallo() {
        assert!(is_real_failure(true, 1000, 1015));
        assert!(is_real_failure(true, 1000, 1300));
    }

    #[test]
    fn si_pinto_nunca_es_un_fallo() {
        assert!(!is_real_failure(false, 1000, 1300));
    }

    #[test]
    fn marcas_raras_no_fallan() {
        assert!(!is_real_failure(true, 0, 0)); // fichero vacío o de una versión sin hilo
        assert!(!is_real_failure(true, 2000, 1000)); // reloj que fue hacia atrás
    }
}
