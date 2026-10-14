//! Espera a que el Bigotes esté listo, con un plazo de INACTIVIDAD en lugar de un plazo total fijo.
//!
//! Antes el launcher daba 90 s en total desde el arranque del Bigotes hasta su token READY. Esos 90 s cubren el POST /auth, la
//! descarga del bundle de mods (~540 MB, hasta 1,8 GB), su escritura en la caché y la verificación del HMAC. Con menos de unos
//! 60 Mbit/s efectivos la primera descarga no cabía: el launcher mataba al Bigotes a mitad, no quedaba nada en caché, y se
//! repetía en cada arranque, cayendo siempre al respaldo en claro.
//!
//! Ahora el Bigotes escribe por stdout `BIGOTES_PHASE <fase>` y `BIGOTES_PROGRESS bytes=<n> total=<m>`; cada línea renueva el
//! plazo. Solo se aborta si pasan `idle` sin NINGUNA señal (colgado o sin red), si se alcanza un tope absoluto muy generoso o
//! si el usuario cancela el lanzamiento. Un Bigotes antiguo, que no emite estas líneas, se comporta como antes.
//!
//! Solo depende de `std`, sin nada de Tauri, para probarlo aparte en cualquier sistema.

use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

/// Lo que el hilo lector de stdout del Bigotes le cuenta al launcher.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BigotesEvent {
    /// La línea READY completa.
    Ready(String),
    /// Descarga del bundle en curso. `total` es 0 si el servidor no lo dijo.
    Progress { bytes: u64, total: u64 },
    /// Cambio de fase: `auth`, `server-prepare`, `download`, `cache-read`, `cache`, `verify` o `cache-invalid`.
    Phase(String),
    /// El proceso terminó o su stdout falló antes de estar listo.
    Failed(String),
}

/// Cómo terminó la espera.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WaitOutcome {
    Ready(String),
    Failed(String),
    /// Pasó el plazo de inactividad sin ninguna señal.
    IdleTimeout(Duration),
    /// Se alcanzó el tope absoluto aunque seguían llegando señales.
    CapReached(Duration),
    /// El usuario canceló el lanzamiento.
    Aborted,
    /// El hilo lector terminó sin enviar nada más (no debería ocurrir: siempre manda `Failed` al acabar).
    Disconnected,
}

#[derive(Debug, Clone, Copy)]
pub struct WaitConfig {
    /// Tiempo máximo sin ninguna señal del Bigotes.
    pub idle: Duration,
    /// Tope absoluto, para no esperar para siempre a un Bigotes que da señales pero no avanza.
    pub hard_cap: Duration,
    /// Cada cuánto se comprueba la cancelación del usuario mientras no llega nada.
    pub poll: Duration,
}

impl WaitConfig {
    /// Valores de producción: 90 s de inactividad (los de siempre), 4 h de tope, cancelación cada 200 ms.
    ///
    /// El tope es solo una red de seguridad contra un Bigotes que da señales pero no avanza. Es largo a propósito: la caché solo
    /// se escribe con el bundle COMPLETO, así que cortar una descarga lenta pero sana tira todo lo bajado y el siguiente arranque
    /// empieza de cero. Con 1 h, un bundle de 1,8 GB (instancia grande) no cabía por debajo de unos 4 Mbit/s; con 4 h, por
    /// debajo de 1 Mbit/s, y mientras tanto el jugador ve el avance y puede cancelar.
    pub const fn production() -> Self {
        Self {
            idle: Duration::from_secs(90),
            hard_cap: Duration::from_secs(4 * 60 * 60),
            poll: Duration::from_millis(200),
        }
    }
}

/// Interpreta UNA línea de stdout del Bigotes. `ready_tokens` son los prefijos que cuentan como «listo»
/// (`BIGOTES_READY` y el histórico `GUARDIAN_READY`). Devuelve `None` para cualquier otra línea.
pub fn parse_line(line: &str, ready_tokens: &[&str]) -> Option<BigotesEvent> {
    let line = line.trim_end();
    if ready_tokens.iter().any(|t| line.starts_with(t)) {
        return Some(BigotesEvent::Ready(line.to_string()));
    }
    if let Some(rest) = line.strip_prefix("BIGOTES_PROGRESS ") {
        let mut bytes = None;
        let mut total = 0u64;
        for part in rest.split_whitespace() {
            if let Some(v) = part.strip_prefix("bytes=") {
                bytes = v.parse::<u64>().ok();
            } else if let Some(v) = part.strip_prefix("total=") {
                total = v.parse::<u64>().unwrap_or(0);
            }
        }
        return bytes.map(|bytes| BigotesEvent::Progress { bytes, total });
    }
    if let Some(rest) = line.strip_prefix("BIGOTES_PHASE ") {
        let name = rest.trim();
        if !name.is_empty() {
            return Some(BigotesEvent::Phase(name.to_string()));
        }
    }
    None
}

/// Espera el READY. `on_event` se llama con cada `Progress` y `Phase` (para el log y la interfaz); `should_abort` se
/// consulta cada `cfg.poll` y antes de cada espera.
pub fn wait_for_ready(
    rx: &Receiver<BigotesEvent>,
    cfg: &WaitConfig,
    mut on_event: impl FnMut(&BigotesEvent),
    mut should_abort: impl FnMut() -> bool,
) -> WaitOutcome {
    let start = Instant::now();
    let mut deadline = start + cfg.idle;
    loop {
        if should_abort() {
            return WaitOutcome::Aborted;
        }
        let now = Instant::now();
        let cap_at = start + cfg.hard_cap;
        if now >= cap_at {
            return WaitOutcome::CapReached(cfg.hard_cap);
        }
        if now >= deadline {
            return WaitOutcome::IdleTimeout(cfg.idle);
        }
        let wait = (deadline - now).min(cap_at - now).min(cfg.poll);
        match rx.recv_timeout(wait) {
            Ok(BigotesEvent::Ready(line)) => return WaitOutcome::Ready(line),
            Ok(BigotesEvent::Failed(e)) => return WaitOutcome::Failed(e),
            Ok(ev) => {
                // Progress o Phase: señal de vida, se renueva el plazo de inactividad.
                deadline = Instant::now() + cfg.idle;
                on_event(&ev);
            }
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => return WaitOutcome::Disconnected,
        }
    }
}

/// Texto para la interfaz («Preparando los mods…»), o `None` si el evento no merece un mensaje.
pub fn status_text(ev: &BigotesEvent) -> Option<String> {
    match ev {
        BigotesEvent::Phase(p) => match p.as_str() {
            "auth" => Some("Conectando con el servidor de mods...".to_string()),
            "server-prepare" => Some("El servidor está preparando los mods nuevos, esto puede tardar unos minutos...".to_string()),
            "download" => Some("Descargando los mods protegidos...".to_string()),
            "cache" => Some("Guardando los mods en la caché local...".to_string()),
            "cache-read" => Some("Leyendo los mods de la caché local...".to_string()),
            "cache-invalid" => Some("La caché local estaba dañada: se descarga de nuevo...".to_string()),
            "verify" => Some("Verificando los mods...".to_string()),
            _ => None,
        },
        BigotesEvent::Progress { bytes, total } => {
            let mb = |b: u64| b / (1024 * 1024);
            if *total > 0 {
                let pct = (*bytes as f64 / *total as f64 * 100.0).clamp(0.0, 100.0);
                Some(format!("Descargando los mods protegidos... {:.0}% ({} de {} MB)", pct, mb(*bytes), mb(*total)))
            } else {
                Some(format!("Descargando los mods protegidos... {} MB", mb(*bytes)))
            }
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::thread;

    const READY: [&str; 2] = ["BIGOTES_READY", "GUARDIAN_READY"];

    fn cfg(idle_ms: u64, cap_ms: u64) -> WaitConfig {
        WaitConfig { idle: Duration::from_millis(idle_ms), hard_cap: Duration::from_millis(cap_ms), poll: Duration::from_millis(10) }
    }

    #[test]
    fn parsea_las_lineas_del_protocolo() {
        assert_eq!(parse_line("BIGOTES_READY pipe=/x/y.sock", &READY), Some(BigotesEvent::Ready("BIGOTES_READY pipe=/x/y.sock".into())));
        assert_eq!(parse_line("GUARDIAN_READY pipe=abc", &READY), Some(BigotesEvent::Ready("GUARDIAN_READY pipe=abc".into())));
        assert_eq!(parse_line("BIGOTES_PROGRESS bytes=1048576 total=534000000", &READY), Some(BigotesEvent::Progress { bytes: 1048576, total: 534000000 }));
        assert_eq!(parse_line("BIGOTES_PROGRESS bytes=500 total=0\r", &READY), Some(BigotesEvent::Progress { bytes: 500, total: 0 }), "con CRLF de Windows");
        assert_eq!(parse_line("BIGOTES_PROGRESS total=9 bytes=3", &READY), Some(BigotesEvent::Progress { bytes: 3, total: 9 }), "el orden no importa");
        assert_eq!(parse_line("BIGOTES_PHASE download", &READY), Some(BigotesEvent::Phase("download".into())));
    }

    #[test]
    fn ignora_lo_que_no_es_del_protocolo() {
        assert_eq!(parse_line("", &READY), None);
        assert_eq!(parse_line("[bigote/info] algo", &READY), None);
        assert_eq!(parse_line("BIGOTES_PROGRESS", &READY), None);
        assert_eq!(parse_line("BIGOTES_PROGRESS bytes=abc total=1", &READY), None, "bytes ilegible");
        assert_eq!(parse_line("BIGOTES_PROGRESS total=1", &READY), None, "sin bytes");
        assert_eq!(parse_line("BIGOTES_PHASE   ", &READY), None);
        assert_eq!(parse_line("xBIGOTES_PHASE auth", &READY), None, "debe empezar la línea");
    }

    #[test]
    fn una_linea_de_progreso_no_se_confunde_con_ready() {
        // BIGOTES_PROGRESS empieza por BIGOTES_ pero no por BIGOTES_READY.
        assert!(!matches!(parse_line("BIGOTES_PROGRESS bytes=1 total=2", &READY), Some(BigotesEvent::Ready(_))));
    }

    #[test]
    fn ready_inmediato() {
        let (tx, rx) = mpsc::channel();
        tx.send(BigotesEvent::Ready("BIGOTES_READY pipe=a".into())).unwrap();
        assert_eq!(wait_for_ready(&rx, &cfg(300, 2000), |_| {}, || false), WaitOutcome::Ready("BIGOTES_READY pipe=a".into()));
    }

    #[test]
    fn el_progreso_renueva_el_plazo_aunque_el_total_supere_la_inactividad() {
        // Inactividad de 1500 ms, pero llegan señales cada 100 ms durante ~2 s: tiene que llegar al READY.
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            for i in 0..20u64 {
                thread::sleep(Duration::from_millis(100));
                tx.send(BigotesEvent::Progress { bytes: i * 10, total: 200 }).unwrap();
            }
            tx.send(BigotesEvent::Ready("BIGOTES_READY pipe=a".into())).unwrap();
        });
        let mut vistos = 0;
        let t0 = Instant::now();
        let out = wait_for_ready(&rx, &cfg(1500, 30_000), |_| vistos += 1, || false);
        assert_eq!(out, WaitOutcome::Ready("BIGOTES_READY pipe=a".into()));
        assert!(t0.elapsed() > Duration::from_millis(1500), "la espera total superó la inactividad de 1500 ms");
        assert_eq!(vistos, 20);
    }

    #[test]
    fn sin_senales_vence_la_inactividad() {
        let (_tx, rx) = mpsc::channel::<BigotesEvent>();
        let t0 = Instant::now();
        let out = wait_for_ready(&rx, &cfg(200, 5000), |_| {}, || false);
        assert_eq!(out, WaitOutcome::IdleTimeout(Duration::from_millis(200)));
        let e = t0.elapsed();
        assert!(e >= Duration::from_millis(190) && e < Duration::from_secs(4), "{e:?}");
    }

    #[test]
    fn senales_que_cesan_vencen_tras_la_ultima() {
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            for _ in 0..5 {
                thread::sleep(Duration::from_millis(50));
                tx.send(BigotesEvent::Phase("download".into())).unwrap();
            }
            thread::sleep(Duration::from_secs(5)); // se «cuelga» y mantiene el canal abierto
            drop(tx);
        });
        let t0 = Instant::now();
        let out = wait_for_ready(&rx, &cfg(300, 10_000), |_| {}, || false);
        assert_eq!(out, WaitOutcome::IdleTimeout(Duration::from_millis(300)));
        let e = t0.elapsed();
        assert!(e >= Duration::from_millis(500) && e < Duration::from_millis(4500), "250 ms de señales + 300 ms de inactividad: {e:?}");
    }

    #[test]
    fn el_tope_absoluto_corta_aunque_sigan_llegando_senales() {
        let (tx, rx) = mpsc::channel();
        let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let stop2 = stop.clone();
        let h = thread::spawn(move || {
            while !stop2.load(std::sync::atomic::Ordering::SeqCst) {
                if tx.send(BigotesEvent::Progress { bytes: 1, total: 100 }).is_err() { break; }
                thread::sleep(Duration::from_millis(20));
            }
        });
        let t0 = Instant::now();
        let out = wait_for_ready(&rx, &cfg(3000, 600), |_| {}, || false);
        stop.store(true, std::sync::atomic::Ordering::SeqCst);
        h.join().unwrap();
        assert_eq!(out, WaitOutcome::CapReached(Duration::from_millis(600)));
        let e = t0.elapsed();
        assert!(e >= Duration::from_millis(580) && e < Duration::from_secs(5), "{e:?}");
    }

    #[test]
    fn un_fallo_del_proceso_termina_enseguida() {
        let (tx, rx) = mpsc::channel();
        tx.send(BigotesEvent::Phase("auth".into())).unwrap();
        tx.send(BigotesEvent::Failed("EOF antes del token READY".into())).unwrap();
        assert_eq!(wait_for_ready(&rx, &cfg(5000, 10_000), |_| {}, || false), WaitOutcome::Failed("EOF antes del token READY".into()));
    }

    #[test]
    fn el_canal_cerrado_se_detecta() {
        let (tx, rx) = mpsc::channel::<BigotesEvent>();
        drop(tx);
        assert_eq!(wait_for_ready(&rx, &cfg(5000, 10_000), |_| {}, || false), WaitOutcome::Disconnected);
    }

    #[test]
    fn la_cancelacion_del_usuario_corta_sin_esperar_al_plazo() {
        let (_tx, rx) = mpsc::channel::<BigotesEvent>();
        let t0 = Instant::now();
        let mut n = 0;
        let out = wait_for_ready(&rx, &cfg(60_000, 120_000), |_| {}, || { n += 1; n > 5 });
        assert_eq!(out, WaitOutcome::Aborted);
        assert!(t0.elapsed() < Duration::from_secs(3), "{:?}", t0.elapsed());
    }

    #[test]
    fn un_bigotes_antiguo_sin_progreso_se_comporta_como_antes() {
        // Sin ninguna línea de progreso solo cuenta la inactividad desde el arranque: igual que el plazo fijo anterior.
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(100));
            tx.send(BigotesEvent::Ready("GUARDIAN_READY pipe=a".into())).unwrap();
        });
        assert_eq!(wait_for_ready(&rx, &cfg(500, 5000), |_| {}, || false), WaitOutcome::Ready("GUARDIAN_READY pipe=a".into()));
    }

    #[test]
    fn textos_para_la_interfaz() {
        assert_eq!(status_text(&BigotesEvent::Phase("verify".into())).unwrap(), "Verificando los mods...");
        assert_eq!(status_text(&BigotesEvent::Phase("cache-read".into())).unwrap(), "Leyendo los mods de la caché local...");
        assert_eq!(
            status_text(&BigotesEvent::Phase("server-prepare".into())).unwrap(),
            "El servidor está preparando los mods nuevos, esto puede tardar unos minutos..."
        );
        assert_eq!(status_text(&BigotesEvent::Phase("cache-invalid".into())).unwrap(), "La caché local estaba dañada: se descarga de nuevo...");
        assert_eq!(status_text(&BigotesEvent::Phase("rara".into())), None);
        assert_eq!(
            status_text(&BigotesEvent::Progress { bytes: 190 * 1024 * 1024, total: 540 * 1024 * 1024 }).unwrap(),
            "Descargando los mods protegidos... 35% (190 de 540 MB)"
        );
        assert_eq!(status_text(&BigotesEvent::Progress { bytes: 5 * 1024 * 1024, total: 0 }).unwrap(), "Descargando los mods protegidos... 5 MB");
        assert_eq!(status_text(&BigotesEvent::Ready("x".into())), None);
    }
}
