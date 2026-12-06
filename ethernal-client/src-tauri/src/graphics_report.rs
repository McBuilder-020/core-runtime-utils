//! Informe del estado gráfico de cada arranque al API (panel «Gráficos» del admin).
//!
//! Los fallos de drivers (pantalla gris o negra) no se reproducen en el CI: allí no hay GPU. Solo aparecen en los
//! equipos de los jugadores, así que el launcher los cuenta en dos momentos:
//!   - al arrancar, si el arranque ANTERIOR no llegó a pintar (`unpainted_prev`) estando vivo al menos
//!     `boot_probe::MIN_ALIVE_SECS`: un cierre a los dos segundos no es una pantalla gris. Es el único rastro que deja
//!     una pantalla gris: aquel arranque nunca pudo informar.
//!   - cuando el frontend pinta su primer fotograma (`painted`), con la gráfica que ve WebGL.
//! `painted` solo se manda si cambió algo del equipo (versión, gráfica, driver, sesión, modo de pintado) o tras un
//! fallo, para no llenar la tabla con el mismo equipo. Todo es best-effort: nunca bloquea ni rompe el arranque.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Serialize, Deserialize, Default)]
struct State {
    /// Identificador aleatorio de esta instalación: agrupa los informes de un mismo equipo sin datos personales.
    #[serde(default)]
    install_id: String,
    #[serde(default)]
    last_fingerprint: String,
}

static PREV_UNPAINTED: AtomicBool = AtomicBool::new(false);
static PAINTED_SENT: AtomicBool = AtomicBool::new(false);

fn state_path() -> Option<PathBuf> {
    dirs::data_local_dir().map(|d| d.join("ethernalclient").join("graphics-report.json"))
}

fn load() -> State {
    state_path()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save(state: &State) {
    let Some(path) = state_path() else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(bytes) = serde_json::to_vec_pretty(state) {
        let _ = std::fs::write(path, bytes);
    }
}

/// Al arrancar, tras decidir el modo de pintado. Si el arranque anterior no pintó, lo informa ya, sin esperar a la UI.
pub fn begin_boot() {
    let mut state = load();
    if state.install_id.len() < 16 {
        state.install_id = format!("{:032x}", rand::random::<u128>());
    }
    let prev_unpainted = crate::boot_probe::prev_failed();
    PREV_UNPAINTED.store(prev_unpainted, Ordering::SeqCst);
    save(&state);
    if prev_unpainted {
        let install_id = state.install_id.clone();
        tauri::async_runtime::spawn(async move {
            // Unos segundos de margen: no competir con el arranque (y en dev, que ya esté cargado el .env).
            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
            send(build(&install_id, "unpainted_prev", false, Value::Null)).await;
        });
    }
}

/// Informe de un arranque que sí se ve. `frontend`: lo que ve el WebView (WebGL, pantalla, userAgent, tiempo de pintado).
pub fn report_painted(frontend: Value) {
    if PAINTED_SENT.swap(true, Ordering::SeqCst) {
        return; // uno por arranque
    }
    let mut state = load();
    let report = build(&state.install_id, "painted", true, frontend);
    let fingerprint = fingerprint(&report);
    if !PREV_UNPAINTED.load(Ordering::SeqCst) && fingerprint == state.last_fingerprint {
        return; // mismo equipo, misma configuración y sin fallos: no aporta nada
    }
    state.last_fingerprint = fingerprint;
    save(&state);
    tauri::async_runtime::spawn(async move { send(report).await });
}

fn fingerprint(report: &Value) -> String {
    let keys = ["launcher_version", "os_release", "session", "compositing", "compositing_reason", "gpu", "driver"];
    let joined: Vec<String> = keys.iter().map(|k| report.get(*k).map(|v| v.to_string()).unwrap_or_default()).collect();
    let digest = Sha256::digest(joined.join("|").as_bytes());
    digest.iter().take(12).map(|b| format!("{:02x}", b)).collect()
}

fn cut(s: String, max: usize) -> String {
    if s.chars().count() <= max { s } else { s.chars().take(max).collect() }
}

fn build(install_id: &str, kind: &str, painted: bool, frontend: Value) -> Value {
    let reason = crate::CPU_COMPOSITING_REASON.get().cloned().flatten();
    let (gpus, driver) = system_gpus();
    let renderer = frontend.get("renderer").and_then(|v| v.as_str()).unwrap_or("").to_string();
    // WebKit enmascara la gráfica real en Linux («Apple GPU», visto en el panel con AMD y NVIDIA): ahí manda la del
    // sistema (/sys/class/drm); el nombre que da WebGL queda igualmente en details.frontend.renderer.
    let gpu = if cfg!(target_os = "linux") && !gpus.is_empty() {
        gpus.clone()
    } else if renderer.is_empty() {
        gpus.clone()
    } else {
        renderer
    };
    let (failed_gpu_boots, force_cpu) = linux_graphics_state();
    json!({
        "install_id": install_id,
        "kind": kind,
        "launcher_version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "os_release": cut(os_release(), 120),
        "session": cut(session(), 120),
        "compositing": if reason.is_some() { "cpu" } else { "gpu" },
        "compositing_reason": reason.map(|r| cut(r, 200)),
        "gpu": cut(gpu, 255),
        "driver": cut(driver, 200),
        "painted": painted,
        "paint_ms": frontend.get("paint_ms").and_then(|v| v.as_f64()),
        "prev_unpainted": PREV_UNPAINTED.load(Ordering::SeqCst),
        "failed_gpu_boots": failed_gpu_boots,
        "force_cpu": force_cpu,
        "details": {
            "arch": std::env::consts::ARCH,
            "system_gpus": gpus,
            "frontend": frontend,
            "env": {
                "WEBKIT_DISABLE_COMPOSITING_MODE": std::env::var("WEBKIT_DISABLE_COMPOSITING_MODE").ok(),
                "WEBKIT_DISABLE_DMABUF_RENDERER": std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER").ok(),
                "GDK_BACKEND": std::env::var("GDK_BACKEND").ok(),
                "appimage": std::env::var_os("APPIMAGE").is_some(),
            },
        },
    })
}

async fn send(report: Value) {
    // Las pruebas de humo del CI lo apagan: sus máquinas virtuales no son equipos de jugadores.
    if std::env::var("ETH_GRAPHICS_REPORT").is_ok_and(|v| v == "0") {
        return;
    }
    let url = format!("{}/api/telemetry/graphics", crate::get_server_url());
    let Ok(client) = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build() else { return };
    let mut request = client.post(&url).json(&report);
    // Con sesión, el informe se asocia al jugador; sin ella (p. ej. un equipo que nunca llegó a ver el login) va anónimo.
    if let Ok(Some(session)) = crate::auth::load_session() {
        if session.expires_at > chrono::Utc::now().timestamp() && !session.access_token.is_empty() {
            request = request.bearer_auth(session.access_token);
        }
    }
    match request.send().await {
        Ok(r) => println!("[graphics] informe enviado ({})", r.status()),
        Err(e) => println!("[graphics] informe no enviado: {}", e),
    }
}

#[cfg(target_os = "linux")]
fn linux_graphics_state() -> (Option<u32>, Option<bool>) {
    let state = crate::graphics_state::load();
    (Some(state.failed_gpu_boots), Some(state.force_cpu))
}

#[cfg(not(target_os = "linux"))]
fn linux_graphics_state() -> (Option<u32>, Option<bool>) {
    (None, None)
}

#[cfg(target_os = "linux")]
fn os_release() -> String {
    std::fs::read_to_string("/etc/os-release")
        .ok()
        .and_then(|t| {
            t.lines()
                .find_map(|l| l.strip_prefix("PRETTY_NAME=").map(|v| v.trim_matches('"').to_string()))
        })
        .unwrap_or_else(|| "Linux".into())
}

#[cfg(target_os = "macos")]
fn os_release() -> String {
    std::process::Command::new("sw_vers")
        .arg("-productVersion")
        .output()
        .ok()
        .map(|o| format!("macOS {}", String::from_utf8_lossy(&o.stdout).trim()))
        .unwrap_or_else(|| "macOS".into())
}

#[cfg(target_os = "windows")]
fn os_release() -> String {
    use std::os::windows::process::CommandExt;
    // ProductName dice «Windows 10» también en Windows 11: lo que manda es el número de build (>= 22000 es 11).
    let build = std::process::Command::new("reg")
        .args(["query", r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion", "/v", "CurrentBuild"])
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .output()
        .ok()
        .and_then(|o| {
            String::from_utf8_lossy(&o.stdout)
                .split_whitespace()
                .last()
                .and_then(|b| b.parse::<u32>().ok())
        });
    match build {
        Some(b) if b >= 22000 => format!("Windows 11 (build {})", b),
        Some(b) => format!("Windows 10 (build {})", b),
        None => "Windows".into(),
    }
}

#[cfg(target_os = "linux")]
fn session() -> String {
    let var = |k: &str| std::env::var(k).unwrap_or_default();
    let mut s = format!("{} {}", var("XDG_SESSION_TYPE"), var("XDG_CURRENT_DESKTOP")).trim().to_string();
    if s.is_empty() {
        s = "desconocida".into();
    }
    let backend = var("GDK_BACKEND");
    if !backend.is_empty() {
        s.push_str(&format!(" (GDK {})", backend));
    }
    s
}

#[cfg(not(target_os = "linux"))]
fn session() -> String {
    String::new()
}

/// Gráficas y driver vistos por el sistema. Linux: /sys/class/drm (fabricante:modelo y driver del kernel) y, con
/// NVIDIA propietario, su versión. En Windows y macOS lo da WebGL desde el frontend.
#[cfg(target_os = "linux")]
fn system_gpus() -> (String, String) {
    let mut cards = Vec::new();
    let mut drivers = Vec::new();
    if let Ok(entries) = std::fs::read_dir("/sys/class/drm") {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let is_card = name.strip_prefix("card").is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()));
            if !is_card {
                continue;
            }
            let dev = entry.path().join("device");
            let read = |f: &str| std::fs::read_to_string(dev.join(f)).map(|s| s.trim().trim_start_matches("0x").to_string()).unwrap_or_default();
            let vendor = read("vendor");
            let brand = match vendor.as_str() {
                "10de" => "NVIDIA",
                "1002" => "AMD",
                "8086" => "Intel",
                "1af4" => "virtio",
                _ => "otra",
            };
            let driver = std::fs::read_link(dev.join("driver"))
                .ok()
                .and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()))
                .unwrap_or_default();
            cards.push(format!("{} {}:{} ({})", brand, vendor, read("device"), driver));
            if !driver.is_empty() && !drivers.contains(&driver) {
                drivers.push(driver);
            }
        }
    }
    if let Ok(nv) = std::fs::read_to_string("/proc/driver/nvidia/version") {
        if let Some(version) = nv.lines().next().and_then(|l| l.split_whitespace().find(|w| w.chars().filter(|c| *c == '.').count() >= 1 && w.chars().next().is_some_and(|c| c.is_ascii_digit()))) {
            drivers.push(format!("nvidia {}", version));
        }
    }
    cards.sort();
    (cards.join("; "), drivers.join(", "))
}

/// Valores `REG_SZ` de una clave llamada `value` en la salida de `reg query /s /v <value>`. Se separa del acceso al
/// registro para poder probarlo en cualquier sistema.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn parse_reg_values(output: &str, value: &str) -> Vec<String> {
    output
        .lines()
        .filter_map(|line| {
            let rest = line.trim().strip_prefix(value)?;
            // «DriverDesc» y no «DriverDescription»: tras el nombre solo puede venir espacio.
            if !rest.starts_with(char::is_whitespace) {
                return None;
            }
            let (_, data) = rest.trim_start().split_once("REG_SZ")?;
            let data = data.trim();
            if data.is_empty() { None } else { Some(data.to_string()) }
        })
        .collect()
}

/// Windows: las gráficas y su driver, del registro (clase de adaptadores de pantalla). Es el respaldo para cuando
/// WebGL no da el nombre (visto en el 23 % de los equipos del panel).
#[cfg(target_os = "windows")]
fn system_gpus() -> (String, String) {
    use std::os::windows::process::CommandExt;
    let query = |value: &str| -> Vec<String> {
        std::process::Command::new("reg")
            .args([
                "query",
                r"HKLM\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}",
                "/s",
                "/v",
                value,
            ])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .output()
            .ok()
            .map(|o| parse_reg_values(&String::from_utf8_lossy(&o.stdout), value))
            .unwrap_or_default()
    };
    let mut names = query("DriverDesc");
    names.sort();
    names.dedup();
    let mut versions = query("DriverVersion");
    versions.sort();
    versions.dedup();
    (names.join("; "), versions.join(", "))
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
fn system_gpus() -> (String, String) {
    (String::new(), String::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0000\r\n    DriverDesc    REG_SZ    NVIDIA GeForce RTX 3060\r\n\r\nHKEY_LOCAL_MACHINE\\...\\0001\r\n    DriverDesc    REG_SZ    AMD Radeon(TM) Graphics\r\n    DriverDescription    REG_SZ    no debe salir\r\n";

    #[test]
    fn lee_las_gpus_del_registro_y_no_confunde_claves_parecidas() {
        let v = parse_reg_values(SAMPLE, "DriverDesc");
        assert_eq!(v, vec!["NVIDIA GeForce RTX 3060".to_string(), "AMD Radeon(TM) Graphics".to_string()]);
    }

    #[test]
    fn salida_vacia_o_con_error_no_da_nada() {
        assert!(parse_reg_values("", "DriverDesc").is_empty());
        assert!(parse_reg_values("ERROR: no se encuentra la clave", "DriverDesc").is_empty());
    }
}
