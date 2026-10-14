// Crash reporter — captura crashes de Minecraft y los sube cifrados al API.
//
// Filosofía:
//   - Cero impacto en disco del user: NO guardamos dumps localmente. Leemos lo
//     que el JVM ya dejó (hs_err_pid<PID>.log + logs/latest.log), lo gzipeamos
//     en RAM, lo mandamos, y listo.
//   - Solo reportamos crashes REALES. Un exit_code != 0 puede ser que el user
//     mató el proceso (botón Stop) — eso NO es crash. Reportamos solo si hay
//     evidencia: existe un hs_err log, o el latest.log tiene un stack trace /
//     FATAL / Exception en las últimas líneas.
//   - Dedup por signature server-side: si 50 users tienen el mismo crash, el
//     backend guarda 1 dump y 50 entries que apuntan a él.
//   - Best-effort total: si falla la red, el parse, lo que sea, el crash
//     reporter NUNCA rompe el flow del launcher. Todo va en un spawn detached.
//
// El payload pesa ~10-30 KB comprimido (hs_err ~5-50 KB + tail de log ~20-100 KB
// → gzip los deja en KB de un dígito o dos).

use std::path::{Path, PathBuf};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::io::Write;

/// Todo lo que el reporter necesita para armar el reporte. Se construye en el
/// thread monitor de `launch_instance` justo después de `child.wait()`.
pub struct CrashContext {
    pub instance_id: String,
    pub mc_version: String,
    pub pid: u32,
    pub exit_code: Option<i32>,
    pub instance_dir: PathBuf,
    /// Log del launch que el launcher mismo genera (stdout/stderr del Java).
    pub launch_log: Option<PathBuf>,
    pub bearer: String,
    pub api_base: String,
}

/// Cuántas líneas del final de cada log incluimos.
const LOG_TAIL_LINES: usize = 400;
/// Cap duro del payload sin comprimir (por si un log está corrupto y es gigante).
const MAX_RAW_BYTES: usize = 2 * 1024 * 1024; // 2 MiB

/// Entry point. Llamar con `tauri::async_runtime::spawn(report_crash(ctx))`.
/// Nunca panickea — todos los errores se loguean y se tragan.
pub async fn report_crash(ctx: CrashContext) {
    // 1. Filtro inicial: exit 0 o sin código (lo matamos) → no es crash.
    match ctx.exit_code {
        Some(0) | None => {
            return;
        }
        Some(code) => {
            println!("[crash] exit code {} para {} (PID {}), evaluando…", code, ctx.instance_id, ctx.pid);
        }
    }

    // 2. Buscar el hs_err log que el JVM deja en un SIGSEGV/abort.
    let hs_err = find_hs_err_log(&ctx.instance_dir, ctx.pid);

    // 3. Leer tail del latest.log de Minecraft.
    let latest_log = read_log_tail(&ctx.instance_dir.join("logs").join("latest.log"));

    // 4. Leer tail del log del launch (stdout/stderr de Java = output de Minecraft).
    let launch_tail = ctx
        .launch_log
        .as_ref()
        .and_then(|p| read_log_tail(p));

    // 4b. Leer tail del launch_terminal.log: el log que escribe el LAUNCHER mismo
    //     (sync de mods, PRUNE, errores de descarga). Distinto del output de
    //     Minecraft — útil para diagnosticar problemas de launch/instancia.
    let launcher_log = read_log_tail(&ctx.instance_dir.join("launch_terminal.log"));

    // 5. Detectar si es un crash REAL. Sin esto, no reportamos (evita ruido del
    //    botón Stop que mata Java con exit != 0 pero sin crash).
    let has_hs_err = hs_err.is_some();
    let log_shows_crash = latest_log
        .as_deref()
        .map(log_indicates_crash)
        .unwrap_or(false)
        || launch_tail
            .as_deref()
            .map(log_indicates_crash)
            .unwrap_or(false);

    if !has_hs_err && !log_shows_crash {
        println!("[crash] exit != 0 pero sin evidencia de crash (probable stop manual), skip");
        return;
    }

    // 6. Calcular signature estable a partir del stack para dedup server-side.
    let signature = compute_signature(hs_err.as_deref(), latest_log.as_deref());

    // 7. System info mínima (sin libs extra).
    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;
    let launcher_version = env!("CARGO_PKG_VERSION");

    // 8. Armar el JSON del dump.
    let mut dump = json!({
        "signature": signature,
        "instance_id": ctx.instance_id,
        "mc_version": ctx.mc_version,
        "launcher_version": launcher_version,
        "os": os,
        "arch": arch,
        "exit_code": ctx.exit_code,
        "has_hs_err": has_hs_err,
    });
    if let Some(h) = &hs_err {
        dump["hs_err"] = json!(truncate_str(h, MAX_RAW_BYTES));
    }
    if let Some(l) = &latest_log {
        dump["latest_log_tail"] = json!(truncate_str(l, MAX_RAW_BYTES));
    }
    if let Some(l) = &launch_tail {
        dump["launch_log_tail"] = json!(truncate_str(l, MAX_RAW_BYTES));
    }
    if let Some(l) = &launcher_log {
        dump["launcher_log_tail"] = json!(truncate_str(l, MAX_RAW_BYTES));
    }

    let raw = match serde_json::to_vec(&dump) {
        Ok(v) => v,
        Err(e) => {
            println!("[crash] serialize falló: {}", e);
            return;
        }
    };

    // 9. Gzip en RAM.
    let gzipped = match gzip(&raw) {
        Ok(g) => g,
        Err(e) => {
            println!("[crash] gzip falló: {}", e);
            return;
        }
    };
    println!(
        "[crash] dump {} bytes raw → {} bytes gz · signature={}",
        raw.len(),
        gzipped.len(),
        &signature[..12.min(signature.len())]
    );

    // 10. POST al API. El body va gzipped; metadata en headers + query para que
    //     el backend pueda dedupear sin descomprimir.
    let url = format!("{}/api/crashes/report", ctx.api_base);
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            println!("[crash] http client falló: {}", e);
            return;
        }
    };

    let res = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", ctx.bearer))
        .header("Content-Type", "application/octet-stream")
        .header("Content-Encoding", "gzip")
        .header("X-Crash-Signature", &signature)
        .header("X-Instance-Id", &ctx.instance_id)
        .header("X-Launcher-Version", launcher_version)
        .body(gzipped)
        .send()
        .await;

    match res {
        Ok(r) => {
            let status = r.status();
            if status.is_success() {
                println!("[crash] reportado OK ({})", status);
            } else {
                println!("[crash] backend respondió {}", status);
            }
        }
        Err(e) => {
            // Silencio total en producción — un crash reporter que tira ruido en
            // la consola del user es peor que el crash. Solo log local.
            println!("[crash] envío falló (red): {}", e);
        }
    }
}

/// Contexto para subir el `launch_terminal.log` (el log que el LAUNCHER mismo
/// escribe: sync de mods, PRUNE, errores de descarga, etc.). Se sube SIEMPRE
/// tras cada launch (haya crash o no) para diagnóstico remoto desde el panel.
pub struct LaunchLogContext {
    pub instance_id: String,
    pub instance_dir: PathBuf,
    pub os: String,
    pub crashed: bool,
    pub bearer: String,
    pub api_base: String,
}

/// Sube el `launch_terminal.log` de la instancia al API. Best-effort, detached,
/// nunca panickea. Throttle + retención los maneja el server.
pub async fn report_launch_log(ctx: LaunchLogContext) {
    let log_path = ctx.instance_dir.join("launch_terminal.log");
    let text = match std::fs::read_to_string(&log_path) {
        Ok(t) => t,
        Err(_) => return, // sin log, nada que subir
    };
    if text.trim().is_empty() {
        return;
    }
    // Cap defensivo: si el log es gigante, conservamos solo el final.
    let bytes = text.as_bytes();
    let payload: Vec<u8> = if bytes.len() > MAX_RAW_BYTES {
        bytes[bytes.len() - MAX_RAW_BYTES..].to_vec()
    } else {
        bytes.to_vec()
    };

    let gzipped = match gzip(&payload) {
        Ok(g) => g,
        Err(_) => return,
    };

    let url = format!("{}/api/crashes/launchlog", ctx.api_base);
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
    {
        Ok(c) => c,
        Err(_) => return,
    };

    let res = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", ctx.bearer))
        .header("Content-Encoding", "gzip")
        .header("X-Instance-Id", &ctx.instance_id)
        .header("X-Launcher-Version", env!("CARGO_PKG_VERSION"))
        .header("X-Os", &ctx.os)
        .header("X-Crashed", if ctx.crashed { "1" } else { "0" })
        .body(gzipped)
        .send()
        .await;

    match res {
        Ok(r) => println!("[launchlog] subido ({})", r.status()),
        Err(e) => println!("[launchlog] envío falló (red): {}", e),
    }
}

/// Contexto para reportar una detección del agente in-JVM (inyección de cheat
/// Java vía CreateRemoteThread+JNI, p.ej. DoomsDay). Se construye en el thread
/// monitor tras la salida de MC, leyendo el marcador `.guardian-detection` que
/// el agente dejó antes de matar el JVM.
pub struct AntiCheatContext {
    pub instance_id: String,
    pub evidence: String,
    pub bearer: String,
    pub api_base: String,
}

/// ID sintético reservado para "inyección in-JVM detectada por el agente Java".
/// Fuera del rango AUTO_INCREMENT real de cheat_signatures (server-side). Con
/// severity 5 + signature_id != 0, el endpoint /anticheat/report banea la cuenta.
const SIG_ID_JVM_AGENT_INJECT: u64 = 900003;

/// POST /api/anticheat/report → el server registra y banea. El token Mojang lo
/// tiene el LAUNCHER (no el JVM donde corría el cheat), así que reportamos desde
/// acá. Best-effort, detached, nunca panickea.
pub async fn report_anticheat(ctx: AntiCheatContext) {
    let detected_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let body = json!({
        "signature_id": SIG_ID_JVM_AGENT_INJECT,
        "cheat_name": "Inyección de cheat (in-JVM)",
        "type": "jvm_agent_inject",
        "severity": 5,
        "evidence": ctx.evidence,
        "detected_at": detected_at,
    });
    // Serializamos manual + .body() (no .json()) para no depender de la feature
    // "json" de reqwest, que el resto del crate no habilita.
    let raw = match serde_json::to_vec(&body) {
        Ok(v) => v,
        Err(e) => {
            println!("[anticheat] serialize falló: {}", e);
            return;
        }
    };

    let url = format!("{}/api/anticheat/report", ctx.api_base);
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            println!("[anticheat] http client falló: {}", e);
            return;
        }
    };

    let res = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", ctx.bearer))
        .header("Content-Type", "application/json")
        .body(raw)
        .send()
        .await;

    match res {
        Ok(r) => println!("[anticheat] ban reportado ({}) para {}", r.status(), ctx.instance_id),
        Err(e) => println!("[anticheat] reporte falló (red): {}", e),
    }
}

/// Busca `hs_err_pid<PID>.log` en las ubicaciones donde el JVM lo deja:
///   - working dir de la instancia (current_dir del proceso Java)
///   - subdir crash-reports/ de Minecraft
/// Devuelve el contenido si lo encuentra.
fn find_hs_err_log(instance_dir: &Path, pid: u32) -> Option<String> {
    let candidates = [
        instance_dir.join(format!("hs_err_pid{}.log", pid)),
        instance_dir.join("crash-reports").join(format!("hs_err_pid{}.log", pid)),
    ];
    for c in &candidates {
        if let Ok(content) = std::fs::read_to_string(c) {
            if !content.is_empty() {
                return Some(content);
            }
        }
    }

    // Fallback: cualquier hs_err_pid*.log reciente en el dir (por si el PID que
    // crashea es un child del JVM con distinto pid).
    if let Ok(entries) = std::fs::read_dir(instance_dir) {
        for e in entries.flatten() {
            let name = e.file_name();
            let name = name.to_string_lossy();
            if name.starts_with("hs_err_pid") && name.ends_with(".log") {
                if let Ok(content) = std::fs::read_to_string(e.path()) {
                    if !content.is_empty() {
                        return Some(content);
                    }
                }
            }
        }
    }
    None
}

/// Lee las últimas LOG_TAIL_LINES de un archivo. None si no existe o vacío.
fn read_log_tail(path: &Path) -> Option<String> {
    let content = std::fs::read_to_string(path).ok()?;
    if content.is_empty() {
        return None;
    }
    let lines: Vec<&str> = content.lines().collect();
    let start = lines.len().saturating_sub(LOG_TAIL_LINES);
    Some(lines[start..].join("\n"))
}

/// Heurística: ¿el log muestra señales de crash real? Busca marcadores típicos
/// de Minecraft/JVM en las líneas del tail.
fn log_indicates_crash(log: &str) -> bool {
    // Buscamos marcadores fuertes de crash. Evitamos "ERROR" solo porque MC
    // loguea ERRORs no fatales constantemente.
    const MARKERS: [&str; 9] = [
        "A fatal error has been detected",   // hs_err header
        "EXCEPTION_ACCESS_VIOLATION",
        "SIGSEGV",
        "Exception in thread \"main\"",
        "Minecraft has crashed",
        "---- Minecraft Crash Report ----",
        "java.lang.OutOfMemoryError",
        "Failed to start the minecraft server",
        "Unreported exception",
    ];
    MARKERS.iter().any(|m| log.contains(m))
}

/// Signature estable para dedup. Hash de las primeras líneas "significativas"
/// del crash (stack frames / exception class), normalizadas para que el mismo
/// crash en distintos users/PIDs/timestamps produzca el mismo hash.
fn compute_signature(hs_err: Option<&str>, latest_log: Option<&str>) -> String {
    let mut basis = String::new();

    // Preferimos el hs_err si existe (más determinista).
    if let Some(h) = hs_err {
        // Tomamos las líneas del "Problematic frame" + la exception/signal.
        for line in h.lines() {
            let l = line.trim();
            if l.starts_with("# C  ")          // frame nativo
                || l.starts_with("# J ")        // frame Java JIT
                || l.starts_with("# V  ")        // frame VM
                || l.contains("Problematic frame")
                || l.contains("SIGSEGV")
                || l.contains("EXCEPTION_ACCESS_VIOLATION")
            {
                basis.push_str(&normalize_frame(l));
                basis.push('\n');
                if basis.len() > 512 {
                    break;
                }
            }
        }
    }

    // Si no hubo hs_err o no encontramos frames, usamos las líneas de stack del log.
    if basis.is_empty() {
        if let Some(log) = latest_log {
            let mut frames = 0;
            for line in log.lines() {
                let l = line.trim();
                if l.starts_with("at ") || l.contains("Exception") || l.contains("Error:") {
                    basis.push_str(&normalize_frame(l));
                    basis.push('\n');
                    frames += 1;
                    if frames >= 8 || basis.len() > 512 {
                        break;
                    }
                }
            }
        }
    }

    // Último fallback: si no extrajimos nada, signature genérica "unknown".
    if basis.is_empty() {
        basis.push_str("unknown-crash");
    }

    let mut hasher = Sha256::new();
    hasher.update(basis.as_bytes());
    format!("{:x}", hasher.finalize())
}

/// Normaliza una línea de stack para que sea estable entre runs: quita
/// direcciones de memoria (0x...), offsets +123, PIDs, timestamps.
fn normalize_frame(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        // Saltar hex addresses tipo 0x00007fff...
        if c == '0' && chars.peek() == Some(&'x') {
            chars.next(); // consume 'x'
            while let Some(&h) = chars.peek() {
                if h.is_ascii_hexdigit() {
                    chars.next();
                } else {
                    break;
                }
            }
            out.push_str("0xADDR");
            continue;
        }
        // Saltar offsets +número
        if c == '+' {
            let mut had_digit = false;
            while let Some(&d) = chars.peek() {
                if d.is_ascii_digit() {
                    chars.next();
                    had_digit = true;
                } else {
                    break;
                }
            }
            if had_digit {
                out.push_str("+N");
                continue;
            }
            out.push('+');
            continue;
        }
        out.push(c);
    }
    out
}

fn truncate_str(s: &str, max: usize) -> String {
    if s.len() <= max {
        s.to_string()
    } else {
        // Cortamos en un boundary UTF-8 válido.
        let mut end = max;
        while end > 0 && !s.is_char_boundary(end) {
            end -= 1;
        }
        format!("{}\n…[truncated {} bytes]", &s[..end], s.len() - end)
    }
}

fn gzip(data: &[u8]) -> std::io::Result<Vec<u8>> {
    use flate2::write::GzEncoder;
    use flate2::Compression;
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(data)?;
    encoder.finish()
}
