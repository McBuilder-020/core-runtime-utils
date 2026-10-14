//! Debug logging persistente para usuarios Linux.
//!
//! Linux es la plataforma con más quejas raras del launcher Tauri (lag de
//! WebKitGTK, env vars que se filtran a procesos hijo, file managers que no
//! abren, etc.). Esos issues son MUY difíciles de debuggear remotamente porque
//! el user no puede mandarnos lo que pasó.
//!
//! Solución: en Linux solamente, todos los caminos críticos pasan también por
//! `log("...")`. Esto:
//!   - Escribe timestamp + mensaje a `~/.local/share/ethernalclient/debug.log`
//!   - Rotación simple: si el archivo > 5 MiB al boot, se renombra a .old y
//!     empezamos uno nuevo. Una sola .old basta (sin acumular .old.old.old).
//!   - Best-effort: si la escritura falla (perms, disco lleno) no crashea —
//!     el launcher sigue corriendo.
//!
//! En Windows/macOS es no-op (compilation conditional). NO se accede al disco.
//!
//! El log se ve en la UI a través del modal de "Debug Logs" que el admin abre
//! con F12, leyéndolo via comando `read_debug_log`.

#[cfg(target_os = "linux")]
use std::io::Write;

/// Path al log file en Linux. `$XDG_DATA_HOME/ethernalclient/debug.log` con
/// fallback a `~/.local/share/ethernalclient/debug.log`. Best-effort — si no
/// podemos resolver el path, retorna None.
#[cfg(target_os = "linux")]
fn debug_log_path() -> Option<std::path::PathBuf> {
    let base = std::env::var_os("XDG_DATA_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".local/share")))?;
    let dir = base.join("ethernalclient");
    let _ = std::fs::create_dir_all(&dir);
    Some(dir.join("debug.log"))
}

/// Loguea una línea con timestamp al archivo de debug (Linux only).
///
/// Uso típico:
/// ```ignore
/// linux_debug::log("[open_folder] llamada para path: /tmp/foo");
/// // ... operación ...
/// match result {
///     Ok(_) => linux_debug::log("[open_folder] OK"),
///     Err(e) => linux_debug::log(&format!("[open_folder] FAIL: {}", e)),
/// }
/// ```
///
/// Best-effort: errores de escritura se ignoran silenciosamente (no queremos
/// que un disco lleno tumbe el launcher).
#[cfg(target_os = "linux")]
pub fn log(msg: &str) {
    let Some(path) = debug_log_path() else { return; };

    // Rotación oportunista: si el log llega a >5 MiB, lo movemos a .old y
    // empezamos limpio. Hacemos el check sólo de vez en cuando (1/100 calls)
    // para no incurrir en syscalls innecesarios en el caliente camino.
    let now = chrono::Local::now();
    let ts = now.format("%Y-%m-%d %H:%M:%S%.3f");

    static ROTATION_COUNTER: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let c = ROTATION_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    if c % 100 == 0 {
        if let Ok(meta) = std::fs::metadata(&path) {
            if meta.len() > 5 * 1024 * 1024 {
                let old = path.with_extension("log.old");
                let _ = std::fs::rename(&path, &old);
            }
        }
    }

    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = writeln!(f, "[{}] {}", ts, msg);
    }
}

/// Stub en non-Linux para que los call sites compilen igual sin macros.
#[cfg(not(target_os = "linux"))]
pub fn log(_msg: &str) {}

/// Lee el contenido completo del log para mostrarlo en la UI (F12 modal).
/// Solo Linux — en Windows/macOS retorna string vacío.
#[cfg(target_os = "linux")]
pub fn read_log() -> String {
    let Some(path) = debug_log_path() else {
        return String::from("(no debug log path)");
    };
    match std::fs::read_to_string(&path) {
        Ok(s) => s,
        Err(e) => format!("(debug log no existe o no se pudo leer: {})", e),
    }
}

#[cfg(not(target_os = "linux"))]
pub fn read_log() -> String {
    String::from("(debug log solo disponible en Linux)")
}

/// Loguea info de boot del launcher: env vars relevantes, OS, etc. Útil para
/// diagnosticar lag de UI por WebKitGTK config.
#[cfg(target_os = "linux")]
pub fn log_boot_info() {
    log("====== launcher boot ======");
    log(&format!("os.release = {}", std::env::consts::OS));
    log(&format!("arch = {}", std::env::consts::ARCH));

    for k in &[
        "XDG_SESSION_TYPE",       // wayland vs x11
        "XDG_CURRENT_DESKTOP",    // GNOME/KDE/Hyprland/etc
        "WAYLAND_DISPLAY",
        "DISPLAY",
        "GDK_BACKEND",            // x11 vs wayland en GTK
        "WEBKIT_DISABLE_DMABUF_RENDERER",
        "WEBKIT_FORCE_SANDBOX",
        "WEBKIT_DISABLE_COMPOSITING_MODE",
        "GTK_THEME",
        "LD_LIBRARY_PATH",        // si AppImage está corriendo, aquí veremos lib paths
        "APPIMAGE",               // si !empty → corriendo desde AppImage
        "APPDIR",                 // dir extraído del AppImage
    ] {
        match std::env::var(k) {
            Ok(v) => log(&format!("env {} = {}", k, v)),
            Err(_) => log(&format!("env {} = (unset)", k)),
        }
    }
}

#[cfg(not(target_os = "linux"))]
pub fn log_boot_info() {}
