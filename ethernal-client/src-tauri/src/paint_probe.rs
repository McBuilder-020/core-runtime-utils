//! ¿Llega a la ventana lo que pinta el WebView?
//!
//! `ui_ready` solo demuestra que el JavaScript corre: en WebKitGTK `requestAnimationFrame` sigue disparándose aunque
//! ningún fotograma llegue a la ventana. Con eso como única prueba, un equipo con la ventana en negro se daba por bueno
//! en cada arranque y el respaldo por CPU no saltaba nunca (visto en KDE Wayland con la 0.10.19: `boot-probe.json` y
//! `graphics.json` siempre limpios y la ventana vacía).
//!
//! Aquí se mira el resultado: el frontend pone una marca pequeña en la esquina, le cambia el color y pide leer ESE píxel
//! de la ventana (el contenido que tiene el servidor X, no lo que WebKit cree haber pintado). Que aparezcan dos colores
//! seguidos demuestra que se pinta y que se actualiza: una ventana vacía o congelada no puede pasar la prueba.
//!
//! Solo se juzga en Linux, con X11/XWayland (el AppImage siempre va así) y cuando la GPU la eligió el launcher; en CPU no
//! hay a dónde bajar. Un fallo solo cuenta con la ventana activa: sin compositor de escritorio, leer una ventana tapada o
//! minimizada devuelve basura.
#![cfg_attr(not(target_os = "linux"), allow(dead_code))]

/// Lecturas seguidas sin ver la marca, y tiempo mínimo entre la primera y la última, para dar la ventana por vacía.
const MIN_MISSES: u32 = 6;
const MIN_BLANK_MS: u64 = 5_000;
/// Margen por canal: pantallas de 10 bits y drivers que redondean.
const TOLERANCE: u8 = 6;

type Rgb = [u8; 3];

#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Verdict {
    /// Aún no se sabe: el frontend cambia el color y vuelve a preguntar.
    Again,
    Painted,
    Blank,
}

#[derive(Default)]
pub struct Probe {
    last_hit: Option<Rgb>,
    misses: u32,
    first_miss_ms: u64,
}

fn close(a: Rgb, b: Rgb) -> bool {
    a.iter().zip(b).all(|(x, y)| x.abs_diff(y) <= TOLERANCE)
}

impl Probe {
    /// Lógica pura. `seen`: píxel leído. `judgeable`: la ventana está activa y a la vista, así que no ver la marca es un fallo.
    pub fn sample(&mut self, expected: Rgb, seen: Option<Rgb>, judgeable: bool, now_ms: u64) -> Verdict {
        if seen.is_some_and(|s| close(s, expected)) {
            // Un acierto suelto no borra los fallos: una ventana congelada en uno de los dos colores acierta la mitad.
            let changed = self.last_hit.is_some_and(|prev| !close(prev, expected));
            self.last_hit = Some(expected);
            return if changed { Verdict::Painted } else { Verdict::Again };
        }
        self.last_hit = None;
        if !judgeable {
            self.misses = 0;
            return Verdict::Again;
        }
        if self.misses == 0 {
            self.first_miss_ms = now_ms;
        }
        self.misses += 1;
        if self.misses >= MIN_MISSES && now_ms.saturating_sub(self.first_miss_ms) >= MIN_BLANK_MS {
            Verdict::Blank
        } else {
            Verdict::Again
        }
    }
}

#[cfg(target_os = "linux")]
pub use linux::{check, enable};

#[cfg(target_os = "linux")]
mod linux {
    use super::{Probe, Rgb, Verdict};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{mpsc, Mutex, OnceLock};
    use std::time::{Duration, Instant};

    /// La GPU la eligió el launcher en este arranque (ni CPU ni ajuste manual del usuario).
    static ENABLED: AtomicBool = AtomicBool::new(false);
    static PROBE: Mutex<Option<Probe>> = Mutex::new(None);
    static START: OnceLock<Instant> = OnceLock::new();

    struct Reading {
        pixel: Option<Rgb>,
        judgeable: bool,
    }

    /// Se llama al arrancar, cuando se decide componer por GPU.
    pub fn enable() {
        ENABLED.store(true, Ordering::SeqCst);
    }

    /// Lee la marca y dice qué hacer: "again" (otro color), "painted", "blank" o "skip" (aquí no se puede juzgar).
    pub fn check(window: tauri::WebviewWindow, color: Rgb) -> &'static str {
        if !ENABLED.load(Ordering::SeqCst) {
            return "skip";
        }
        // GTK solo se toca en el hilo principal. Si ya estamos en él, Tauri ejecuta el cierre en el acto.
        let (tx, rx) = mpsc::channel();
        let target = window.clone();
        if window.run_on_main_thread(move || { let _ = tx.send(read(&target)); }).is_err() {
            return "skip";
        }
        let reading = match rx.recv_timeout(Duration::from_secs(2)) {
            Ok(Some(reading)) => reading,
            Ok(None) => {
                crate::graphics_state::mark_paint_verified();
                return finish("skip", "no se puede leer la ventana (sin X11): se da por bueno el primer fotograma");
            }
            Err(_) => return "again", // hilo principal ocupado
        };
        let now_ms = START.get_or_init(Instant::now).elapsed().as_millis() as u64;
        let verdict = PROBE
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get_or_insert_with(Probe::default)
            .sample(color, reading.pixel, reading.judgeable, now_ms);
        match verdict {
            Verdict::Again => "again",
            Verdict::Painted => {
                crate::graphics_state::mark_paint_verified();
                finish("painted", "la ventana pinta con GPU (comprobado leyendo sus píxeles)")
            }
            Verdict::Blank => {
                crate::graphics_state::mark_blank();
                crate::boot_probe::mark_blank();
                finish("blank", "la interfaz corre pero la ventana no muestra nada → se fija compositing por CPU desde el próximo arranque")
            }
        }
    }

    fn finish(verdict: &'static str, msg: &str) -> &'static str {
        ENABLED.store(false, Ordering::SeqCst);
        crate::linux_debug::log(&format!("[graphics] {}", msg));
        verdict
    }

    /// None = no es una ventana X11 (en Wayland nativo no hay forma de leer lo que se ve).
    fn read(window: &tauri::WebviewWindow) -> Option<Reading> {
        use gtk::prelude::*;
        let top = window.gtk_window().ok()?;
        if top.display().type_().name() != "GdkX11Display" {
            return None;
        }
        let surface = top.window()?;
        // La marca ocupa los 16x16 px de la esquina del WebView: se lee su centro. Se traduce desde el contenedor
        // porque con decoración dibujada por GTK la esquina de la ventana no es la del contenido.
        let (x, y) = window.default_vbox().ok()?.translate_coordinates(&top, 8, 8)?;
        let pixel = surface.pixbuf(x, y, 1, 1).and_then(|p| {
            let bytes = p.read_pixel_bytes();
            Some([*bytes.first()?, *bytes.get(1)?, *bytes.get(2)?])
        });
        Some(Reading { pixel, judgeable: top.is_active() && surface.is_viewable() })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: Rgb = [36, 10, 10];
    const B: Rgb = [10, 10, 36];
    const NEGRO: Rgb = [0, 0, 0];

    fn color(i: u64) -> Rgb {
        if i % 2 == 0 { A } else { B }
    }

    #[test]
    fn dos_colores_seguidos_es_que_pinta() {
        let mut p = Probe::default();
        assert_eq!(p.sample(A, Some([37, 9, 11]), true, 100), Verdict::Again);
        assert_eq!(p.sample(B, Some(B), true, 400), Verdict::Painted);
    }

    #[test]
    fn ventana_negra_es_un_fallo_pero_no_al_momento() {
        let mut p = Probe::default();
        for i in 0..5 {
            assert_eq!(p.sample(color(i), Some(NEGRO), true, i * 1200), Verdict::Again);
        }
        assert_eq!(p.sample(color(5), Some(NEGRO), true, 6000), Verdict::Blank);
    }

    #[test]
    fn muchas_lecturas_en_poco_tiempo_no_bastan() {
        let mut p = Probe::default();
        for i in 0..20 {
            assert_eq!(p.sample(color(i), Some(NEGRO), true, i * 100), Verdict::Again);
        }
    }

    #[test]
    fn ventana_congelada_en_un_color_tambien_es_un_fallo() {
        // Se quedó en A: acierta una de cada dos veces, pero nunca se ve el cambio.
        let mut p = Probe::default();
        for i in 0..11 {
            assert_eq!(p.sample(color(i), Some(A), true, i * 1000), Verdict::Again);
        }
        assert_eq!(p.sample(color(11), Some(A), true, 11_000), Verdict::Blank);
    }

    #[test]
    fn ventana_tapada_o_minimizada_no_se_juzga() {
        let mut p = Probe::default();
        for i in 0..50 {
            assert_eq!(p.sample(color(i), Some(NEGRO), false, i * 2500), Verdict::Again);
        }
        // Al traerla al frente se empieza a contar de cero, y si pinta se da por buena.
        assert_eq!(p.sample(A, Some(A), true, 200_000), Verdict::Again);
        assert_eq!(p.sample(B, Some(B), true, 200_300), Verdict::Painted);
    }

    #[test]
    fn un_equipo_lento_que_acaba_pintando_no_es_un_fallo() {
        let mut p = Probe::default();
        for i in 0..5 {
            assert_eq!(p.sample(color(i), None, true, i * 1500), Verdict::Again);
        }
        assert_eq!(p.sample(B, Some(B), true, 8000), Verdict::Again);
        assert_eq!(p.sample(A, Some(A), true, 10_500), Verdict::Painted);
    }
}
