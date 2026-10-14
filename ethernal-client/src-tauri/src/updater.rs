#![allow(dead_code)]
use serde::{Deserialize, Serialize};
use std::fs;
use std::process::Command;
use std::sync::Mutex;
use reqwest;
use sha2::{Digest, Sha256};

// C-1: el checksum del .exe verificado por download_update se guarda AQUÍ
// (resuelto desde el API oficial vía check_for_updates, NUNCA recibido del
// frontend). install_update solo confía en este valor. Así un renderer
// comprometido no puede pasar (evil.exe, sha256(evil.exe)) y auto-validarse.
static VERIFIED_UPDATE: Mutex<Option<String>> = Mutex::new(None);

const OFFICIAL_API_PREFIX: &str = "https://api.ethernalstudios.com/";
// macOS: el .dmg vive en el sitio oficial (lo publica deploy-macos.mjs en
// public/downloads/). El manifest version.json del MISMO sitio (TLS, dominio
// hardcodeado) declara el filename + SHA-256 por arquitectura. Es estrictamente
// más seguro que la descarga manual actual de /launcher (que no verifica nada).
const OFFICIAL_WEB_PREFIX: &str = "https://ethernalstudios.com/";
const MAC_VERSION_MANIFEST: &str = "https://ethernalstudios.com/downloads/version.json";

/// Compara dos versiones "a.b.c" numéricamente. Devuelve true si `remote` es
/// estrictamente mayor que `current`. Reemplaza la comparación por strings
/// (que fallaba: "0.9.10" < "0.9.9"). Componentes no numéricos => 0.
fn version_gt(remote: &str, current: &str) -> bool {
    fn parts(v: &str) -> Vec<u64> {
        v.trim().trim_start_matches('v')
            .split('.')
            .map(|p| p.chars().take_while(|c| c.is_ascii_digit())
                .collect::<String>().parse::<u64>().unwrap_or(0))
            .collect()
    }
    let (r, c) = (parts(remote), parts(current));
    for i in 0..r.len().max(c.len()) {
        let (rv, cv) = (*r.get(i).unwrap_or(&0), *c.get(i).unwrap_or(&0));
        if rv != cv { return rv > cv; }
    }
    false
}

/// Nombre del artefacto de actualización según el SO. En Linux varía además
/// según el formato bundleado: AppImage (auto-actualizable) o .deb (xdg-open
/// al package manager). Detectamos por env APPIMAGE — si el launcher actual
/// corre como AppImage, esperamos un AppImage de update; si no, .deb.
fn update_artifact_path() -> std::path::PathBuf {
    let name: &str = if cfg!(target_os = "windows") {
        "ethernal-update.exe"
    } else if cfg!(target_os = "macos") {
        "ethernal-update.dmg"
    } else {
        if std::env::var("APPIMAGE").is_ok() {
            "ethernal-update.AppImage"
        } else {
            "ethernal-update.deb"
        }
    };
    std::env::temp_dir().join(name)
}

/// SHA-256 de un archivo, leído en chunks (el instalador pesa ~75MB; no lo
/// metemos entero en RAM dos veces). Devuelve hex minúscula.
fn sha256_file(path: &std::path::Path) -> Result<String, String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path)
        .map_err(|e| format!("No se pudo abrir {} para verificar: {}", path.display(), e))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf).map_err(|e| format!("Error leyendo para hash: {}", e))?;
        if n == 0 { break; }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// El API devuelve el checksum como "sha256:abcd...". Nos quedamos solo con el
/// hex en minúscula para comparar.
fn normalize_checksum(c: &str) -> String {
    c.rsplit(':').next().unwrap_or(c).trim().to_lowercase()
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub available: bool,
    pub version: String,
    pub download_url: String,
    pub release_notes: String,
    pub size: u64,
    pub mandatory: bool,
    /// SHA-256 esperado del .exe (sin prefijo "sha256:"). Vacío si el server no
    /// lo proporcionó. CR2: se verifica antes de ejecutar el instalador.
    pub checksum: String,
}

#[derive(Serialize, Deserialize, Debug)]
struct GitHubRelease {
    tag_name: String,
    name: String,
    body: String,
    assets: Vec<GitHubAsset>,
    prerelease: bool,
}

#[derive(Serialize, Deserialize, Debug)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[tauri::command]
pub async fn get_app_version() -> Result<String, String> {
    // Obtener la versión desde el archivo Cargo.toml o desde las variables de entorno
    let version = env!("CARGO_PKG_VERSION");
    Ok(version.to_string())
}

#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateInfo, String> {
    // macOS: la API usa un modelo "1 release por versión" que no puede servir
    // Win + mac-arm + mac-intel a la vez. En su lugar leemos el manifest oficial
    // del sitio (TLS, dominio hardcodeado) y elegimos el .dmg por arquitectura.
    // Windows/Linux: ruta API intacta (cero cambios, cero riesgo).
    #[cfg(target_os = "macos")]
    { check_for_updates_macos().await }
    #[cfg(not(target_os = "macos"))]
    { check_for_updates_api().await }
}

/// macOS: resuelve la última versión y el .dmg correcto por arquitectura desde
/// el version.json oficial del sitio. El checksum SHA-256 viaja en el mismo
/// manifest (lo escribe deploy-macos.mjs); download_update lo verifica.
#[cfg(target_os = "macos")]
async fn check_for_updates_macos() -> Result<UpdateInfo, String> {
    let current_version = get_app_version().await?;
    let none = |v: String| UpdateInfo {
        available: false, version: v, download_url: String::new(),
        release_notes: String::new(), size: 0, mandatory: false, checksum: String::new(),
    };
    let client = reqwest::Client::new();
    let resp = match client.get(MAC_VERSION_MANIFEST).send().await {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => { println!("[mac-update] manifest HTTP {}", r.status()); return Ok(none(current_version)); }
        Err(e) => { println!("[mac-update] red: {}", e); return Ok(none(current_version)); }
    };
    let data: serde_json::Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => { println!("[mac-update] manifest no-JSON: {}", e); return Ok(none(current_version)); }
    };
    let latest = data.get("version").and_then(|v| v.as_str()).unwrap_or("");
    if latest.is_empty() || !version_gt(latest, &current_version) {
        return Ok(none(current_version));
    }
    // aarch64 => macArm/macArmSha256 ; x86_64 => macIntel/macIntelSha256
    let (file_key, sha_key) = if cfg!(target_arch = "aarch64") {
        ("macArm", "macArmSha256")
    } else {
        ("macIntel", "macIntelSha256")
    };
    let file = data.get(file_key).and_then(|v| v.as_str()).unwrap_or("");
    let checksum = data.get(sha_key).and_then(|v| v.as_str())
        .map(normalize_checksum).unwrap_or_default();
    if file.is_empty() {
        println!("[mac-update] manifest sin {} — no hay build para esta arquitectura", file_key);
        return Ok(none(current_version));
    }
    if checksum.is_empty() {
        // Fail-closed: sin checksum no se actualiza (igual que Windows / A-3).
        println!("[mac-update] manifest sin {} — abortado (sin checksum)", sha_key);
        return Ok(none(current_version));
    }
    let download_url = format!("{}downloads/{}", OFFICIAL_WEB_PREFIX, file);
    println!("[mac-update] disponible: {} -> {}", latest, download_url);
    Ok(UpdateInfo {
        available: true,
        version: latest.to_string(),
        download_url,
        release_notes: data.get("notes").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        size: 0,
        mandatory: true,
        checksum,
    })
}

#[cfg(not(target_os = "macos"))]
async fn check_for_updates_api() -> Result<UpdateInfo, String> {
    let current_version = get_app_version().await?;
    println!("Verificando actualizaciones para la versión: {}", current_version);

    let client = reqwest::Client::new();
    // Cross-platform: declarar la plataforma para que el server NO ofrezca el
    // binario de otro SO (un macOS no debe recibir el .exe de Windows).
    // Linux: distinguir entre AppImage (auto-actualizable, soporta swap +
    // relaunch) e instalación .deb (NO auto-actualizable — el server le manda
    // el .deb pero el flow termina abriendo el package manager para que el
    // usuario meta su password). La señal es la env var `APPIMAGE` que el
    // runtime de AppImage setea automáticamente al lanzar.
    let platform: String = if cfg!(target_os = "windows") {
        "windows".to_string()
    } else if cfg!(target_os = "macos") {
        "macos".to_string()
    } else {
        if std::env::var("APPIMAGE").is_ok() {
            "linux-appimage".to_string()
        } else {
            "linux-deb".to_string()
        }
    };
    let url = format!(
        "https://api.ethernalstudios.com/api/updates/check?currentVersion={}&platform={}",
        current_version, platform
    );
    
    match client.get(&url).send().await {
        Ok(response) => {
            if response.status().is_success() {
                match response.json::<serde_json::Value>().await {
                    Ok(data) => {
                        let available = data.get("available").and_then(|v| v.as_bool()).unwrap_or(false);
                        
                        if !available {
                            return Ok(UpdateInfo {
                                available: false,
                                version: current_version,
                                download_url: String::new(),
                                release_notes: String::new(),
                                size: 0,
                                mandatory: false,
                                checksum: String::new(),
                            });
                        }

                        let latest_version = data.get("latestVersion").and_then(|v| v.as_str()).unwrap_or("");
                        let download_url = data.get("downloadUrl").and_then(|v| v.as_str()).unwrap_or("");
                        let release_notes = data.get("releaseNotes").and_then(|v| v.as_str()).unwrap_or("");
                        let size = data.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
                        let mandatory = data.get("mandatory").and_then(|v| v.as_bool()).unwrap_or(false);
                        let checksum = data.get("checksum").and_then(|v| v.as_str())
                            .map(normalize_checksum).unwrap_or_default();

                        println!("Versión más reciente encontrada: {}", latest_version);
                        if checksum.is_empty() {
                            println!("[CR2] AVISO: el server no envió checksum para {} — el .exe no se podrá verificar", latest_version);
                        }

                        Ok(UpdateInfo {
                            available: true,
                            version: latest_version.to_string(),
                            download_url: download_url.to_string(),
                            release_notes: release_notes.to_string(),
                            size,
                            mandatory,
                            checksum,
                        })
                    }
                    Err(e) => {
                        println!("Error parseando respuesta de actualización: {}", e);
                        Err(format!("Error parseando respuesta: {}", e))
                    }
                }
            } else {
                println!("El servidor respondió con error al verificar actualizaciones: {}", response.status());
                Ok(UpdateInfo {
                    available: false,
                    version: current_version,
                    download_url: String::new(),
                    release_notes: String::new(),
                    size: 0,
                    mandatory: false,
                    checksum: String::new(),
                })
            }
        }
        Err(e) => {
            println!("Error de red verificando actualizaciones: {}", e);
            Ok(UpdateInfo {
                available: false,
                version: current_version,
                download_url: String::new(),
                release_notes: String::new(),
                size: 0,
                mandatory: false,
                checksum: String::new(),
            })
        }
    }
}

use tauri::Emitter;
use std::io::Write as _;

#[tauri::command]
pub async fn download_update(app: tauri::AppHandle) -> Result<String, String> {
    // C-1: NO se aceptan url ni checksum del frontend. Se resuelven desde el
    // API oficial (check_for_updates → https://api.ethernalstudios.com sobre
    // TLS, endpoint hardcodeado). Un renderer comprometido ya no puede pedir
    // que se descargue su .exe ni auto-validar su propio hash.
    let info = check_for_updates().await?;
    if !info.available {
        return Err("No hay actualización disponible".to_string());
    }
    let url = info.download_url;
    let expected = normalize_checksum(&info.checksum);

    // Defensa en profundidad: la URL autoritativa debe ser de un dominio
    // oficial. En Windows/Linux es la API; en macOS el .dmg vive en el sitio
    // oficial (ambos hardcodeados, TLS).
    if !url.starts_with(OFFICIAL_API_PREFIX) && !url.starts_with(OFFICIAL_WEB_PREFIX) {
        return Err(format!("URL de actualización no oficial rechazada: {}", url));
    }
    // A-3 fail-closed: sin checksum del API no se descarga nada.
    if expected.is_empty() {
        return Err("El API no proporcionó checksum — actualización abortada (CR2/A-3).".to_string());
    }

    println!("Descargando actualización desde: {}", url);

    // Timeouts para que una descarga colgada (p. ej. el endpoint S3 de R2
    // inalcanzable en cierta red) falle con error en vez de quedarse en 0% para
    // siempre. connect_timeout cubre el caso mas comun (la conexion a R2 nunca
    // se establece); read_timeout corta si el stream se estanca sin bytes
    // nuevos. NO ponemos timeout TOTAL para no matar descargas
    // lentas-pero-en-progreso (el AppImage pesa ~380MB).
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(30))
        .read_timeout(std::time::Duration::from_secs(90))
        .build()
        .map_err(|e| e.to_string())?;
    let mut response = client.get(&url).send().await.map_err(|e| e.to_string())?;

    if !response.status().is_success() {
        return Err(format!("Error descargando actualización: {}", response.status()));
    }

    let total_size = response.content_length().unwrap_or(0);
    println!("Tamaño de la actualización: {} bytes", total_size);

    // Obtener el directorio temporal
    let update_file = update_artifact_path(); // por-OS: .exe/.dmg/.AppImage

    // Preparar el archivo de destino
    let mut file = std::fs::File::create(&update_file).map_err(|e| e.to_string())?;

    // Descargar en fragmentos (chunks) y emitir progreso en tiempo real
    let mut downloaded: u64 = 0;
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        downloaded += chunk.len() as u64;

        if total_size > 0 {
            let percentage = (downloaded as f64 / total_size as f64) * 100.0;
            let _ = app.emit("update-download-progress", percentage);
        }
    }
    // Cerrar el archivo (flush) antes de hashearlo.
    drop(file);

    println!("Descarga completada: {} bytes", downloaded);

    // CR2: verificar el SHA-256 del .exe contra el hash que el API oficial
    // declaró (no R2, no frontend). El binario baja por 302 a R2; si el edge
    // estuviera comprometido, el hash de referencia (del API sobre TLS) lo
    // detecta.
    let actual = sha256_file(&update_file)?;
    if !actual.eq_ignore_ascii_case(&expected) {
        let _ = std::fs::remove_file(&update_file);
        eprintln!("[CR2] SHA-256 del instalador NO coincide: esperado={} obtenido={} — DESCARGA RECHAZADA", expected, actual);
        return Err(format!(
            "La verificación de integridad del instalador falló (SHA-256 no coincide). \
             Descarga abortada por seguridad. esperado={} obtenido={}",
            expected, actual
        ));
    }
    // C-1: registrar el checksum verificado (fuente confiable: API oficial)
    // para que install_update SOLO confíe en esto, no en argumentos del JS.
    *VERIFIED_UPDATE.lock().map_err(|_| "lock envenenado".to_string())? = Some(expected.clone());
    println!("[CR2] Instalador verificado correctamente (SHA-256 OK)");
    Ok(update_file.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn install_update() -> Result<(), String> {
    println!("Instalando actualización...");

    let update_file = update_artifact_path(); // por-OS: .exe/.dmg/.AppImage

    if !update_file.exists() {
        return Err("Archivo de actualización no encontrado".to_string());
    }

    // C-1: el checksum NO se recibe del frontend. Se usa el que download_update
    // verificó contra el API oficial en esta sesión. Si no existe (no se
    // descargó/verificó), NO se ejecuta nada — un install_update() directo
    // desde un renderer comprometido no tiene un hash confiable que usar.
    let expected = {
        let g = VERIFIED_UPDATE.lock().map_err(|_| "lock envenenado".to_string())?;
        g.clone().ok_or_else(|| {
            "No hay una actualización verificada en esta sesión — ejecución abortada (C-1).".to_string()
        })?
    };

    // CR2 (defensa TOCTOU): el .exe estuvo en %TEMP% (carpeta escribible por
    // cualquier proceso del usuario) entre la descarga y este momento.
    // Re-verificamos el SHA-256 JUSTO antes de ejecutarlo.
    let actual = sha256_file(&update_file)?;
    if !actual.eq_ignore_ascii_case(&expected) {
        let _ = std::fs::remove_file(&update_file);
        eprintln!("[CR2] El instalador en %TEMP% fue manipulado (SHA-256 no coincide) — instalación abortada");
        return Err(
            "El instalador no pasó la verificación de integridad justo antes de \
             ejecutarse (posible manipulación). Instalación abortada por seguridad."
                .to_string(),
        );
    }
    println!("[CR2] Re-verificación SHA-256 OK — ejecutando instalador");

    // Cerrar Bigotes Anticheat (bigotes_anticheat) ANTES de instalar. Si quedó huérfano de
    // una sesión previa (o del pre-warm de versiones viejas ≤0.9.49), el instalador NSIS
    // de Windows no puede sobrescribir resources/bigotes/bigotes_anticheat.exe →
    // "Error opening file for writing" (Abort/Retry/Ignore). El instalador (0.9.44+)
    // además lo mata en su hook NSIS_HOOK_PREINSTALL como red de seguridad.
    crate::bigotes_spawn::kill_all_bigotes();
    #[cfg(target_os = "windows")]
    std::thread::sleep(std::time::Duration::from_millis(800)); // dar tiempo a soltar el handle

    // En Windows, ejecutar el instalador
    #[cfg(target_os = "windows")]
    {
        let result = Command::new(&update_file)
            .spawn();
            
        match result {
            Ok(_) => {
                println!("Instalador ejecutado exitosamente");
                std::process::exit(0);
            }
            Err(e) => {
                println!("Error ejecutando instalador: {}", e);
                Err(format!("Error ejecutando instalador: {}", e))
            }
        }
    }
    
    // Linux: actualización AUTOMÁTICA para AppImage (swap + relaunch). El .deb
    // sigue cayendo a xdg-open porque dpkg requiere sudo y no podemos hacerlo
    // sin intervención del usuario. AppImage es atómico: el SquashFS está
    // cargado en RAM al inicio, así que sobreescribir el archivo en disco
    // mientras corre es seguro (el proceso actual sigue viendo el viejo).
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        use std::os::unix::fs::PermissionsExt;
        use std::path::PathBuf;

        // Si NO estamos corriendo desde AppImage (instalación via .deb sin
        // env APPIMAGE), no podemos hacer swap in-place — caemos al fallback
        // que abre el archivo descargado con xdg-open (gestor de paquetes
        // del usuario o el AppImage launcher).
        let current_appimage = match std::env::var("APPIMAGE") {
            Ok(path) if !path.is_empty() => PathBuf::from(path),
            _ => {
                println!("[linux-update] no es AppImage (APPIMAGE env vacía) → fallback xdg-open");
                // env clean: AppImage envenena LD_LIBRARY_PATH/GIO_MODULE_DIR/
                // WEBKIT_* y xdg-open (script bash) llama a gio/dbus-launch del
                // sistema que mueren cargando NUESTRAS libs. Cleanup obligatorio.
                let mut c = Command::new("xdg-open");
                c.arg(&update_file);
                for var in &[
                    "LD_LIBRARY_PATH","LD_PRELOAD","GIO_MODULE_DIR","GST_PLUGIN_PATH",
                    "GST_PLUGIN_SYSTEM_PATH","GST_PLUGIN_SYSTEM_PATH_1_0","GST_PLUGIN_SCANNER",
                    "GTK_PATH","GTK_EXE_PREFIX","GTK_DATA_PREFIX",
                    "GDK_PIXBUF_MODULE_FILE","GDK_PIXBUF_MODULEDIR",
                    "WEBKIT_FORCE_SANDBOX","WEBKIT_DISABLE_COMPOSITING_MODE","WEBKIT_EXEC_PATH",
                    "FONTCONFIG_PATH","FONTCONFIG_FILE","XDG_DATA_DIRS_OVERRIDE",
                    "APPIMAGE","APPDIR","OWD","ARGV0",
                ] { c.env_remove(var); }
                c.stdin(std::process::Stdio::null())
                 .stdout(std::process::Stdio::null())
                 .stderr(std::process::Stdio::null());
                return match c.spawn() {
                    Ok(_) => { std::process::exit(0); }
                    Err(e) => Err(format!("No se pudo abrir el instalador: {}", e)),
                };
            }
        };

        // Sanity-check: el dir donde vive el AppImage debe ser escribible.
        // Si está en /opt o /usr/local/bin necesitaríamos sudo → no podemos.
        let parent_dir = current_appimage.parent()
            .ok_or_else(|| format!("AppImage sin directorio padre: {}", current_appimage.display()))?;
        let writable = parent_dir.metadata()
            .ok()
            .and_then(|m| {
                // Test escritura real con un tempfile en el dir
                let test = parent_dir.join(format!(".ethernal-update-test-{}", std::process::id()));
                let result = std::fs::write(&test, b"x").is_ok();
                let _ = std::fs::remove_file(&test);
                if result { Some(()) } else { let _ = m; None }
            })
            .is_some();

        if !writable {
            println!("[linux-update] dir {} no escribible → fallback xdg-open", parent_dir.display());
            return match Command::new("xdg-open").arg(&update_file).spawn() {
                Ok(_) => { std::process::exit(0); }
                Err(e) => Err(format!("No se pudo abrir el instalador: {}", e)),
            };
        }

        // Plan: script bash detached que espera a que MUERA este proceso,
        // sobreescribe el AppImage, le da +x, lo relanza.
        let current_pid = std::process::id();
        let current_path = current_appimage.to_string_lossy().to_string();
        let new_path = update_file.to_string_lossy().to_string();

        // Single-quotes para escapar paths con espacios (los .AppImage de
        // Tauri tienen el productName en el nombre — "Ethernal Client" tiene
        // un espacio). Reemplazamos comillas simples por '\'' para safety.
        let q = |s: &str| s.replace('\'', "'\\''");
        let script = format!(
            "#!/bin/bash\n\
             # Esperar a que el launcher viejo (pid {pid}) muera.\n\
             # Damos hasta 30s; después seguimos igual (defensa por si proceso \n\
             # padre no termina).\n\
             for i in $(seq 1 60); do\n\
             \tif ! kill -0 {pid} 2>/dev/null; then break; fi\n\
             \tsleep 0.5\n\
             done\n\
             # Pausa extra para que SquashFS libere handles (defensive).\n\
             sleep 1\n\
             # Backup del AppImage actual por si el swap falla y queremos rollback.\n\
             cp -f '{cur}' '{cur}.bak' 2>/dev/null || true\n\
             # Reemplazo atómico: mv si están en el mismo FS, cp -f si no.\n\
             if ! mv -f '{new}' '{cur}' 2>/dev/null; then\n\
             \tcp -f '{new}' '{cur}' && rm -f '{new}'\n\
             fi\n\
             chmod +x '{cur}'\n\
             # Rollback si el AppImage nuevo no es ejecutable.\n\
             if [ ! -x '{cur}' ]; then\n\
             \tmv -f '{cur}.bak' '{cur}' 2>/dev/null\n\
             fi\n\
             rm -f '{cur}.bak' 2>/dev/null\n\
             # Relanzar el AppImage nuevo desacoplado de este script.\n\
             nohup '{cur}' >/dev/null 2>&1 &\n\
             disown\n\
             # Self-delete del script.\n\
             rm -f \"$0\"\n",
            pid = current_pid, cur = q(&current_path), new = q(&new_path),
        );

        let script_path = std::env::temp_dir().join(format!("ethernal-update-{}.sh", current_pid));
        std::fs::write(&script_path, &script)
            .map_err(|e| format!("Error escribiendo script de update: {}", e))?;
        std::fs::set_permissions(&script_path, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("Error chmod script: {}", e))?;

        // Spawn detached con setsid para que sobreviva a nuestro exit.
        match Command::new("setsid").arg("bash").arg(&script_path).spawn() {
            Ok(_) => {
                println!("[linux-update] swap script lanzado → saliendo para que reemplace el AppImage");
                std::process::exit(0);
            }
            Err(_) => {
                // Fallback sin setsid si no está disponible (busybox, etc).
                match Command::new("bash").arg(&script_path).spawn() {
                    Ok(_) => {
                        println!("[linux-update] swap script lanzado (sin setsid) → saliendo");
                        std::process::exit(0);
                    }
                    Err(e) => Err(format!("No se pudo lanzar script de update: {}", e)),
                }
            }
        }
    }

    // macOS: actualización AUTOMÁTICA (mismo funcionamiento que Windows). El
    // .dmg ya está verificado por SHA-256 arriba. Montamos el dmg y un script
    // DESACOPLADO espera a que esta app cierre, reemplaza el .app instalado en
    // sitio, le quita la cuarentena de Gatekeeper y relanza. Si CUALQUIER paso
    // falla → fallback a abrir el .dmg (comportamiento anterior): nunca peor.
    #[cfg(target_os = "macos")]
    {
        use std::path::{Path, PathBuf};

        // Bundle .app instalado: subir desde current_exe hasta el componente .app
        fn installed_app_bundle() -> Option<PathBuf> {
            let exe = std::env::current_exe().ok()?;
            let mut p: &Path = exe.as_path();
            while let Some(parent) = p.parent() {
                if parent.extension().and_then(|e| e.to_str()) == Some("app") {
                    return Some(parent.to_path_buf());
                }
                p = parent;
            }
            None
        }

        let fallback_open = |dmg: &Path| -> Result<(), String> {
            match Command::new("open").arg(dmg).spawn() {
                Ok(_) => {
                    println!("[mac-update] fallback: .dmg abierto para instalación manual");
                    std::process::exit(0);
                }
                Err(e) => Err(format!("No se pudo abrir el instalador: {}", e)),
            }
        };

        let dest_app = match installed_app_bundle() {
            Some(p) => p,
            None => {
                eprintln!("[mac-update] no se pudo ubicar el .app instalado — fallback");
                return fallback_open(&update_file);
            }
        };

        // Mountpoint único y limpio en temp.
        let mnt = std::env::temp_dir().join("ethernal-update-mnt");
        let _ = std::fs::remove_dir_all(&mnt);
        if let Err(e) = std::fs::create_dir_all(&mnt) {
            eprintln!("[mac-update] no se pudo crear mountpoint: {} — fallback", e);
            return fallback_open(&update_file);
        }

        // Montar el dmg ya verificado por SHA-256.
        let attach = Command::new("hdiutil")
            .args(["attach", "-nobrowse", "-noverify", "-quiet"])
            .arg(&update_file)
            .arg("-mountpoint").arg(&mnt)
            .status();
        match attach {
            Ok(s) if s.success() => {}
            _ => {
                eprintln!("[mac-update] hdiutil attach falló — fallback");
                return fallback_open(&update_file);
            }
        }

        // Localizar el .app dentro del volumen montado.
        let src_app = std::fs::read_dir(&mnt).ok().and_then(|rd| {
            rd.filter_map(|e| e.ok().map(|e| e.path()))
                .find(|p| p.extension().and_then(|x| x.to_str()) == Some("app"))
        });
        let src_app = match src_app {
            Some(p) => p,
            None => {
                eprintln!("[mac-update] no se encontró .app en el dmg — desmontando y fallback");
                let _ = Command::new("hdiutil").args(["detach", "-quiet"]).arg(&mnt).status();
                return fallback_open(&update_file);
            }
        };

        // Script de swap desacoplado. TODO se pasa por argv (sin shell, sin
        // interpolación) → sin inyección. Si el cp falla (permisos), abre el
        // .dmg para que el usuario arrastre manualmente: jamás sin salida.
        let script_path = std::env::temp_dir().join("ethernal-mac-swap.sh");
        let script = "#!/bin/bash\n\
PID=\"$1\"; SRC=\"$2\"; DEST=\"$3\"; MNT=\"$4\"; DMG=\"$5\"; SELF=\"$6\"\n\
for _ in $(seq 1 100); do kill -0 \"$PID\" 2>/dev/null || break; sleep 0.3; done\n\
ok=1\n\
rm -rf \"$DEST\" 2>/dev/null && cp -R \"$SRC\" \"$DEST\" 2>/dev/null || ok=0\n\
if [ \"$ok\" = \"1\" ]; then\n\
  # Antes: -dr com.apple.quarantine. Cambiado a -cr (clear all) porque\n\
  # algunos macOS recientes (14+) ponen attrs adicionales como\n\
  # com.apple.provenance que también disparan el \"damaged\" de Gatekeeper.\n\
  # -cr limpia TODOS los xattrs recursivo: garantiza que el .app arranque.\n\
  xattr -cr \"$DEST\" 2>/dev/null\n\
  hdiutil detach \"$MNT\" -quiet 2>/dev/null\n\
  rm -f \"$DMG\" 2>/dev/null\n\
  open \"$DEST\"\n\
else\n\
  hdiutil detach \"$MNT\" -quiet 2>/dev/null\n\
  open \"$DMG\"\n\
fi\n\
rm -f \"$SELF\"\n";
        if let Err(e) = std::fs::write(&script_path, script) {
            eprintln!("[mac-update] no se pudo escribir el script: {} — fallback", e);
            let _ = Command::new("hdiutil").args(["detach", "-quiet"]).arg(&mnt).status();
            return fallback_open(&update_file);
        }
        let _ = Command::new("chmod").arg("+x").arg(&script_path).status();

        let pid = std::process::id().to_string();
        match Command::new("/bin/bash")
            .arg(&script_path)
            .arg(&pid)
            .arg(&src_app)
            .arg(&dest_app)
            .arg(&mnt)
            .arg(&update_file)
            .arg(&script_path)
            .spawn()
        {
            Ok(_) => {
                println!("[mac-update] swap lanzado; cerrando para reemplazar el .app");
                std::process::exit(0);
            }
            Err(e) => {
                eprintln!("[mac-update] no se pudo lanzar el swap: {} — fallback", e);
                let _ = Command::new("hdiutil").args(["detach", "-quiet"]).arg(&mnt).status();
                fallback_open(&update_file)
            }
        }
    }
}

#[tauri::command]
pub async fn restart_app() -> Result<(), String> {
    println!("Reiniciando aplicación...");
    
    let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;
    
    // Ejecutar la aplicación actual en segundo plano
    let result = Command::new(&current_exe)
        .spawn();
    
    match result {
        Ok(_) => {
            println!("Nueva instancia iniciada");
            // Terminar la instancia actual
            std::process::exit(0);
        }
        Err(e) => {
            println!("Error reiniciando aplicación: {}", e);
            Err(format!("Error reiniciando aplicación: {}", e))
        }
    }
}

// Función auxiliar para comparar versiones
fn is_newer_version(remote_version: &str, current_version: &str) -> bool {
    // Implementación básica de comparación de versiones
    // En producción, usarías una librería como semver
    
    // Remover el prefijo "v" si existe
    let remote = remote_version.trim_start_matches('v');
    let current = current_version.trim_start_matches('v');
    
    // Comparación simple por strings (funciona para versiones como 1.0.0, 1.0.1, etc.)
    remote > current
}

// Función para verificar si hay actualizaciones críticas
#[tauri::command]
pub async fn check_critical_updates() -> Result<bool, String> {
    println!("🚨 Verificando actualizaciones críticas (desactivado)...");
    Ok(false)
}

// Función para obtener información de la versión actual
#[tauri::command]
pub async fn get_version_info() -> Result<serde_json::Value, String> {
    let version = get_app_version().await?;
    
    let info = serde_json::json!({
        "version": version,
        "build_date": std::env::var("VERGEN_BUILD_DATE").unwrap_or_else(|_| "unknown".to_string()),
        "git_commit": std::env::var("VERGEN_GIT_SHA").unwrap_or_else(|_| "unknown".to_string()),
        "target": std::env::var("TARGET").unwrap_or_else(|_| "unknown".to_string()),
        "rust_version": std::env::var("VERGEN_RUSTC_SEMVER").unwrap_or_else(|_| "unknown".to_string())
    });
    
    Ok(info)
}

#[tauri::command]
pub fn prepare_for_update() {
    println!("[updater] Preparando para actualización: cerrando procesos auxiliares");
    crate::bigotes_spawn::kill_all_bigotes();
}
