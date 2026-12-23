// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
use tauri::Emitter;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::fs;
use std::process::Command;
use sha2::{Sha256, Digest as Sha256Digest};
use sha1::Sha1;
use std::io::{Read, Write, BufWriter, BufReader};
use zip::{ZipWriter, ZipArchive};
use zip::write::FileOptions;
use chrono::{DateTime, Utc, Local};
use base64::Engine;
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use std::collections::HashMap;
use std::sync::LazyLock;
use arboard::Clipboard;
use image;

mod auth;
use auth::{AuthState, auth_begin, auth_poll, get_access_token, get_current_profile, refresh_user_info, initialize_auth_state_command, clear_auth_session, check_user_ban_status, admin_self_unban, admin_self_activate, get_user_capes, activate_cape, deactivate_cape, apply_skin, get_current_skin, invalidate_skin_cache};
mod fabric;
mod fabric_detector;
// En `test` se compila en todos los sistemas: su lógica de decisión es pura y se prueba también en Windows.
#[cfg(any(target_os = "linux", test))]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod graphics_state;
mod graphics_report;
mod boot_probe;
mod paint_probe;
mod video_server;
// use fabric_detector::{ModAnalyzer, ModAnalysisResult}; // Comentado temporalmente hasta que se usen
mod launch;
mod capture_metadata;
mod capture_sources;
mod capture_video;
mod assets;
mod java_config;
mod config;
use config::{LauncherConfig, detect_java_installations};
mod updater;
mod discord_rpc;
mod java_runtime;
mod minecraft_window_style;
mod capes_state;
use capes_state::{write_capes_state, read_capes_state, get_capes_state_path, capes_state_path};
mod bigotes_spawn;
// Espera al Bigotes con plazo de inactividad y progreso (std puro, también en Windows).
mod bigotes_wait;
// Dónde vive el socket Unix del Bigotes (solo Linux y macOS; en Windows hay un pipe nombrado).
#[cfg(unix)]
mod bigotes_sock;
use bigotes_spawn::{try_spawn_bigotes, BigotesHandle, SpawnOptions};
mod cape_agent;
mod library_prune;
// Estado del launcher por instancia (pid, perfil de Fabric, marcadores, logs de Bigotes) fuera de la
// carpeta del juego, junto al modpack cifrado de Bigotes.
mod instance_state;
mod sp_policy;
mod crash_reporter;
mod linux_debug;
use java_runtime::ensure_java_21;
use discord_rpc::{init_discord_rpc, get_discord_rpc_manager, DiscordRpcState};

// RUTA ANTIGUA DEL BUNDLE — SIN CIFRAR. El nombre dice lo que hace.
//
// Esto NO descifra nada y nunca lo hizo: `getEncryptedBundle`
// (server/src/services/mods.ts) devuelve la columna `data` CRUDA, y esta
// función devolvía la entrada tal cual bajo el nombre `decrypt_bundle_in_memory`.
// El endpoint `/api/mods/key` entrega una clave que no abre nada.
//
// El peligro no era la falta de cifrado, era la ETIQUETA: tres llamadas y un
// endpoint sostenían una falsa sensación de seguridad. Renombrado para que
// nadie vuelva a leer "decrypt" y dé por hecho que hay confidencialidad.
//
// NO se implementa cifrado aquí a propósito: sería un SEGUNDO sistema
// criptográfico paralelo. La ruta buena ya existe y es Bigotes —
// `.ethmodpkg` con AES-256-GCM y HMAC de verdad (bigotes/src/bundle/format.cpp,
// server/src/services/ethmodpkg.ts). Lo correcto es retirar esta ruta cuando
// Bigotes cubra todas las plataformas; hoy no lo hace (es sólo Windows), así
// que se deja funcionando pero sin mentir sobre lo que ofrece.
mod mods_mem {
    pub fn read_bundle_plaintext(bundle_data: &[u8], _key: &str) -> Result<Vec<u8>, String> {
        eprintln!(
            "[mods] AVISO: bundle servido SIN CIFRAR por la ruta antigua ({} bytes). \
             La confidencialidad sólo la da Bigotes (.ethmodpkg).",
            bundle_data.len()
        );
        Ok(bundle_data.to_vec())
    }
}

// El sistema secure_mods (RAM bridge) fue eliminado. Los mods ahora viven
// exclusivamente dentro del fabric-loader+local.jar en resources/, y el
// EmbeddedModsFinder del loader los carga desde ahí al arrancar Java.

#[derive(serde::Serialize, Clone)]
struct DownloadProgress {
    stage: String,
    message: String,
    current: u64,
    total: u64,
    percent: u8,
}

fn emit_progress(window: &Option<tauri::Window>, stage: &str, message: impl Into<String>, current: u64, total: u64) {
    let Some(w) = window else { return };
    let percent = if total == 0 { 0 } else { ((current as f64 / total as f64) * 100.0).clamp(0.0, 100.0) as u8 };
    let _ = w.emit("download-progress", DownloadProgress {
        stage: stage.to_string(),
        message: message.into(),
        current,
        total,
        percent,
    });
}

/// URL del API. FUENTE ÚNICA DE VERDAD — todos los comandos deben usar esto.
///
/// M4: ANTES el override por env (`VITE_SERVER_URL` / `ETHERNAL_SERVER_URL`)
/// se respetaba TAMBIÉN en builds de release. Un atacante que pudiera setear
/// esa variable (atajo .lnk manipulado, proceso padre con env envenenado,
/// malware ya en la máquina) redirigía un launcher FIRMADO a su propio server
/// y le servía mods/bundles/updates troyanizados que se ejecutan con los
/// privilegios del usuario. En release ahora se IGNORA el env por completo y
/// siempre se usa el endpoint oficial por HTTPS. El override solo existe en
/// builds de desarrollo (para apuntar a un server local).
pub(crate) fn get_server_url() -> String {
    const OFFICIAL: &str = "https://api.ethernalstudios.com";

    if cfg!(debug_assertions) {
        match std::env::var("VITE_SERVER_URL").or_else(|_| std::env::var("ETHERNAL_SERVER_URL")) {
            Ok(url) if !url.trim().is_empty() => url,
            _ => "http://localhost:25470".to_string(),
        }
    } else {
        OFFICIAL.to_string()
    }
}

fn create_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .connect_timeout(std::time::Duration::from_secs(30))
        .tcp_keepalive(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("Error creando cliente HTTP: {}", e))
}

#[allow(dead_code)]
fn create_http_client_long_timeout() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(600))
        .connect_timeout(std::time::Duration::from_secs(60))
        .tcp_keepalive(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("Error creando cliente HTTP: {}", e))
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct MojangProfileResponse {
    id: String,
    name: String,
    properties: Vec<MojangProperty>,
}

#[derive(Debug, Deserialize)]
struct MojangProperty {
    name: String,
    value: String,
}

#[derive(Debug, Deserialize)]
struct MojangTextures {
    #[serde(rename = "SKIN")]
    skin: Option<MojangSkinData>,
    #[serde(rename = "CAPE")]
    #[allow(dead_code)]
    cape: Option<MojangSkinData>,
}

#[derive(Debug, Deserialize)]
struct MojangTexturesData {
    textures: MojangTextures,
}

#[derive(Debug, Deserialize)]
struct MojangSkinData {
    url: String,
}

#[derive(Debug, Serialize, Clone)]
struct MojangSkinInfo {
    skin_url: String,
    texture_hash: String,
}

// Caché para perfiles de Mojang (rate limiting: 600 requests por 10 minutos = 1 request por segundo máximo)
struct CachedMojangProfile {
    info: Option<MojangSkinInfo>,
    timestamp: Instant,
}

static MOJANG_PROFILE_CACHE: LazyLock<Arc<Mutex<HashMap<String, CachedMojangProfile>>>> = 
    LazyLock::new(|| Arc::new(Mutex::new(HashMap::new())));
static LAST_MOJANG_REQUEST: LazyLock<Arc<Mutex<Option<Instant>>>> = 
    LazyLock::new(|| Arc::new(Mutex::new(None)));

pub static ABORT_FLAG: AtomicBool = AtomicBool::new(false);

// True SOLO durante el launch en curso si Bigotes Anticheat arrancó OK (sirve los mods
// a RAM por IPC). En ese caso el horneado de mods en el loader jar se omite —
// los mods de Bigotes Anticheat se usan y el `resources/` del jar es peso muerto. Si el
// Bigotes Anticheat NO arranca, queda false y se hornea como fallback. Se setea antes del
// sync de mods y se resetea después.
pub static BIGOTES_SERVES_MODS: AtomicBool = AtomicBool::new(false);

/// Microsoft access token global. Lo setea `auth.rs` al completar login y lo leen
/// las llamadas HTTP al API del launcher para enviar `Authorization: Bearer <tok>`.
/// El server lo valida contra Mojang antes de aceptar el request.
pub static MC_ACCESS_TOKEN: LazyLock<Arc<Mutex<Option<String>>>> =
    LazyLock::new(|| Arc::new(Mutex::new(None)));

/// Lee el access token actual (o None si no hay sesión).
pub fn get_mc_access_token() -> Option<String> {
    MC_ACCESS_TOKEN.lock().ok().and_then(|g| g.clone())
}

/// Setea el access token (llamado desde auth.rs tras login exitoso).
pub fn set_mc_access_token(token: Option<String>) {
    if let Ok(mut g) = MC_ACCESS_TOKEN.lock() {
        *g = token;
    }
}

/// Helper: añade los headers de autenticación a un RequestBuilder.
/// Incluye `x-staff`, `x-user-uuid` (compat) y `Authorization: Bearer <token>`.
/// El server moderno valida el bearer contra Mojang y deriva la identidad de ahí.
pub fn with_auth_headers(builder: reqwest::RequestBuilder, username: &str) -> reqwest::RequestBuilder {
    let mut b = builder.header("x-staff", username);
    if let Some(token) = get_mc_access_token() {
        b = b.bearer_auth(token);
    }
    b
}

// ============================================================================
// H1: defensa contra path traversal en comandos tauri
// ----------------------------------------------------------------------------
// Varios comandos reciben rutas/nombres desde el frontend (y a veces derivados
// de respuestas del server, p.ej. el nombre de un mod). Sin validación, un
// `..\..\..\` o una ruta absoluta permitía leer/escribir/borrar archivos
// arbitrarios con los privilegios del usuario (sobrescribir el .exe, dropear
// una DLL en Startup, etc.).
// ============================================================================

/// Rechaza rutas con traversal (`..`) o caracteres de control/NUL. NO confina a
/// un sandbox fijo: comandos como write_temp_file escriben legítimamente donde
/// el usuario eligió en el diálogo nativo del SO (guardar un mod en Descargas).
/// Lo que bloqueamos es justo lo que necesitaría un atacante: escapar de esa
/// carpeta con `..` o inyectar bytes de control.
fn reject_unsafe_path(p: &str) -> Result<(), String> {
    if p.trim().is_empty() {
        return Err("Ruta vacía".into());
    }
    if p.chars().any(|c| c == '\0' || (c.is_control() && c != '\t')) {
        return Err("Ruta inválida: contiene caracteres de control".into());
    }
    let norm = p.replace('\\', "/");
    if norm.split('/').any(|seg| seg == "..") {
        return Err("Ruta inválida: traversal '..' no permitido".into());
    }
    Ok(())
}

/// LNCH ALTO: write_temp_file/delete_file aceptan rutas ABSOLUTAS legítimas
/// (el usuario elige dónde guardar en el diálogo nativo). Pero un renderer
/// comprometido podría escribir en sitios de persistencia/RCE. Esto rechaza
/// objetivos peligrosos: carpeta Startup, junto al .exe en ejecución, y dirs
/// de sistema (Windows/System32/Program Files). No es un sandbox perfecto
/// (el modelo "el usuario eligió la ruta" lo impide) pero corta los vectores
/// de persistencia/auto-arranque conocidos.
fn reject_dangerous_write_target(p: &str) -> Result<(), String> {
    let lower = p.replace('\\', "/").to_lowercase();
    const BAD_FRAGMENTS: [&str; 12] = [
        // Windows
        "/microsoft/windows/start menu/programs/startup",
        "/windows/system32",
        "/windows/syswow64",
        "/program files",
        "/programdata/microsoft/windows/start menu",
        "/appdata/roaming/microsoft/windows/start menu",
        // macOS persistencia/sistema
        "/library/launchagents",
        "/library/launchdaemons",
        "/system/",
        "/library/startupitems",
        // Linux persistencia
        "/.config/autostart",
        "/etc/cron",
    ];
    if BAD_FRAGMENTS.iter().any(|f| lower.contains(f)) {
        return Err("Destino no permitido (ubicación sensible del sistema)".into());
    }
    // No escribir junto al ejecutable en ejecución (DLL planting / sobrescritura).
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            let target_abs = std::path::Path::new(p);
            if let Some(parent) = target_abs.parent() {
                if parent == exe_dir {
                    return Err("Destino no permitido (directorio del ejecutable)".into());
                }
            }
        }
    }
    Ok(())
}

/// G-4: valida que un valor sea un componente de ruta simple (instance_id,
/// filename de screenshot, pack_name): sin separadores, sin `..`/`.`, no
/// absoluto. Para los comandos que lo concatenan directamente a una ruta base
/// con PathBuf::push (donde un `..\..\` saldría del sandbox).
fn assert_safe_component(value: &str) -> Result<(), String> {
    let t = value.trim();
    if t.is_empty()
        || t == ".."
        || t == "."
        || t.contains('/')
        || t.contains('\\')
        || t.contains('\0')
        || t.contains("..")
        || std::path::Path::new(t).is_absolute()
    {
        return Err(format!("Valor inválido (posible path traversal): {:?}", value));
    }
    Ok(())
}

/// Une `<base>/<component>` exigiendo que `component` sea un nombre simple
/// (sin separadores, sin `..`/`.`, no absoluto). Para comandos por-instancia
/// donde el componente NUNCA debería ser una sub-ruta. Permite espacios
/// (instancias como "Diminutos V" son válidas).
fn safe_join(base: &std::path::Path, component: &str) -> Result<PathBuf, String> {
    let c = component.trim();
    if c.is_empty()
        || c == ".."
        || c == "."
        || c.contains('/')
        || c.contains('\\')
        || c.contains('\0')
        || std::path::Path::new(c).is_absolute()
    {
        return Err(format!("Nombre inválido (posible path traversal): {:?}", component));
    }
    Ok(base.join(c))
}

macro_rules! check_abort {
    () => {
        if ABORT_FLAG.load(Ordering::SeqCst) {
            println!("[abort] Abort detected, terminating task.");
            return Err("Lanzamiento abortado por el usuario".to_string());
        }
    };
}

const MOJANG_CACHE_DURATION: Duration = Duration::from_secs(300); // 5 minutos de caché
const MOJANG_MIN_REQUEST_INTERVAL: Duration = Duration::from_secs(1); // Mínimo 1 segundo entre requests (600/10min = 1/seg)

// Obtener UUID real de un jugador por su nombre de usuario
#[tauri::command]
async fn get_uuid_from_username(username: String) -> Result<Option<String>, String> {
    let client = create_http_client()?;
    
    let url = format!("https://api.mojang.com/users/profiles/minecraft/{}", username);
    
    let response = client
        .get(&url)
        .header("User-Agent", "EthernalClient/1.0")
        .send()
        .await
        .map_err(|e| format!("Error en la petición a Mojang: {}", e))?;
    
    if !response.status().is_success() {
        if response.status().as_u16() == 204 {
            return Ok(None);
        }
        return Ok(None); // Si no existe el jugador, retornar None
    }
    
    #[derive(Debug, Deserialize)]
    #[allow(dead_code)]
    struct UsernameResponse {
        id: String,
        name: String,
    }
    
    let profile: UsernameResponse = response
        .json()
        .await
        .map_err(|e| format!("Error parseando respuesta de Mojang: {}", e))?;
    
    // Formatear UUID con guiones (Mojang devuelve UUID sin guiones)
    let uuid = if profile.id.len() == 32 {
        format!(
            "{}-{}-{}-{}-{}",
            &profile.id[0..8],
            &profile.id[8..12],
            &profile.id[12..16],
            &profile.id[16..20],
            &profile.id[20..32]
        )
    } else {
        profile.id
    };
    
    Ok(Some(uuid))
}

#[tauri::command]
async fn get_mojang_profile(uuid: String, username: Option<String>) -> Result<Option<MojangSkinInfo>, String> {
    // Verificar rate limiting: máximo 1 request por segundo (600 requests / 10 minutos)
    {
        let wait_time = {
            let last_request = LAST_MOJANG_REQUEST.lock().unwrap();
            if let Some(last) = *last_request {
                let elapsed = last.elapsed();
                if elapsed < MOJANG_MIN_REQUEST_INTERVAL {
                    Some(MOJANG_MIN_REQUEST_INTERVAL - elapsed)
                } else {
                    None
                }
            } else {
                None
            }
        };
        
        if let Some(wait_time) = wait_time {
            println!("[mojang] Rate limit: esperando {}ms antes de la siguiente request", wait_time.as_millis());
            tokio::time::sleep(wait_time).await;
        }
    }
    
    // Generar clave de caché
    let cache_key = format!("{}:{}", uuid, username.as_deref().unwrap_or(""));
    
    // Verificar caché
    {
        let cache = MOJANG_PROFILE_CACHE.lock().unwrap();
        if let Some(cached) = cache.get(&cache_key) {
            let age = cached.timestamp.elapsed();
            if age < MOJANG_CACHE_DURATION {
                println!("[mojang] Usando perfil en caché (edad: {}s)", age.as_secs());
                return Ok(cached.info.clone());
            }
        }
    }
    
    let client = create_http_client()?;
    
    // Si se proporciona un nombre de usuario, intentar obtener el UUID real primero
    // Esto es útil para usuarios offline que ingresaron el nombre de alguien con cuenta premium
    let real_uuid = if let Some(username) = username {
        // Intentar obtener el UUID real del jugador desde la API de Mojang
        let uuid_url = format!("https://api.mojang.com/users/profiles/minecraft/{}", username);
        
        match client
            .get(&uuid_url)
            .header("User-Agent", "EthernalClient/1.0")
            .send()
            .await
        {
            Ok(response) if response.status().is_success() => {
                #[derive(Debug, Deserialize)]
                #[allow(dead_code)]
                struct UsernameResponse {
                    id: String,
                    name: String,
                }
                
                if let Ok(profile) = response.json::<UsernameResponse>().await {
                    // Formatear UUID con guiones (Mojang devuelve UUID sin guiones)
                    let found_uuid = if profile.id.len() == 32 {
                        format!(
                            "{}-{}-{}-{}-{}",
                            &profile.id[0..8],
                            &profile.id[8..12],
                            &profile.id[12..16],
                            &profile.id[16..20],
                            &profile.id[20..32]
                        )
                    } else {
                        profile.id
                    };
                    
                    println!("[mojang] UUID real encontrado para usuario offline '{}': {}", username, found_uuid);
                    found_uuid
                } else {
                    println!("[mojang] No se pudo parsear respuesta para usuario '{}', usando UUID proporcionado", username);
                    uuid
                }
            }
            _ => {
                println!("[mojang] No se encontró UUID real para usuario '{}', usando UUID proporcionado", username);
                uuid
            }
        }
    } else {
        uuid
    };
    
    let url = format!("https://sessionserver.mojang.com/session/minecraft/profile/{}", real_uuid);
    
    let response = client
        .get(&url)
        .header("User-Agent", "EthernalClient/1.0")
        .send()
        .await
        .map_err(|e| format!("Error en la petición a Mojang: {}", e))?;
    
    if !response.status().is_success() {
        if response.status().as_u16() == 204 {
            return Ok(None);
        }
        return Err(format!("Error HTTP {}: {}", response.status(), response.status().canonical_reason().unwrap_or("Unknown")));
    }
    
    let profile: MojangProfileResponse = response
        .json()
        .await
        .map_err(|e| format!("Error parseando respuesta de Mojang: {}", e))?;
    
    let textures_property = profile.properties
        .iter()
        .find(|p| p.name == "textures");
    
    if let Some(property) = textures_property {
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(&property.value)
            .map_err(|e| format!("Error decodificando base64: {}", e))?;
        
        let textures_data: MojangTexturesData = serde_json::from_slice(&decoded)
            .map_err(|e| format!("Error parseando datos de texturas: {}", e))?;
        
        if let Some(skin) = textures_data.textures.skin {
            let skin_url = skin.url;
            let texture_hash = skin_url
                .split('/')
                .last()
                .and_then(|s| s.split('.').next())
                .unwrap_or("")
                .to_string();
            
            let result = Some(MojangSkinInfo {
                skin_url,
                texture_hash,
            });
            
            // Guardar en caché
            {
                let mut cache = MOJANG_PROFILE_CACHE.lock().unwrap();
                cache.insert(cache_key, CachedMojangProfile {
                    info: result.clone(),
                    timestamp: Instant::now(),
                });
                // Limpiar entradas antiguas (más de 1 hora)
                cache.retain(|_, v| v.timestamp.elapsed() < Duration::from_secs(3600));
            }
            
            // Actualizar timestamp de última request
            {
                let mut last_request = LAST_MOJANG_REQUEST.lock().unwrap();
                *last_request = Some(Instant::now());
            }
            
            return Ok(result);
        }
    }
    
    // Guardar resultado None en caché también (para evitar requests repetidas)
    {
        let mut cache = MOJANG_PROFILE_CACHE.lock().unwrap();
        cache.insert(cache_key, CachedMojangProfile {
            info: None,
            timestamp: Instant::now(),
        });
    }
    
    // Actualizar timestamp de última request
    {
        let mut last_request = LAST_MOJANG_REQUEST.lock().unwrap();
        *last_request = Some(Instant::now());
    }
    
    Ok(None)
}

/// Codifica un nombre de archivo original a un nombre numérico codificado
/// Ejemplo: "fabric-api-0.116.7+1.21.1.jar" -> "847263716172839284726371-000029939.jar"
fn encode_mod_filename(original_name: &str) -> String {
    // Usar SHA256 del nombre original para generar un hash consistente
    let mut hasher = Sha256::new();
    hasher.update(original_name.as_bytes());
    let hash = hasher.finalize();
    
    // Convertir los primeros 24 bytes del hash a números (2 dígitos por byte)
    let mut encoded = String::new();
    for (i, byte) in hash.iter().take(12).enumerate() {
        // Usar dos dígitos por byte (00-99)
        let num = *byte as u32;
        encoded.push_str(&format!("{:02}", num % 100));
        
        // Agregar un guión cada 12 dígitos para mejor legibilidad
        if i == 5 {
            encoded.push('-');
        }
    }
    
    // Agregar un sufijo de 9 dígitos basado en los últimos bytes del hash
    let suffix = hash.iter().skip(12).take(4).fold(0u64, |acc, &b| {
        acc.wrapping_mul(100).wrapping_add((b % 100) as u64)
    }) % 1000000000;
    
    // Obtener la extensión del archivo original
    let extension = if let Some(dot_pos) = original_name.rfind('.') {
        &original_name[dot_pos..]
    } else {
        ".jar"
    };
    
    format!("{}-{:09}{}", encoded, suffix, extension)
}

/// No-op: el mapeo de nombres original→codificado se recalcula fresh cada
/// launch a partir de SHA-256(nombre_original) (ver encode_mod_filename, que
/// es determinístico). NO necesitamos persistirlo a disco.
///
/// Antes guardábamos esto en instances/<id>/.mod_names.json. Ese archivo era
/// visible para cualquier usuario con "mostrar archivos ocultos" activado y
/// exponía el mapping COMPLETO de nombres reales → codificados — anulaba la
/// ofuscación del JAR del loader. Lo eliminamos.
///
/// El parámetro mappings se ignora; solo se mantiene la firma para no romper
/// callsites. Por seguridad también borramos cualquier .mod_names.json
/// orfanado de versiones viejas en ambas ubicaciones posibles.
fn save_mod_name_mapping(instance_id: &str, _mappings: &std::collections::HashMap<String, String>) -> Result<(), String> {
    let old_file = {
        let mut p = get_instances_dir();
        p.push(instance_id);
        p.push(".mod_names.json");
        p
    };
    let _ = fs::remove_file(&old_file);
    Ok(())
}

/// No-op: el mapeo se recalcula on-the-fly. Ver save_mod_name_mapping.
fn load_mod_name_mapping(_instance_id: &str) -> Result<std::collections::HashMap<String, String>, String> {
    Ok(std::collections::HashMap::new())
}

fn find_loader_jar(instance_id: &str) -> Option<PathBuf> {
    find_loader_jar_with_version(instance_id, None)
}

fn find_loader_jar_with_version(instance_id: &str, target_version: Option<&str>) -> Option<PathBuf> {
    // El loader vive en %LOCALAPPDATA%\.runtime\<hash>\libraries\net\fabricmc\
    // fabric-loader\... (ver get_libraries_dir). Antes estaba en
    // <instance>\libraries\... pero ese path era visible en Explorer aun con
    // "ocultos" activados → se movió al runtime cache global.
    let mut base_loader_dir = get_libraries_dir(instance_id);
    base_loader_dir.push("net");
    base_loader_dir.push("fabricmc");
    base_loader_dir.push("fabric-loader");
    
    // Si se proporciona una versión específica, buscar solo esa versión
    if let Some(version) = target_version {
        let mut loader_dir = base_loader_dir.clone();
        loader_dir.push(version);
        
        let names = [
            format!("fabric-loader-{}.jar", version),
            format!("fabric-loader-{}+local.jar", version),
        ];
        
        for name in &names {
            let mut jar_path = loader_dir.clone();
            jar_path.push(name);
            if jar_path.exists() {
                println!("Loader encontrado (versión específica {}): {}", version, jar_path.display());
                return Some(jar_path);
            }
        }
        
        println!("Loader versión {} no encontrada para instancia {}", version, instance_id);
        return None;
    }
    
    // Si no se proporciona versión, usar el comportamiento anterior (orden de prioridad)
    let priority_versions = ["0.17.2", "0.16.14"]; // Cambiar orden: 0.17.2 primero
    
    for version in &priority_versions {
        let mut loader_dir = base_loader_dir.clone();
        loader_dir.push(version);
        
        let names = [
            format!("fabric-loader-{}.jar", version),
            format!("fabric-loader-{}+local.jar", version),
        ];
        
        for name in &names {
            let mut jar_path = loader_dir.clone();
            jar_path.push(name);
            if jar_path.exists() {
                println!("Loader encontrado (prioridad): {}", jar_path.display());
                return Some(jar_path);
            }
        }
    }
    
    if !base_loader_dir.exists() {
        println!("Directorio de fabric-loader no existe: {}", base_loader_dir.display());
        return None;
    }
    
    match std::fs::read_dir(&base_loader_dir) {
        Ok(entries) => {
            for entry in entries.flatten() {
                let version_dir = entry.path();
                if version_dir.is_dir() {
                    let version_name = version_dir.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    
                    let jar_patterns = [
                        format!("fabric-loader-{}.jar", version_name),
                        format!("fabric-loader-{}+local.jar", version_name),
                    ];
                    
                    for pattern in &jar_patterns {
                        let mut jar_path = version_dir.clone();
                        jar_path.push(pattern);
                        if jar_path.exists() {
                            println!("Loader encontrado: {}", jar_path.display());
                            return Some(jar_path);
                        }
                    }
                }
            }
        }
        Err(e) => {
            println!("Error leyendo directorio de fabric-loader: {}", e);
        }
    }
    
    println!("No se encontró ningún loader jar para instancia {}", instance_id);
    None
}

async fn ensure_loader_exists(instance_id: &str) -> Result<(), String> {
    let server_url = get_server_url(); // M4: release siempre oficial
    
    // Detectar cambio de loader ANTES de verificar si existe
    let server_loader_version = get_server_loader_version(instance_id).await.ok().flatten();
    let current_loader_version = get_current_loader_version_from_jar(instance_id);
    
    let loader_changed = match (&server_loader_version, &current_loader_version) {
        (Some(server), Some(current)) => server != current,
        (Some(_), None) => true,
        (None, _) => false,
    };
    
    // Si hay cambio de loader, eliminar el loader antiguo
    if loader_changed {
        if let Some(old_version) = &current_loader_version {
            println!("Cambio de loader detectado: {} -> {:?}", 
                old_version,
                server_loader_version.as_deref().unwrap_or("desconocido"));
            println!("Eliminando loader antiguo {}...", old_version);
            
            let mut old_loader_dir = get_libraries_dir(instance_id);
            old_loader_dir.push("net");
            old_loader_dir.push("fabricmc");
            old_loader_dir.push("fabric-loader");
            old_loader_dir.push(old_version);

            if old_loader_dir.exists() {
                println!("Eliminando directorio del loader antiguo: {}", old_loader_dir.display());
                if let Err(e) = std::fs::remove_dir_all(&old_loader_dir) {
                    println!("Error eliminando loader antiguo: {}, continuando de todas formas...", e);
                } else {
                    println!("Loader antiguo {} eliminado exitosamente", old_version);
                }
            } else {
                println!("Directorio del loader antiguo no existe: {}", old_loader_dir.display());
            }
        }
    }
    
    // Verificar si el loader actual existe (después de eliminar el antiguo si hubo cambio)
    // Usar la versión del servidor para buscar el loader correcto
    if find_loader_jar_with_version(instance_id, server_loader_version.as_deref()).is_some() && !loader_changed {
        println!("Loader ya existe para instancia {} (versión: {:?})", instance_id, server_loader_version);
        return Ok(());
    }
    
    println!("Loader no encontrado para instancia {}, intentando descargarlo...", instance_id);
    
    let mut loader_version: Option<String> = None;
    
    println!("Consultando base de datos para obtener versión del loader...");
    let db_url = format!("{}/api/instances/{}/loader-version", server_url, instance_id);
    if let Ok(response) = reqwest::Client::new()
        .get(&db_url)
        .header("x-staff", "TauriClient")
        .send()
        .await
    {
        if response.status().is_success() {
            if let Ok(result) = response.json::<serde_json::Value>().await {
                if let Some(version) = result.get("loaderVersion").and_then(|v| v.as_str()) {
                    loader_version = Some(version.to_string());
                    println!("Versión de loader obtenida desde BD: {}", version);
                }
            }
        } else {
            println!("Error obteniendo versión desde BD (status: {}): {}", response.status(), db_url);
        }
    } else {
        println!("No se pudo conectar al servidor para obtener versión desde BD");
    }
    
    if loader_version.is_none() {
        let fabric_profile_path = instance_state::file(instance_id, "fabric-profile.json");
        if fabric_profile_path.exists() {
            if let Ok(content) = fs::read_to_string(&fabric_profile_path) {
                if let Ok(profile) = serde_json::from_str::<serde_json::Value>(&content) {
                    if let Some(actual_version) = profile.get("actualLoaderVersion").and_then(|v| v.as_str()) {
                        loader_version = Some(actual_version.to_string());
                        println!("Versión de loader obtenida del perfil local: {}", actual_version);
                    } else if let Some(libraries) = profile.get("libraries").and_then(|l| l.as_array()) {
                        for lib in libraries.iter() {
                            if let Some(name) = lib.get("name").and_then(|n| n.as_str()) {
                                if name.contains("fabric-loader") {
                                    let parts: Vec<&str> = name.split(':').collect();
                                    if parts.len() >= 3 {
                                        loader_version = Some(parts[2].to_string());
                                        println!("Versión de loader extraída de librerías del perfil: {}", parts[2]);
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    
    let ensure_url = format!("{}/api/instances/{}/ensure-loader", server_url, instance_id);
    
    println!("Solicitando al servidor que asegure el loader...");
    println!("URL del servidor: {}", server_url);
    println!("URL completa: {}", ensure_url);
    
    let mut request_body = serde_json::json!({});
    if let Some(ref version) = loader_version {
        request_body["loaderVersion"] = serde_json::Value::String(version.clone());
        println!("Enviando versión de loader al servidor: {}", version);
    }
    
    match reqwest::Client::new()
        .post(&ensure_url)
        .header("x-staff", "TauriClient")
        .json(&request_body)
        .send()
        .await
    {
        Ok(response) => {
            if response.status().is_success() {
                if let Ok(result) = response.json::<serde_json::Value>().await {
                    println!("Respuesta completa del servidor: {}", serde_json::to_string_pretty(&result).unwrap_or_else(|_| "Error serializando".to_string()));
                    
                    let final_loader_version = loader_version.as_deref()
                        .or_else(|| result.get("loaderVersion").and_then(|v| v.as_str()))
                        .or_else(|| {
                            println!("No se pudo obtener versión del loader, consultando BD nuevamente...");
                            None
                        })
                        .unwrap_or_else(|| {
                            println!("ERROR: No se pudo obtener versión del loader desde BD ni del servidor. Usando fallback.");
                            "0.17.2"
                        });
                    
                    println!("Versión final del loader a usar: {}", final_loader_version);
                    
                    let download_url = result.get("downloadUrl").and_then(|u| u.as_str());
                    
                    if download_url.is_none() {
                        if let Some(message) = result.get("message").and_then(|m| m.as_str()) {
                            if message.contains("already exists") || message.contains("Loader already exists") {
                                println!("El servidor indica que el loader ya existe, intentando descargarlo directamente...");
                                
                                let mut loader_dir = get_libraries_dir(instance_id);
                                loader_dir.push("net");
                                loader_dir.push("fabricmc");
                                loader_dir.push("fabric-loader");
                                loader_dir.push(final_loader_version);

                                if let Err(e) = std::fs::create_dir_all(&loader_dir) {
                                    return Err(format!("Error creando directorio de loader: {}", e));
                                }
                                
                                let possible_file_names = vec![
                                    format!("fabric-loader-{}.jar", final_loader_version),
                                    format!("fabric-loader-{}+local.jar", final_loader_version),
                                ];
                                
                                for file_name in &possible_file_names {
                                    let loader_path = loader_dir.join(file_name);
                                    let download_url_direct = format!("{}/api/instances/{}/files/libraries/net/fabricmc/fabric-loader/{}/{}",
                                        server_url, instance_id, final_loader_version, file_name);

                                    println!("Intentando descargar desde: {}", download_url_direct);

                                    if let Ok(download_response) = reqwest::Client::new()
                                        .get(&download_url_direct)
                                        .header("x-staff", "TauriClient")
                                        .send()
                                        .await
                                    {
                                        if download_response.status().is_success() {
                                            if let Ok(bytes) = download_response.bytes().await {
                                                if !bytes.is_empty() {
                                                    println!("Guardando loader en: {}", loader_path.display());
                                                    if let Err(e) = std::fs::write(&loader_path, &bytes) {
                                                        println!("Error guardando {}: {}, intentando siguiente...", file_name, e);
                                                        continue;
                                                    }
                                                    
                                                    if loader_path.exists() {
                                                        if let Ok(metadata) = std::fs::metadata(&loader_path) {
                                                            if metadata.len() > 0 && metadata.len() == bytes.len() as u64 {
                                                                println!("Loader descargado y verificado exitosamente: {} ({} bytes)", loader_path.display(), metadata.len());
                                                                if find_loader_jar(instance_id).is_some() {
                                                                    println!("Loader verificado en el sistema de búsqueda");
                                                                    return Ok(());
                                                                } else {
                                                                    println!("Loader guardado pero no encontrado por find_loader_jar");
                                                                    return Ok(());
                                                                }
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        } else {
                                            println!("Error descargando {}: HTTP {}", file_name, download_response.status());
                                        }
                                    }
                                }
                                
                                return Err(format!("No se pudo descargar el loader desde ninguna ruta esperada. El servidor dice que existe pero no se pudo descargar."));
                            }
                        }
                    }
                    
                    if let Some(download_url) = download_url {
                        println!("Descargando loader desde: {}", download_url);
                        println!("Versión de loader a usar: {}", final_loader_version);
                        
                        let mut loader_dir = get_libraries_dir(instance_id);
                        loader_dir.push("net");
                        loader_dir.push("fabricmc");
                        loader_dir.push("fabric-loader");
                        loader_dir.push(final_loader_version);

                        if let Err(e) = std::fs::create_dir_all(&loader_dir) {
                            return Err(format!("Error creando directorio de loader: {}", e));
                        }
                        
                        let full_download_url = if download_url.starts_with("http") {
                            download_url.to_string()
                        } else {
                            format!("{}{}", server_url, download_url)
                        };

                        if let Ok(download_response) = reqwest::Client::new()
                            .get(&full_download_url)
                            .header("x-staff", "TauriClient")
                            .send()
                            .await
                        {
                            if download_response.status().is_success() {
                                if let Ok(bytes) = download_response.bytes().await {
                                    if bytes.is_empty() {
                                        return Err(format!("Error: El loader descargado está vacío (0 bytes)"));
                                    }
                                    
                                    let file_name = result.get("fileName")
                                        .and_then(|n| n.as_str())
                                        .map(|s| s.to_string())
                                        .unwrap_or_else(|| format!("fabric-loader-{}.jar", final_loader_version));
                                    let loader_path = loader_dir.join(&file_name);
                                    
                                    println!("Guardando loader en: {}", loader_path.display());
                                    if let Err(e) = std::fs::write(&loader_path, &bytes) {
                                        return Err(format!("Error guardando loader: {}", e));
                                    }
                                    
                                    println!("Archivo guardado, verificando...");
                                    
                                    if !loader_path.exists() {
                                        return Err(format!("Error: El archivo no existe después de guardarlo: {}", loader_path.display()));
                                    }
                                    
                                    if let Ok(metadata) = std::fs::metadata(&loader_path) {
                                        if metadata.len() == 0 {
                                            return Err(format!("Error: El archivo está vacío después de guardarlo: {}", loader_path.display()));
                                        }
                                        if metadata.len() != bytes.len() as u64 {
                                            return Err(format!("Error: El tamaño del archivo ({}) no coincide con los bytes descargados ({})", metadata.len(), bytes.len()));
                                        }
                                        println!("Loader descargado y verificado exitosamente: {} ({} bytes)", loader_path.display(), metadata.len());
                                        
                                        if find_loader_jar(instance_id).is_some() {
                                            println!("Loader verificado en el sistema de búsqueda");
                                            return Ok(());
                                        } else {
                                            println!("Loader guardado pero no encontrado por find_loader_jar, puede ser un problema de ruta");
                                            return Ok(());
                                        }
                                    } else {
                                        return Err(format!("Error: No se pudo leer metadata del archivo guardado: {}", loader_path.display()));
                                    }
                                } else {
                                    return Err(format!("Error: No se pudieron leer los bytes del loader descargado"));
                                }
                            } else {
                                let status = download_response.status();
                                let error_text = download_response.text().await.unwrap_or_else(|_| "Error desconocido".to_string());
                                return Err(format!("Error descargando loader: HTTP {} - {}", status, error_text));
                            }
                        } else {
                            return Err(format!("Error conectando al servidor para descargar loader"));
                        }
                    } else {
                        println!("Servidor no proporcionó URL de descarga para el loader");
                    }
                }
            } else {
                println!("Error del servidor al asegurar loader: {}", response.status());
            }
        }
        Err(e) => {
            println!("Error conectando al servidor: {}", e);
        }
    }
    
    Err(format!("No se pudo descargar el loader para instancia {}. Por favor, lanza la instancia primero para que se descargue el loader.", instance_id))
}

async fn add_mods_to_loader_jar_batch_with_removal_disk_persistent(
    instance_id: &str,
    mods_to_add: &[(String, Vec<u8>)],
    mods_to_remove: &[String],
    name_mappings: &std::collections::HashMap<String, String>
) -> Result<(), String> {
    let loader_jar_path = match find_loader_jar(instance_id) {
        Some(path) => path,
        None => {
            return Err(format!("No se encontró el loader jar para instancia {}.", instance_id));
        }
    };
    
    println!(" [PERSIST] Iniciando escritura en lote al JAR: {}", loader_jar_path.display());
    
    // 1. Preparar conjunto de nombres a eliminar/reemplazar
    let mut to_remove_set: std::collections::HashSet<String> = mods_to_remove.iter().cloned().collect();
    for (name, _) in mods_to_add {
        to_remove_set.insert(name.clone());
    }
    
    // 2. Crear archivo temporal
    let temp_jar_path = loader_jar_path.with_extension("tmp.jar");
    if temp_jar_path.exists() {
        let _ = fs::remove_file(&temp_jar_path);
    }
    
    {
        let file = fs::File::open(&loader_jar_path).map_err(|e| e.to_string())?;
        let mut archive = ZipArchive::new(file).map_err(|e| e.to_string())?;
        
        let temp_file = fs::File::create(&temp_jar_path).map_err(|e| e.to_string())?;
        let mut zip_writer = ZipWriter::new(temp_file);
        
        // Copiar entradas existentes que no se eliminan/reemplazan
        for i in 0..archive.len() {
            let file_entry = archive.by_index(i).map_err(|e| e.to_string())?;
            let name = file_entry.name().to_string();
            
            let mut should_skip = false;
            if name.starts_with("resources/") {
                let mod_name = name.strip_prefix("resources/").unwrap_or("");
                if to_remove_set.contains(mod_name) {
                    should_skip = true;
                }
            } else if name.starts_with("mods/") {
                let mod_name = name.strip_prefix("mods/").unwrap_or("");
                if to_remove_set.contains(mod_name) {
                    should_skip = true;
                }
            }
            
            if !should_skip {
                zip_writer.raw_copy_file(file_entry).map_err(|e| e.to_string())?;
            }
        }
        
        // Añadir nuevos mods
        for (name, data) in mods_to_add {
            let options = zip::write::FileOptions::default()
                .compression_method(zip::CompressionMethod::Stored); // Sin compresión para mods (ya son JARs)
            
            zip_writer.start_file(format!("resources/{}", name), options).map_err(|e| e.to_string())?;
            zip_writer.write_all(data).map_err(|e| e.to_string())?;
        }
        
        zip_writer.finish().map_err(|e| e.to_string())?;
    }
    
    // 3. Reemplazar original
    fs::remove_file(&loader_jar_path).map_err(|e| e.to_string())?;
    fs::rename(&temp_jar_path, &loader_jar_path).map_err(|e| e.to_string())?;
    
    println!(" [PERSIST] JAR actualizado con {} mods nuevos.", mods_to_add.len());
    Ok(())
}

/// Quita los mods horneados (`resources/*.jar`) del loader jar, dejándolo limpio.
/// Se usa cuando Bigotes Anticheat está activo: con ETH_PIPE seteado el loader sirve los
/// mods cifrados de RAM e ignora `resources/`. Pero si un launch ANTERIOR (con el
/// Bigotes Anticheat caído) horneó los mods PLANOS ahí, quedan en disco extraíbles aunque
/// no se carguen — derrotando el anticheat (el jar contaminado de cientos de MB).
/// Esto los borra para que NINGÚN mod toque el disco en claro. Mantiene las clases
/// del loader, metadata y `resources/.keep`. Devuelve cuántos quitó (0 = ya limpio).
fn strip_baked_mods_from_loader_jar(instance_id: &str) -> Result<usize, String> {
    let loader_jar_path = match find_loader_jar(instance_id) {
        Some(p) => p,
        None => return Ok(0), // sin jar todavía: nada que limpiar
    };

    // Contar primero (evita reescribir el jar en vano si ya está limpio).
    let baked: usize = {
        let file = fs::File::open(&loader_jar_path).map_err(|e| e.to_string())?;
        let mut archive = ZipArchive::new(file).map_err(|e| e.to_string())?;
        let mut n = 0usize;
        for i in 0..archive.len() {
            let entry = archive.by_index(i).map_err(|e| e.to_string())?;
            let name = entry.name();
            if name.starts_with("resources/") && name.ends_with(".jar") { n += 1; }
        }
        n
    };
    if baked == 0 { return Ok(0); }

    let temp_jar_path = loader_jar_path.with_extension("tmp.jar");
    if temp_jar_path.exists() { let _ = fs::remove_file(&temp_jar_path); }
    {
        let file = fs::File::open(&loader_jar_path).map_err(|e| e.to_string())?;
        let mut archive = ZipArchive::new(file).map_err(|e| e.to_string())?;
        let temp_file = fs::File::create(&temp_jar_path).map_err(|e| e.to_string())?;
        let mut zip_writer = ZipWriter::new(temp_file);
        for i in 0..archive.len() {
            let entry = archive.by_index(i).map_err(|e| e.to_string())?;
            let name = entry.name().to_string();
            // Quitar SOLO los mods horneados (resources/*.jar). Todo lo demás se conserva.
            if name.starts_with("resources/") && name.ends_with(".jar") { continue; }
            zip_writer.raw_copy_file(entry).map_err(|e| e.to_string())?;
        }
        zip_writer.finish().map_err(|e| e.to_string())?;
    }
    fs::remove_file(&loader_jar_path).map_err(|e| e.to_string())?;
    fs::rename(&temp_jar_path, &loader_jar_path).map_err(|e| e.to_string())?;
    Ok(baked)
}

#[allow(dead_code)]
fn add_mod_to_loader_jar(instance_id: &str, mod_file_path: &Path, mod_file_name: &str) -> Result<(), String> {
    let loader_jar_path = match find_loader_jar(instance_id) {
        Some(path) => path,
        None => {
            return Err(format!("No se encontró el loader jar para instancia {}. No se puede guardar mod sin el loader jar.", instance_id));
        }
    };
    
    println!("Añadiendo mod {} al loader jar: {}", mod_file_name, loader_jar_path.display());
    
    let mod_data = fs::read(mod_file_path)
        .map_err(|e| format!("Error leyendo mod {}: {}", mod_file_name, e))?;
    
    let file = fs::File::open(&loader_jar_path)
        .map_err(|e| format!("Error abriendo loader jar: {}", e))?;
    
    let mut archive = ZipArchive::new(file)
        .map_err(|e| format!("Error leyendo ZIP del loader jar: {}", e))?;
    
    let temp_jar_path = {
        let mut temp_path = loader_jar_path.clone();
        temp_path.set_extension("tmp.jar");
        temp_path
    };
    
    if temp_jar_path.exists() {
        fs::remove_file(&temp_jar_path).map_err(|e| format!("Error eliminando jar temporal existente: {}", e))?;
    }
    
    let temp_file = fs::File::create(&temp_jar_path)
        .map_err(|e| format!("Error creando archivo temporal: {}", e))?;
    
    let mut zip_writer = ZipWriter::new(BufWriter::new(temp_file));
    
    for i in 0..archive.len() {
        let mut file = archive.by_index(i)
            .map_err(|e| format!("Error leyendo entrada {} del ZIP: {}", i, e))?;
        
        let name = file.name().to_string();
        
        // Buscar en resources/ (nueva ubicación) y mods/ (antigua ubicación para compatibilidad)
        if name == format!("resources/{}", mod_file_name) || name.starts_with(&format!("resources/{}", mod_file_name)) {
            println!("Mod {} ya existe en el jar con nombre {}, reemplazando...", mod_file_name, name);
            continue;
        }
        if name == format!("mods/{}", mod_file_name) || name.starts_with(&format!("mods/{}", mod_file_name)) {
            println!("Mod {} ya existe en el jar (ubicación antigua mods/), reemplazando...", mod_file_name);
            continue;
        }
        
        // Omitir entradas de directorio
        if name == "resources/" || name == "mods/" || name.ends_with("/") {
            continue;
        }
        
        // Mantener mods existentes en resources/ o mods/
        if name.starts_with("resources/") && name != "resources/.keep" {
            println!("Manteniendo mod existente en jar (resources/): {}", name);
        }
        if name.starts_with("mods/") && name != "mods/.keep" {
            println!("Manteniendo mod existente en jar (mods/): {}", name);
        }
        
        let mut options = FileOptions::default()
            .compression_method(file.compression());
        if let Some(mode) = file.unix_mode() {
            options = options.unix_permissions(mode);
        }
        
        zip_writer.start_file(&name, options)
            .map_err(|e| format!("Error escribiendo entrada {}: {}", name, e))?;
        
        let mut buffer = Vec::new();
        file.read_to_end(&mut buffer)
            .map_err(|e| format!("Error leyendo contenido de {}: {}", name, e))?;
        
        zip_writer.write_all(&buffer)
            .map_err(|e| format!("Error escribiendo contenido de {}: {}", name, e))?;
    }
    
    let options = FileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    
    // Añadir mod a resources/ (nueva ubicación)
    zip_writer.start_file(format!("resources/{}", mod_file_name), options)
        .map_err(|e| format!("Error añadiendo mod al ZIP: {}", e))?;
    
    zip_writer.write_all(&mod_data)
        .map_err(|e| format!("Error escribiendo mod al ZIP: {}", e))?;
    
    zip_writer.finish()
        .map_err(|e| format!("Error finalizando ZIP: {}", e))?;
    
    drop(zip_writer);
    
    std::thread::sleep(std::time::Duration::from_millis(100));
    
    if loader_jar_path.exists() {
        let mut attempts = 0;
        while attempts < 10 {
            match fs::remove_file(&loader_jar_path) {
                Ok(_) => break,
                Err(e) => {
                    attempts += 1;
                    if attempts >= 10 {
                        return Err(format!("Error eliminando jar original después de {} intentos: {}", attempts, e));
                    }
                    std::thread::sleep(std::time::Duration::from_millis(100));
                }
            }
        }
    }
    
    std::thread::sleep(std::time::Duration::from_millis(100));
    
    fs::rename(&temp_jar_path, &loader_jar_path)
        .map_err(|e| format!("Error reemplazando loader jar: {} (temp: {}, original: {})", e, temp_jar_path.display(), loader_jar_path.display()))?;
    
    println!("Mod {} añadido exitosamente al loader jar", mod_file_name);
    Ok(())
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[tauri::command]
async fn open_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    // CR4: ANTES esto hacía `cmd /C start "" <url>`. Si la URL llegaba de una
    // respuesta del server o de un link manipulado y contenía metacaracteres de
    // cmd (& | ^ % " < >), se inyectaban y ejecutaban comandos arbitrarios con
    // los privilegios del usuario. Ahora:
    //   1. Allowlist estricta de esquema (solo http/https/mailto).
    //   2. Rechazo de caracteres de control.
    //   3. Apertura vía el plugin oficial tauri-plugin-opener, que usa la API
    //      del SO (ShellExecute en Windows) y NUNCA pasa por cmd.exe, así que
    //      los metacaracteres dejan de tener significado.
    let trimmed = url.trim();

    if trimmed.is_empty() {
        return Err("URL vacía".into());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("URL inválida: contiene caracteres de control".into());
    }

    let lower = trimmed.to_ascii_lowercase();
    let scheme_ok = lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("mailto:");
    if !scheme_ok {
        return Err(format!(
            "Esquema de URL no permitido (solo http/https/mailto): {}",
            trimmed
        ));
    }

    println!("Abriendo URL: {}", trimmed);

    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(trimmed.to_string(), None::<String>)
        .map_err(|e| format!("No se pudo abrir la URL: {}", e))
}


#[derive(Serialize, Deserialize, Clone, Debug)]
struct InstanceDto {
    id: String,
    name: String,
    version: String,
    fabric: bool,
    image_url: Option<String>,
    whitelist: bool,
    visibility: String,
    whitelist_usernames: Option<Vec<String>>,
    created_by: Option<String>,
    created_at: Option<String>,
    memory_allocation: Option<String>,
    enabled_resource_packs: Option<Vec<String>>,
    block_singleplayer: bool,
    disable_mods_singleplayer: bool,
    capture_metadata_enabled: bool,
}


fn get_base_dir() -> PathBuf {
    let mut base = if cfg!(target_os = "windows") {
        let mut appdata = std::env::var("APPDATA").unwrap_or_else(|_| String::from(""));
        if appdata.contains("Roamingg") {
            appdata = appdata.replace("Roamingg", "Roaming");
            println!("[base_dir]  Corregido error de tipeo en APPDATA: Roamingg -> Roaming");
        }
        PathBuf::from(appdata)
    } else if cfg!(target_os = "macos") {
        let home = std::env::var("HOME").unwrap_or_else(|_| String::from(""));
        let mut path = PathBuf::from(home);
        path.push("Library");
        path.push("Application Support");
        path
    } else {
        let home = std::env::var("HOME").unwrap_or_else(|_| String::from(""));
        PathBuf::from(home)
    };
    base.push(".ethernalclient");
    base
}

fn get_instances_dir() -> PathBuf {
    let mut instances_dir = get_base_dir();
    instances_dir.push("instances");

    if !instances_dir.exists() {
        if let Err(e) = fs::create_dir_all(&instances_dir) {
            println!("Error creando directorio instances: {}", e);
        } else {
            println!("Directorio instances creado: {}", instances_dir.display());
        }
    }

    instances_dir
}

/// Devuelve la base donde viven los runtime caches (libraries por instancia).
/// Diferente de get_base_dir() para que el usuario que se asome a
/// %APPDATA%\.ethernalclient\ no vea las libraries.
///
/// Windows: %LOCALAPPDATA%\.runtime\ (LocalAppData es menos "obvio" que
///   Roaming AppData y no se sincroniza entre máquinas).
/// macOS: ~/Library/Caches/.runtime/ (la convención del SO para caches).
/// Linux: ~/.cache/.runtime/ (XDG cache).
///
/// Se marca hidden al crearla la primera vez.
fn get_runtime_base_dir() -> PathBuf {
    let mut base = if cfg!(target_os = "windows") {
        let local = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| {
            // Fallback: derivar de %USERPROFILE%\AppData\Local
            std::env::var("USERPROFILE")
                .map(|h| format!("{}\\AppData\\Local", h))
                .unwrap_or_default()
        });
        PathBuf::from(local)
    } else if cfg!(target_os = "macos") {
        let home = std::env::var("HOME").unwrap_or_default();
        let mut p = PathBuf::from(home);
        p.push("Library");
        p.push("Caches");
        p
    } else {
        let home = std::env::var("HOME").unwrap_or_default();
        let mut p = PathBuf::from(home);
        p.push(".cache");
        p
    };
    base.push(".runtime");
    base
}

/// Devuelve la ruta donde viven las libraries (incluyendo el fabric-loader)
/// para una instancia. NO está dentro de la carpeta de la instancia — vive
/// en un cache global por usuario con nombre hashed para que no sea
/// correlacionable al nombre de la instancia.
///
/// Antes: <instance>/libraries/net/fabricmc/fabric-loader/...
/// Ahora: %LOCALAPPDATA%\.runtime\<sha8(instance_id)>\libraries\net/fabricmc/...
///
/// El JVM recibe paths absolutos en el classpath → no le importa dónde estén
/// los .jar. La carpeta de la instancia ya no contiene `libraries/`, queda
/// limpia (config/, mods/, saves/, etc.).
pub fn get_libraries_dir(instance_id: &str) -> PathBuf {
    let mut hasher = Sha256::new();
    hasher.update(instance_id.as_bytes());
    let digest = hasher.finalize();
    let hex8: String = digest.iter().take(4).map(|b| format!("{:02x}", b)).collect();

    let mut p = get_runtime_base_dir();
    // Asegurar que la base existe + marcarla hidden la primera vez.
    if !p.exists() {
        if let Err(e) = fs::create_dir_all(&p) {
            println!("[runtime] Error creando {}: {}", p.display(), e);
        }
        assets::mark_hidden(&p);
    }
    p.push(hex8);
    p.push("libraries");
    p
}

fn get_assets_dir() -> PathBuf {
    let mut assets_dir = get_base_dir();
    assets_dir.push("assets");
    
    if !assets_dir.exists() {
        if let Err(e) = fs::create_dir_all(&assets_dir) {
            println!("Error creando directorio assets: {}", e);
        } else {
            println!("Directorio assets creado: {}", assets_dir.display());
        }
    }
    
    assets_dir
}

fn get_image_cache_dir() -> PathBuf {
    let mut cache_dir = get_base_dir();
    cache_dir.push("image_cache");
    
    if !cache_dir.exists() {
        if let Err(e) = fs::create_dir_all(&cache_dir) {
            println!("Error creando directorio image_cache: {}", e);
        } else {
            println!("Directorio image_cache creado: {}", cache_dir.display());
        }
    }
    
    cache_dir
}

fn get_image_cache_path(instance_id: &str, image_url: &str) -> PathBuf {
    let mut hasher = Sha256::new();
    hasher.update(image_url.as_bytes());
    let hash = hasher.finalize();
    let hash_str = format!("{:x}", hash);
    
    let mut cache_path = get_image_cache_dir();
    cache_path.push(format!("{}_{}", instance_id, hash_str));
    
    let url_lower = image_url.to_lowercase();
    if url_lower.ends_with(".png") {
        cache_path.set_extension("png");
    } else if url_lower.ends_with(".jpg") || url_lower.ends_with(".jpeg") {
        cache_path.set_extension("jpg");
    } else if url_lower.ends_with(".gif") {
        cache_path.set_extension("gif");
    } else if url_lower.contains("giphy.com") {
        cache_path.set_extension("gif");
    } else {
        cache_path.set_extension("png");
    }
    
    cache_path
}

async fn cache_instance_image(instance_id: &str, image_url: &str) -> Result<PathBuf, String> {
    if image_url.is_empty() {
        return Err("URL de imagen vacía".to_string());
    }
    
    let cache_path = get_image_cache_path(instance_id, image_url);
    
    if cache_path.exists() {
        return Ok(cache_path);
    }
    
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Error creando cliente HTTP: {}", e))?;
    
    let mut converted_url = image_url.to_string();
    if image_url.contains("giphy.com") {
        if image_url.contains("media.giphy.com") || image_url.contains("media2.giphy.com") || 
           image_url.contains("media3.giphy.com") || image_url.contains("media4.giphy.com") {
            if !image_url.contains("/giphy.gif") && !image_url.contains("/source.gif") && 
               !image_url.contains("/original.gif") {
                if let Some(captures) = regex::Regex::new(r"media[0-9]*\.giphy\.com/media/([^/]+)")
                    .ok()
                    .and_then(|re| re.captures(image_url)) {
                    if let Some(giphy_id) = captures.get(1) {
                        converted_url = format!("https://media.giphy.com/media/{}/giphy.gif", giphy_id.as_str());
                    }
                }
            }
        } else if image_url.contains("i.giphy.com") {
            if let Some(captures) = regex::Regex::new(r"i\.giphy\.com/([^/]+)\.gif")
                .ok()
                .and_then(|re| re.captures(image_url)) {
                if let Some(giphy_id) = captures.get(1) {
                    converted_url = format!("https://media.giphy.com/media/{}/giphy.gif", giphy_id.as_str());
                }
            }
        } else {
            if let Some(captures) = regex::Regex::new(r"giphy\.com/(?:gifs|embed|clips)/([a-zA-Z0-9]+)")
                .ok()
                .and_then(|re| re.captures(image_url)) {
                if let Some(giphy_id) = captures.get(1) {
                    converted_url = format!("https://media.giphy.com/media/{}/giphy.gif", giphy_id.as_str());
                }
            }
        }
    }
    
    println!("Descargando imagen para instancia {} desde: {}", instance_id, converted_url);
    
    let response = client
        .get(&converted_url)
        .send()
        .await
        .map_err(|e| format!("Error descargando imagen: {}", e))?;
    
    if !response.status().is_success() {
        return Err(format!("Error HTTP al descargar imagen: {}", response.status()));
    }
    
    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("Error leyendo bytes de imagen: {}", e))?;
    
    fs::write(&cache_path, &bytes)
        .map_err(|e| format!("Error guardando imagen en caché: {}", e))?;
    
    println!("Imagen cacheada para instancia {}: {}", instance_id, cache_path.display());
    
    Ok(cache_path)
}

#[tauri::command]
async fn get_cached_image_path(instance_id: String, image_url: String) -> Result<Option<String>, String> {
    assert_safe_component(&instance_id)?; // M-1
    if image_url.is_empty() {
        return Ok(None);
    }
    
    let cache_path = get_image_cache_path(&instance_id, &image_url);
    
    if cache_path.exists() {
        Ok(Some(cache_path.to_string_lossy().to_string()))
    } else {
        Ok(None)
    }
}

#[tauri::command]
async fn get_cached_image_data(instance_id: String, image_url: String) -> Result<Option<Vec<u8>>, String> {
    assert_safe_component(&instance_id)?; // M-1
    if image_url.is_empty() {
        return Ok(None);
    }
    
    let cache_path = get_image_cache_path(&instance_id, &image_url);
    
    if !cache_path.exists() {
        return Ok(None);
    }
    
    std::fs::read(&cache_path)
        .map(Some)
        .map_err(|e| format!("Error leyendo imagen en caché: {}", e))
}

/// Contar archivos recursivamente en un directorio
#[allow(dead_code)]
fn count_files_recursive(dir: &Path) -> usize {
    if !dir.exists() || !dir.is_dir() {
        return 0;
    }
    
    let mut count = 0;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries {
            if let Ok(entry) = entry {
                let path = entry.path();
                if path.is_file() {
                    count += 1;
                } else if path.is_dir() {
                    count += count_files_recursive(&path);
                }
            }
        }
    }
    count
}

#[tauri::command]
fn get_instance_dir(instance_id: &str) -> String {
    // M-1: si el id no es un componente simple, NO lo concatenamos (evita
    // traversal); se devuelve la raíz de instancias, que no es explotable.
    if assert_safe_component(instance_id).is_err() {
        eprintln!("[M-1] get_instance_dir: instance_id inválido, ignorado: {:?}", instance_id);
        return get_instances_dir().to_string_lossy().to_string();
    }
    let mut dir = get_instances_dir();
    dir.push(instance_id);
    dir.to_string_lossy().to_string()
}

#[tauri::command]
async fn read_skin_file(path: String) -> Result<Vec<u8>, String> {
    reject_unsafe_path(&path)?; // H1
    let file_path = Path::new(&path);

    if fs::metadata(file_path).is_err() {
        return Err("El archivo no existe".to_string());
    }
    
    let extension = file_path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_lowercase())
        .unwrap_or_default();
    
    if extension != "png" {
        return Err("El archivo debe ser un PNG".to_string());
    }

    match fs::read(file_path) {
        Ok(data) => Ok(data),
        Err(e) => Err(format!("Error al leer el archivo: {}", e)),
    }
}

// Lee una imagen (png/jpg/jpeg/gif/webp) de una ruta del disco → bytes. Para el
// drag-and-drop de imágenes en el Create Instance (Tauri entrega rutas, no File).
#[tauri::command]
async fn read_image_file(path: String) -> Result<Vec<u8>, String> {
    reject_unsafe_path(&path)?; // H1
    let file_path = Path::new(&path);

    if fs::metadata(file_path).is_err() {
        return Err("El archivo no existe".to_string());
    }

    let extension = file_path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_lowercase())
        .unwrap_or_default();

    if !matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
        return Err("El archivo debe ser una imagen (PNG, JPG, GIF, WEBP)".to_string());
    }

    match fs::read(file_path) {
        Ok(data) => Ok(data),
        Err(e) => Err(format!("Error al leer el archivo: {}", e)),
    }
}

// Sube un archivo (imagen o mp4) desde una ruta del disco directo al API, SIN pasar los
// bytes por IPC (clave para videos grandes y para no depender del fetch del webview).
// Devuelve la URL servible que retorna el server. Lo usa el drag-and-drop de mp4 en
// Create Instance (Tauri entrega rutas, no File).
#[tauri::command]
async fn upload_instance_media(
    path: String,
    server: String,
    headers: HashMap<String, String>,
) -> Result<String, String> {
    reject_unsafe_path(&path)?; // H1
    let file_path = Path::new(&path);
    let meta = fs::metadata(file_path).map_err(|_| "El archivo no existe".to_string())?;
    if meta.len() > 300 * 1024 * 1024 {
        return Err("El archivo es demasiado grande (máximo 300MB)".to_string());
    }

    let extension = file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .unwrap_or_default();
    let mime = match extension.as_str() {
        "mp4" => "video/mp4",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return Err("Tipo de archivo no soportado (usa PNG, JPG, GIF, WEBP o MP4)".to_string()),
    };
    let file_name = file_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("upload")
        .to_string();

    let bytes = fs::read(file_path).map_err(|e| format!("Error al leer el archivo: {}", e))?;
    let part = reqwest::multipart::Part::bytes(bytes)
        .file_name(file_name)
        .mime_str(mime)
        .map_err(|e| e.to_string())?;
    let form = reqwest::multipart::Form::new().part("image", part);

    let url = format!("{}/api/instances/upload-image", server.trim_end_matches('/'));
    let mut req = reqwest::Client::new().post(url).multipart(form);
    for (k, v) in headers.iter() {
        req = req.header(k.as_str(), v.as_str());
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Error de red al subir: {}", e))?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("El servidor rechazó la subida ({}): {}", status.as_u16(), text));
    }

    let json: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| format!("Respuesta inválida del servidor: {} ({})", e, text))?;
    let result_url = json
        .get("url")
        .or_else(|| json.get("imageUrl"))
        .or_else(|| json.get("path"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| "El servidor no devolvió una URL".to_string())?;
    Ok(result_url.to_string())
}

#[tauri::command]
async fn read_mod_file(path: String) -> Result<Vec<u8>, String> {
    reject_unsafe_path(&path)?; // H1
    let file_path = Path::new(&path);

    if fs::metadata(file_path).is_err() {
        return Err("El archivo no existe".to_string());
    }
    
    let extension = file_path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_lowercase())
        .unwrap_or_default();
    
    if extension != "jar" && extension != "zip" && extension != "mcpack" {
        return Err("El archivo debe ser un JAR, ZIP o MCPACK".to_string());
    }
    
    match fs::read(file_path) {
        Ok(data) => Ok(data),
        Err(e) => Err(format!("Error al leer el archivo: {}", e)),
    }
}

#[tauri::command]
async fn list_resource_packs(instance_id: String) -> Result<Vec<serde_json::Value>, String> {
    assert_safe_component(&instance_id)?; // M-1
    use std::fs;
    use serde_json::json;
    
    let mut resourcepacks_dir = get_instances_dir();
    resourcepacks_dir.push(&instance_id);
    resourcepacks_dir.push("resourcepacks");
    
    if !resourcepacks_dir.exists() {
        return Ok(vec![]);
    }

    let enabled_packs = get_enabled_resource_packs_impl(&instance_id);
    
    let mut packs = Vec::new();
    
    match fs::read_dir(&resourcepacks_dir) {
        Ok(entries) => {
            for entry in entries {
                if let Ok(entry) = entry {
                    let path = entry.path();
                    let metadata = match fs::metadata(&path) {
                        Ok(m) => m,
                        Err(_) => continue,
                    };
                    
                    let name = path.file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("unknown")
                        .to_string();
                    
                    let is_directory = metadata.is_dir();
                    let is_zip = !is_directory && (name.ends_with(".zip") || name.ends_with(".mcpack"));
                    
                    if is_directory || is_zip {
                        let mut pack_data = json!({
                            "name": name,
                            "path": format!("resourcepacks/{}", name),
                            "fullPath": path.to_string_lossy().to_string(),
                            "size": if is_directory { 0 } else { metadata.len() },
                            "lastModified": metadata.modified()
                                .ok()
                                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                                .map(|d| d.as_secs())
                                .unwrap_or(0),
                            "extension": if is_directory { "" } else { 
                                path.extension()
                                    .and_then(|e| e.to_str())
                                    .unwrap_or("")
                            },
                            "isZip": is_zip,
                            "isDirectory": is_directory,
                            "icon": None::<String>,
                            "version": None::<String>,
                            "sizeFormatted": if is_directory { "0 B".to_string() } else {
                                format!("{:.2} MB", metadata.len() as f64 / 1024.0 / 1024.0)
                            },
                            "lastModifiedFormatted": "Unknown".to_string(),
                            "enabled": enabled_packs.contains(&name) || enabled_packs.contains(&format!("file/{}", name))
                        });
                        
                        if is_directory {
                            let pack_png = path.join("pack.png");
                            let pack_jpg = path.join("pack.jpg");
                            let pack_jpeg = path.join("pack.jpeg");
                            
                            if pack_png.exists() {
                                if let Ok(data) = fs::read(&pack_png) {
                                    let base64 = base64::engine::general_purpose::STANDARD.encode(&data);
                                    pack_data["icon"] = json!(format!("data:image/png;base64,{}", base64));
                                }
                            } else if pack_jpg.exists() {
                                if let Ok(data) = fs::read(&pack_jpg) {
                                    let base64 = base64::engine::general_purpose::STANDARD.encode(&data);
                                    pack_data["icon"] = json!(format!("data:image/jpeg;base64,{}", base64));
                                }
                            } else if pack_jpeg.exists() {
                                if let Ok(data) = fs::read(&pack_jpeg) {
                                    let base64 = base64::engine::general_purpose::STANDARD.encode(&data);
                                    pack_data["icon"] = json!(format!("data:image/jpeg;base64,{}", base64));
                                }
                            }
                            
                            fn calculate_dir_size(dir: &std::path::Path) -> u64 {
                                let mut total = 0u64;
                                if let Ok(entries) = fs::read_dir(dir) {
                                    for entry in entries {
                                        if let Ok(entry) = entry {
                                            let path = entry.path();
                                            if path.is_dir() {
                                                total += calculate_dir_size(&path);
                                            } else if let Ok(meta) = fs::metadata(&path) {
                                                total += meta.len();
                                            }
                                        }
                                    }
                                }
                                total
                            }
                            let total_size = calculate_dir_size(&path);
                            pack_data["size"] = json!(total_size);
                            pack_data["sizeFormatted"] = json!(format!("{:.2} MB", total_size as f64 / 1024.0 / 1024.0));
                        } else if is_zip {
                            use std::io::Read;
                            if let Ok(file) = std::fs::File::open(&path) {
                                match zip::ZipArchive::new(file) {
                                    Ok(mut zip) => {
                                        for i in 0..zip.len() {
                                            if let Ok(mut file) = zip.by_index(i) {
                                                let name = file.name().to_lowercase();
                                                if name == "pack.png" || name == "pack.jpg" || name == "pack.jpeg" {
                                                    let mut icon_data = Vec::new();
                                                    if file.read_to_end(&mut icon_data).is_ok() {
                                                        let base64 = base64::engine::general_purpose::STANDARD.encode(&icon_data);
                                                        let mime = if name.ends_with(".png") { "image/png" } else { "image/jpeg" };
                                                        pack_data["icon"] = json!(format!("data:{};base64,{}", mime, base64));
                                                    }
                                                    break;
                                                }
                                            }
                                        }
                                    },
                                    Err(_) => {}
                                }
                            }
                        }
                        
                        if let Ok(modified) = metadata.modified() {
                            if let Ok(duration) = modified.duration_since(std::time::UNIX_EPOCH) {
                                let secs = duration.as_secs() as i64;
                                if let Some(dt) = DateTime::<Utc>::from_timestamp(secs, 0) {
                                    let local_dt = dt.with_timezone(&Local);
                                    pack_data["lastModifiedFormatted"] = json!(local_dt.format("%Y-%m-%d %H:%M:%S").to_string());
                                } else {
                                    pack_data["lastModifiedFormatted"] = json!(format!("{}", secs));
                                }
                            }
                        }
                        
                        packs.push(pack_data);
                    }
                }
            }
        },
        Err(e) => return Err(format!("Error leyendo directorio resourcepacks: {}", e)),
    }
    
    Ok(packs)
}

#[tauri::command]
fn get_enabled_resource_packs(instance_id: String) -> Result<Vec<String>, String> {
    assert_safe_component(&instance_id)?; // M-1
    Ok(get_enabled_resource_packs_impl(&instance_id))
}

fn get_enabled_resource_packs_impl(instance_id: &str) -> Vec<String> {
    // 1. Intentar leer desde instance_config.json (Prioridad Launcher)
    let mut config_path = get_instances_dir();
    config_path.push(instance_id);
    config_path.push("instance_config.json");
    
    if config_path.exists() {
         if let Ok(content) = std::fs::read_to_string(&config_path) {
             if let Ok(config) = serde_json::from_str::<serde_json::Value>(&content) {
                  if let Some(enabled_packs) = config.get("enabledResourcePacks").and_then(|v| v.as_array()) {
                       return enabled_packs.iter()
                           .filter_map(|v| v.as_str().map(|s| s.to_string()))
                           .collect();
                  }
             }
         }
    }

    // 2. Fallback a options.txt (Estado del juego)
    let mut options_path = get_instances_dir();
    options_path.push(instance_id);
    options_path.push("options.txt");

    if options_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&options_path) {
            for line in content.lines() {
                if line.starts_with("resourcePacks:") {
                    let json_part = line.trim_start_matches("resourcePacks:");
                    if let Ok(list) = serde_json::from_str::<Vec<String>>(json_part) {
                        return list;
                    }
                }
            }
        }
    }
    vec![]
}

fn enforce_resource_pack_compatibility(pack_path: &Path, target_format: i32) -> Result<(), String> {
    // 1. Leer el archivo ZIP existente en memoria
    let file = std::fs::File::open(pack_path).map_err(|e| e.to_string())?;
    let mut archive = ZipArchive::new(file).map_err(|e| e.to_string())?;
    
    let mut manifest_content = String::new();
    let mut needs_update = false;

    // 2. Verificar si necesita actualización
    if let Ok(mut mcmeta) = archive.by_name("pack.mcmeta") {
        if let Ok(_) = mcmeta.read_to_string(&mut manifest_content) {
             if let Ok(mut json) = serde_json::from_str::<serde_json::Value>(&manifest_content) {
                 if let Some(pack) = json.get_mut("pack") {
                     if let Some(format) = pack.get("pack_format").and_then(|v| v.as_i64()) {
                         if format != target_format as i64 {
                             println!("[enforce_compatibility] Pack format is {}, updating to {}", format, target_format);
                             match pack.get_mut("pack_format") {
                                 Some(val) => *val = serde_json::json!(target_format),
                                 None => {} 
                             }
                             // Re-serialize
                             if let Ok(new_content) = serde_json::to_string_pretty(&json) {
                                 manifest_content = new_content;
                                 needs_update = true;
                             }
                         }
                     }
                 }
             }
        }
    }

    if !needs_update {
        return Ok(());
    }

    // 3. Reconstruir el ZIP (Zip crate no soporta update in-place fácilmente)
    // Debemos leer TODO el contenido, y reescribirlo.
    let temp_path = pack_path.with_extension("tmp");
    let file_dst = std::fs::File::create(&temp_path).map_err(|e| e.to_string())?;
    let mut zip_writer = ZipWriter::new(file_dst);
    
    // Iterar sobre el archivo original de nuevo (necesitamos abrirlo fresco o clonar, pero ZipArchive consume)
    // Cerramos el original implícitamente al salir de scope arriba? No, ZipArchive borrow file.
    // Hack: open again.
    let file_src = std::fs::File::open(pack_path).map_err(|e| e.to_string())?;
    let mut archive_src = ZipArchive::new(file_src).map_err(|e| e.to_string())?;

    for i in 0..archive_src.len() {
        let mut entry = archive_src.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().to_owned();
        
        let options = FileOptions::default()
            .compression_method(entry.compression())
            .unix_permissions(entry.unix_mode().unwrap_or(0o644));

        zip_writer.start_file(&name, options).map_err(|e| e.to_string())?;

        if name == "pack.mcmeta" {
            zip_writer.write_all(manifest_content.as_bytes()).map_err(|e| e.to_string())?;
        } else {
            std::io::copy(&mut entry, &mut zip_writer).map_err(|e| e.to_string())?;
        }
    }
    
    zip_writer.finish().map_err(|e| e.to_string())?;
    
    // 4. Reemplazar original
    std::fs::remove_file(pack_path).map_err(|e| e.to_string())?;
    std::fs::rename(temp_path, pack_path).map_err(|e| e.to_string())?;
    
    Ok(())
}

#[tauri::command]
async fn save_resource_pack_local(instance_id: String, filename: String, data: Vec<u8>) -> Result<String, String> {
    // H1: instance_id y filename deben ser nombres simples. Sin esto,
    // filename = "..\\..\\..\\Windows\\System32\\x.dll" escribía fuera.
    let base = get_instances_dir();
    let inst_dir = safe_join(&base, &instance_id)?;
    let mut path = inst_dir.join("resourcepacks");

    if !path.exists() {
        std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    }

    path = safe_join(&path, &filename)?;
    std::fs::write(&path, data).map_err(|e| e.to_string())?;

    Ok(format!("Archivo guardado en {}", path.display()))
}

#[tauri::command]
async fn delete_resource_pack_local(instance_id: String, filename: String) -> Result<bool, String> {
    // H1: mismo blindaje que save_resource_pack_local — evitar borrar archivos
    // arbitrarios vía traversal en filename/instance_id.
    let base = get_instances_dir();
    let inst_dir = safe_join(&base, &instance_id)?;
    let path = safe_join(&inst_dir.join("resourcepacks"), &filename)?;

    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| e.to_string())?;
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
async fn toggle_resource_pack(instance_id: String, pack_name: String) -> Result<bool, String> {
    assert_safe_component(&instance_id)?; assert_safe_component(&pack_name)?; // G-4
    let mut options_path = get_instances_dir();
    options_path.push(&instance_id);
    options_path.push("options.txt");

    let content = if options_path.exists() {
        std::fs::read_to_string(&options_path).unwrap_or_default()
    } else {
        String::new()
    };
    
    let mut lines: Vec<String> = content.lines().map(|s| s.to_string()).collect();
    let mut found_line_idx = None;
    let mut current_packs = Vec::new();
    
    for (i, line) in lines.iter().enumerate() {
        if line.starts_with("resourcePacks:") {
            found_line_idx = Some(i);
            let json_part = line.trim_start_matches("resourcePacks:");
            if let Ok(list) = serde_json::from_str::<Vec<String>>(json_part) {
                current_packs = list;
            }
            break;
        }
    }
    
    let pack_id_simple = pack_name.clone();
    let pack_id_file = format!("file/{}", pack_name);
    
    let mut was_enabled = false;
    let mut new_packs = Vec::new();
    
    // Check if enabled (ignoring case could be better but strict for now)
    for p in current_packs {
        if p == pack_id_simple || p == pack_id_file {
            was_enabled = true;
        } else {
            new_packs.push(p);
        }
    }
    
    if !was_enabled {
        new_packs.push(pack_id_file);
    }
    
    let new_json = serde_json::to_string(&new_packs).map_err(|e| e.to_string())?;
    let new_line = format!("resourcePacks:{}", new_json);
    
    if let Some(idx) = found_line_idx {
        lines[idx] = new_line;
    } else {
        lines.push(new_line);
    }
    
    let final_content = lines.join("\n");
    std::fs::write(&options_path, final_content).map_err(|e| e.to_string())?;
    
    println!("[resource_packs] Toggled {} to {}", pack_name, !was_enabled);

    // AUTO-FIX: Si estamos activando el pack (!was_enabled == true), verificar compatibilidad
    // y actualizar pack.mcmeta si es necesario.
    if !was_enabled {
        let mut pack_path_candidates = Vec::new();
        // Check normal path
        let mut p1 = get_instances_dir();
        p1.push(&instance_id);
        p1.push("resourcepacks");
        p1.push(&pack_name);
        pack_path_candidates.push(p1);
        
        // Check file/ path just in case input had "file/"
        if pack_name.starts_with("file/") {
             let real_name = pack_name.trim_start_matches("file/");
             let mut p2 = get_instances_dir();
             p2.push(&instance_id);
             p2.push("resourcepacks");
             p2.push(real_name);
             pack_path_candidates.push(p2);
        }

        for path in pack_path_candidates {
            if path.exists() && path.extension().map_or(false, |e| e == "zip" || e == "mcpack") {
                println!("[resource_packs] Verificando compatibilidad de: {:?}", path);
                if let Err(e) = enforce_resource_pack_compatibility(&path, 34) { // Target 34 (1.21)
                    println!("[resource_packs]  Falló force-compatibility: {}", e);
                } else {
                    println!("[resource_packs]  Compatibilidad asegurada (format: 34)");
                }
                break; 
            }
        }
    }
    
    // Guardar estado en instance_config.json para persistencia segura
    let mut config_path = get_instances_dir();
    config_path.push(&instance_id);
    config_path.push("instance_config.json");
    
    let mut config = if config_path.exists() {
         let content = std::fs::read_to_string(&config_path).unwrap_or_else(|_| "{}".to_string());
         serde_json::from_str::<serde_json::Value>(&content).unwrap_or(serde_json::json!({}))
    } else {
         serde_json::json!({})
    };
    
    config["enabledResourcePacks"] = serde_json::to_value(&new_packs).unwrap_or(serde_json::json!([]));
    
    if let Ok(config_str) = serde_json::to_string_pretty(&config) {
        let _ = std::fs::write(&config_path, config_str);
        println!("Resource packs guardados en configuración persistente");
    }
    
    Ok(!was_enabled)
}

#[tauri::command]
async fn sync_resource_packs(instance_id: String, enable: Vec<String>, disable: Vec<String>) -> Result<(), String> {
    assert_safe_component(&instance_id)?; // G-4
    for p in enable.iter().chain(disable.iter()) { assert_safe_component(p)?; }
    println!("[sync_resource_packs] Syncing packs for {}: enable={:?}, disable={:?}", instance_id, enable, disable);
    
    let mut options_path = get_instances_dir();
    options_path.push(&instance_id);
    options_path.push("options.txt");

    let content = if options_path.exists() {
        std::fs::read_to_string(&options_path).unwrap_or_default()
    } else {
        String::new()
    };
    
    let mut lines: Vec<String> = content.lines().map(|s| s.to_string()).collect();
    let mut found_line_idx = None;
    let mut current_packs = Vec::new();
    
    for (i, line) in lines.iter().enumerate() {
        if line.starts_with("resourcePacks:") {
            found_line_idx = Some(i);
            let json_part = line.trim_start_matches("resourcePacks:");
            if let Ok(list) = serde_json::from_str::<Vec<String>>(json_part) {
                current_packs = list;
            }
            break;
        }
    }
    
    // Create Sets for efficient lookup
    let disable_set: std::collections::HashSet<String> = disable.iter().cloned().collect();
    
    let mut final_packs = Vec::new();
    let mut effectively_enabled = std::collections::HashSet::new(); // Track what we end up with
    
    // 1. Process existing packs (keep unless disabled)
    for p in current_packs {
        let p_simple = p.strip_prefix("file/").unwrap_or(&p).to_string();
        
        if disable_set.contains(&p_simple) || disable_set.contains(&p) {
            // Drop it (disable)
            println!("[sync] Disabling pack: {}", p);
        } else {
            // Keep it
            final_packs.push(p.clone());
            effectively_enabled.insert(p_simple);
        }
    }
    
    // 2. Add new packs (enable)
    for p in enable {
        let p_simple = p.strip_prefix("file/").unwrap_or(&p).to_string();
        
        // Avoid duplicates if already kept above
        if !effectively_enabled.contains(&p_simple) {
            // Ensure format "file/X" if it doesn't have it (and it's not "vanilla")
            let p_formatted = if !p.starts_with("file/") && p != "vanilla" {
                format!("file/{}", p)
            } else {
                p.clone()
            };
            
            final_packs.push(p_formatted.clone());
            effectively_enabled.insert(p_simple.clone());
            println!("[sync] Enabling pack: {}", p_formatted);
            
            // Check compatibility for newly enabled pack
             let mut pack_path_candidates = Vec::new();
             let mut p1 = get_instances_dir();
             p1.push(&instance_id);
             p1.push("resourcepacks");
             p1.push(&p_simple);
             pack_path_candidates.push(p1);
             
             for path in pack_path_candidates {
                 if path.exists() && path.extension().map_or(false, |e| e == "zip" || e == "mcpack") {
                     println!("[sync] Verificando compatibilidad de: {:?}", path);
                     let _ = enforce_resource_pack_compatibility(&path, 34); // Target 34 (1.21)
                     break; 
                 }
             }
        }
    }
    
    let new_json = serde_json::to_string(&final_packs).map_err(|e| e.to_string())?;
    let new_line = format!("resourcePacks:{}", new_json);
    
    if let Some(idx) = found_line_idx {
        lines[idx] = new_line;
    } else {
        lines.push(new_line);
    }
    
    let final_content = lines.join("\n");
    std::fs::write(&options_path, final_content).map_err(|e| e.to_string())?;

    // Guardar estado en instance_config.json para persistencia segura
    let mut config_path = get_instances_dir();
    config_path.push(&instance_id);
    config_path.push("instance_config.json");
    
    let mut config = if config_path.exists() {
         let content = std::fs::read_to_string(&config_path).unwrap_or_else(|_| "{}".to_string());
         serde_json::from_str::<serde_json::Value>(&content).unwrap_or(serde_json::json!({}))
    } else {
         serde_json::json!({})
    };
    
    config["enabledResourcePacks"] = serde_json::to_value(&final_packs).unwrap_or(serde_json::json!([]));
    
    if let Ok(config_str) = serde_json::to_string_pretty(&config) {
        let _ = std::fs::write(&config_path, config_str);
    }
    
    Ok(())
}


#[tauri::command]
fn read_instance_logs(instance_id: &str) -> Result<String, String> {
    assert_safe_component(instance_id)?; // M-1
    let mut log_path = get_instances_dir();
    log_path.push(instance_id);
    log_path.push("logs");
    log_path.push("latest.log");

    if !log_path.exists() { return Ok(String::new()); }

    // Cap a 256KB del final del archivo. latest.log crece a decenas de MB con
    // mods chatty (FabricLoader / FAPI / shader packs imprimen miles de líneas
    // por minuto). Antes leíamos el archivo entero cada poll del frontend
    // (cada 1s) — eso saturaba CPU/RAM y el cliente se freezeaba o crasheaba
    // por OOM en máquinas débiles. 256KB ≈ últimas 3-5k líneas, suficiente
    // para diagnosticar el último error sin reventar el WebView.
    const TAIL_BYTES: u64 = 256 * 1024;
    use std::io::{Read, Seek, SeekFrom};
    let mut f = std::fs::File::open(&log_path).map_err(|e| format!("Error abriendo logs: {}", e))?;
    let total = f.metadata().map_err(|e| format!("Error stat logs: {}", e))?.len();
    let start = total.saturating_sub(TAIL_BYTES);
    if start > 0 {
        f.seek(SeekFrom::Start(start)).map_err(|e| format!("Error seek logs: {}", e))?;
    }
    let mut buf = Vec::with_capacity(TAIL_BYTES as usize);
    f.read_to_end(&mut buf).map_err(|e| format!("Error leyendo logs: {}", e))?;

    // Si cortamos a mitad de un caracter UTF-8 multibyte, avanzar hasta el
    // primer '\n' descarta el frag parcial sin meter � al inicio.
    let slice: &[u8] = if start > 0 {
        match buf.iter().position(|&b| b == b'\n') {
            Some(nl) => &buf[nl + 1..],
            None => &buf[..],
        }
    } else {
        &buf[..]
    };
    Ok(String::from_utf8_lossy(slice).into_owned())
}

#[tauri::command]
async fn toggle_devtools(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(debug_assertions)]
    {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            window.open_devtools();
        }
        Ok(())
    }
    // En release el feature `devtools` NO está en el build, así que el inspector
    // (y Ctrl+Shift+I) no existen para nadie. Ya no leemos devtools_enabled.json.
    #[cfg(not(debug_assertions))]
    {
        let _ = app;
        Err("Devtools no disponible en producción.".to_string())
    }
}

#[tauri::command]
async fn save_devtools_enabled(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    use tauri::Manager;
    let app_data_dir = app.path().app_data_dir().map_err(|e| format!("Error obteniendo app data dir: {}", e))?;
    std::fs::create_dir_all(&app_data_dir).map_err(|e| format!("Error creando directorio: {}", e))?;
    
    let config_file = app_data_dir.join("devtools_enabled.json");
    let json_value = serde_json::json!(enabled);
    std::fs::write(&config_file, json_value.to_string())
        .map_err(|e| format!("Error guardando configuración: {}", e))?;
    
    Ok(())
}

#[tauri::command]
fn read_launch_logs(instance_id: &str) -> Result<String, String> {
    assert_safe_component(instance_id)?; // M-1
    let mut log_path = get_instances_dir();
    log_path.push(instance_id);
    log_path.push("launch_terminal.log");
    
    if log_path.exists() {
        match std::fs::read_to_string(&log_path) {
            Ok(content) => {
                let lines: Vec<&str> = content.lines().collect();
                let last_lines: Vec<&str> = if lines.len() > 100 {
                    lines[lines.len().saturating_sub(100)..].to_vec()
                } else {
                    lines
                };
                Ok(last_lines.join("\n"))
            },
            Err(e) => Err(format!("Error leyendo logs: {}", e))
        }
    } else {
        Ok(String::new())
    }
}

#[tauri::command]
async fn get_instance_path(instance_id: String) -> Result<String, String> {
    assert_safe_component(&instance_id)?; // G-4
    let mut dir = get_instances_dir();
    dir.push(&instance_id);
    
    let path_str = dir.to_string_lossy().to_string();
    Ok(path_str)
}

/// PATH saneado para procesos del sistema spawneados en Linux desde un bundle.
///
/// El AppRun del AppImage antepone `$APPDIR/usr/bin` al PATH, donde puede haber
/// binarios bundleados (gio, gdbus, dbus-launch) linkeados a NUESTRAS libs. Con
/// LD_LIBRARY_PATH ya removido esos binarios revientan, y `xdg-open` (un script)
/// los invoca POR NOMBRE vía PATH -> falla en silencio. Anteponemos los dirs del
/// sistema y descartamos las entradas del montaje del AppImage.
#[cfg(target_os = "linux")]
fn linux_sanitized_path() -> String {
    const SYS_DIRS: &[&str] = &["/usr/bin", "/bin", "/usr/local/bin", "/usr/local/sbin", "/usr/sbin", "/sbin"];
    let appdir = std::env::var("APPDIR").unwrap_or_default();
    let mut segs: Vec<String> = SYS_DIRS.iter().map(|s| s.to_string()).collect();
    if let Ok(p) = std::env::var("PATH") {
        for seg in p.split(':') {
            if seg.is_empty() { continue; }
            let from_appimage = (!appdir.is_empty() && seg.starts_with(appdir.as_str())) || seg.contains("/.mount_");
            if from_appimage { continue; }
            if !segs.iter().any(|s| s.as_str() == seg) { segs.push(seg.to_string()); }
        }
    }
    segs.join(":")
}

/// Endurece el entorno de un proceso hijo que el launcher spawnea en Linux:
/// el `xdg-open` directo del launcher, o el Java de Minecraft que a su vez llama
/// a `xdg-open` (boton "Open Resource Pack Folder"). Quita las vars que el
/// AppImage/bundle inyecta y normaliza PATH. Sin esto, ese boton y el "Ver
/// carpeta" del launcher no hacen nada en Linux.
#[cfg(target_os = "linux")]
fn linux_harden_child_env(c: &mut std::process::Command) {
    // Vars que el AppImage/bundle inyecta y que envenenan a cualquier proceso
    // del sistema que las herede (apuntan a las libs/modulos del bundle).
    const POISONED_ENV: &[&str] = &[
        "LD_LIBRARY_PATH", "LD_PRELOAD", "GIO_MODULE_DIR",
        "GTK_PATH", "GTK_EXE_PREFIX", "GTK_DATA_PREFIX",
        "GDK_PIXBUF_MODULE_FILE", "GDK_PIXBUF_MODULEDIR",
        "GSETTINGS_SCHEMA_DIR", "GI_TYPELIB_PATH",
        "WEBKIT_FORCE_SANDBOX", "WEBKIT_DISABLE_COMPOSITING_MODE", "WEBKIT_EXEC_PATH",
        "FONTCONFIG_PATH", "FONTCONFIG_FILE", "XDG_DATA_DIRS_OVERRIDE",
        "APPIMAGE", "APPDIR", "OWD", "ARGV0",
    ];
    for var in POISONED_ENV { c.env_remove(var); }
    // GStreamer, entero: las ponen el AppRun y `video_server::prepare_environment`.
    for (var, _) in std::env::vars_os() {
        if var.to_str().is_some_and(|v| ["GST_", "WEBKIT_GST_", "WPE_SHELL_"].iter().any(|p| v.starts_with(p))) {
            c.env_remove(&var);
        }
    }
    // PATH normalizado: dirs del sistema primero, sin las entradas del AppImage.
    c.env("PATH", linux_sanitized_path());
}

/// Abre una ruta en el explorador del sistema (Linux).
///
/// Bug histórico: cuando el launcher corre como AppImage o con WebKitGTK
/// bundleado, hereda env vars (LD_LIBRARY_PATH, GIO_MODULE_DIR, GST_PLUGIN_PATH,
/// WEBKIT_*, APPIMAGE, APPDIR…) que apuntan a las libs internas del bundle.
/// `xdg-open` es un script bash que invoca `gio open`/`dbus-launch`/`gdbus` del
/// sistema — esos binarios cargados con NUESTRAS libs revientan en silencio y
/// el click "Abrir carpeta" no hace nada para el usuario.
///
/// Fix: limpiar esas env vars antes de spawnear, y probar varios openers en
/// orden hasta que uno funcione (algunos entornos no tienen `xdg-open`).
#[cfg(target_os = "linux")]
fn linux_open_path(path: &str) -> Result<(), String> {
    // Vars que típicamente vienen contaminadas por AppImage/bundle. Si están
    // setadas, envenenan a cualquier proceso del sistema que las herede.
    // (la limpieza de env + normalizacion de PATH vive ahora en
    // linux_harden_child_env, que se aplica a cada candidato abajo)

    // Fallbacks: si xdg-open falla, probamos gio (GNOME), kde-open
    // (KDE Plasma), y gnome-open (legacy). Usamos paths absolutos cuando los
    // conocemos, porque el PATH heredado puede estar truncado.
    let candidates: &[(&str, &[&str])] = &[
        ("xdg-open",      &[path]),
        ("/usr/bin/xdg-open", &[path]),
        ("gio",           &["open", path]),
        ("/usr/bin/gio",  &["open", path]),
        ("kde-open5",     &[path]),
        ("kde-open",      &[path]),
        ("gnome-open",    &[path]),
        // Fallback final: gestores de archivos DIRECTOS, por si toda la pila
        // xdg/gio del sistema esta rota. Solo se alcanzan si los de arriba
        // fallan (los de arriba salen 0 y retornamos antes de llegar aca).
        ("nautilus",      &[path]),
        ("dolphin",       &[path]),
        ("thunar",        &[path]),
        ("nemo",          &[path]),
        ("pcmanfm",       &[path]),
        ("pcmanfm-qt",    &[path]),
        ("caja",          &[path]),
    ];

    linux_debug::log(&format!("[open_path] target = {}", path));
    let mut last_err = String::from("ningún opener disponible");
    for (cmd, args) in candidates {
        let mut c = std::process::Command::new(cmd);
        c.args(*args);
        linux_harden_child_env(&mut c);
        // stdin/stdout/stderr a null para que el opener no quede pegado
        // intentando leer/escribir al pipe del padre.
        c.stdin(std::process::Stdio::null())
         .stdout(std::process::Stdio::null())
         .stderr(std::process::Stdio::null());
        match c.spawn() {
            Ok(mut child) => {
                // spawn Ok != carpeta abierta. Si el opener SALE con codigo != 0
                // (p. ej. xdg-open sin handler) probamos el siguiente; si sigue
                // vivo tras el timeout es un gestor que quedo adjunto = exito;
                // si sale 0 = exito.
                use std::time::{Duration, Instant};
                let deadline = Instant::now() + Duration::from_millis(700);
                loop {
                    match child.try_wait() {
                        Ok(Some(status)) => {
                            if status.success() {
                                linux_debug::log(&format!("[open_path] {} OK (exit 0)", cmd));
                                return Ok(());
                            }
                            last_err = format!("{} exit con error: {}", cmd, status);
                            linux_debug::log(&format!("[open_path] {}", last_err));
                            break;
                        }
                        Ok(None) => {
                            if Instant::now() >= deadline {
                                linux_debug::log(&format!("[open_path] {} sigue vivo tras timeout = exito", cmd));
                                return Ok(());
                            }
                            std::thread::sleep(Duration::from_millis(30));
                        }
                        Err(e) => {
                            last_err = format!("{} try_wait error: {}", cmd, e);
                            linux_debug::log(&format!("[open_path] {}", last_err));
                            break;
                        }
                    }
                }
            }
            Err(e) => {
                last_err = format!("{} falló: {}", cmd, e);
                linux_debug::log(&format!("[open_path] {} falló: {}", cmd, e));
            }
        }
    }
    linux_debug::log(&format!("[open_path] TODOS los openers fallaron: {}", last_err));
    Err(last_err)
}

#[tauri::command]
async fn open_instance_folder(instance_id: &str) -> Result<String, String> {
    assert_safe_component(instance_id)?; // G-4
    let mut dir = get_instances_dir();
    dir.push(instance_id);

    if !dir.exists() {
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("No se pudo crear la carpeta de la instancia ({}): {}", dir.display(), e))?;
    }

    let path_str = dir.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&path_str)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path_str)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "linux")]
    {
        linux_open_path(&path_str)?;
    }

    Ok(format!("Carpeta abierta: {}", path_str))
}

#[tauri::command]
async fn open_screenshots_folder(instance_id: &str) -> Result<String, String> {
    assert_safe_component(instance_id)?; // G-4
    let mut dir = get_instances_dir();
    dir.push(instance_id);
    dir.push("screenshots");

    if !dir.exists() {
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("Error creando carpeta screenshots: {}", e))?;
    }

    let path_str = dir.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&path_str)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path_str)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "linux")]
    {
        linux_open_path(&path_str)?;
    }

    Ok(format!("Carpeta abierta: {}", path_str))
}

#[derive(Serialize, Deserialize)]
struct ScreenshotInfo {
    filename: String,
    modified: String,
}

#[tauri::command]
async fn get_instance_screenshots(instance_id: &str) -> Result<Vec<ScreenshotInfo>, String> {
    assert_safe_component(instance_id)?; // M-1
    let mut screenshots_dir = get_instances_dir();
    screenshots_dir.push(instance_id);
    screenshots_dir.push("screenshots");
    
    if !screenshots_dir.exists() {
        return Ok(Vec::new());
    }
    
    let mut screenshots = Vec::new();
    let entries = std::fs::read_dir(&screenshots_dir)
        .map_err(|e| format!("Error leyendo carpeta screenshots: {}", e))?;
    
    for entry in entries {
        if let Ok(entry) = entry {
            let path = entry.path();
            if path.is_file() {
                if let Some(ext) = path.extension() {
                    let ext_lower = ext.to_string_lossy().to_lowercase();
                    if ext_lower == "png" || ext_lower == "jpg" || ext_lower == "jpeg" {
                        if let Some(file_name) = path.file_name() {
                            let filename = file_name.to_string_lossy().to_string();
                            let modified = if let Ok(metadata) = std::fs::metadata(&path) {
                                if let Ok(modified_time) = metadata.modified() {
                                    if let Ok(duration) = modified_time.duration_since(std::time::UNIX_EPOCH) {
                                        let timestamp = duration.as_secs();
                                        let datetime = chrono::DateTime::<chrono::Utc>::from_timestamp(timestamp as i64, 0)
                                            .unwrap_or_else(|| chrono::Utc::now());
                                        datetime.format("%Y-%m-%d %H:%M:%S").to_string()
                                    } else {
                                        String::new()
                                    }
                                } else {
                                    String::new()
                                }
                            } else {
                                String::new()
                            };
                            
                            screenshots.push(ScreenshotInfo {
                                filename,
                                modified,
                            });
                        }
                    }
                }
            }
        }
    }
    
    screenshots.sort_by(|a, b| a.filename.cmp(&b.filename));
    Ok(screenshots)
}

/// Devuelve los bytes crudos de la captura como respuesta binaria del IPC (en
/// JS llega un ArrayBuffer). Antes devolvía `Vec<u8>`, que Tauri serializa a
/// JSON como lista de números: una PNG de 1,8 MB se convertía en ~7 MB de texto
/// que el WebView tenía que parsear, y con veinte capturas la galería tardaba
/// decenas de segundos en aparecer.
#[tauri::command]
async fn get_screenshot_data(instance_id: &str, filename: &str) -> Result<tauri::ipc::Response, String> {
    assert_safe_component(instance_id)?; assert_safe_component(filename)?; // G-4
    let mut screenshot_path = get_instances_dir();
    screenshot_path.push(instance_id);
    screenshot_path.push("screenshots");
    screenshot_path.push(filename);
    
    if !screenshot_path.exists() {
        return Err(format!("Screenshot no encontrada: {}", screenshot_path.display()));
    }
    
    std::fs::read(&screenshot_path)
        .map(tauri::ipc::Response::new)
        .map_err(|e| format!("Error leyendo screenshot: {}", e))
}

#[tauri::command]
async fn copy_screenshot_to_clipboard(instance_id: &str, filename: &str) -> Result<(), String> {
    assert_safe_component(instance_id)?; assert_safe_component(filename)?; // G-4
    let mut screenshot_path = get_instances_dir();
    screenshot_path.push(instance_id);
    screenshot_path.push("screenshots");
    screenshot_path.push(filename);
    
    if !screenshot_path.exists() {
        return Err(format!("Screenshot no encontrada: {}", screenshot_path.display()));
    }
    
    let img = image::open(&screenshot_path)
        .map_err(|e| format!("Error abriendo imagen: {}", e))?;
    
    let rgba_img = img.to_rgba8();
    let (width, height) = rgba_img.dimensions();
    let pixels = rgba_img.into_raw();
    
    let image_data = arboard::ImageData {
        width: width as usize,
        height: height as usize,
        bytes: std::borrow::Cow::Owned(pixels),
    };
    
    let mut clipboard = Clipboard::new()
        .map_err(|e| format!("Error inicializando portapapeles: {}", e))?;
    
    clipboard.set_image(image_data)
        .map_err(|e| format!("Error copiando imagen al portapapeles: {}", e))?;
    
    Ok(())
}

#[tauri::command]
async fn copy_screenshot_to_instance(instance_id: &str, source_path: &str) -> Result<String, String> {
    assert_safe_component(instance_id)?; reject_unsafe_path(source_path)?; // G-4
    let mut screenshots_dir = get_instances_dir();
    screenshots_dir.push(instance_id);
    screenshots_dir.push("screenshots");
    
    if !screenshots_dir.exists() {
        std::fs::create_dir_all(&screenshots_dir)
            .map_err(|e| format!("Error creando carpeta screenshots: {}", e))?;
    }
    
    let source = PathBuf::from(source_path);
    if !source.exists() {
        return Err(format!("Archivo fuente no existe: {}", source_path));
    }
    
    let file_name = source.file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Nombre de archivo inválido".to_string())?;
    
    let mut dest = screenshots_dir.clone();
    dest.push(file_name);
    
    let mut counter = 1;
    let mut final_dest = dest.clone();
    while final_dest.exists() {
        let stem = source.file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("screenshot");
        let ext = source.extension()
            .and_then(|e| e.to_str())
            .unwrap_or("png");
        let new_name = format!("{}_{}.{}", stem, counter, ext);
        final_dest = screenshots_dir.clone();
        final_dest.push(&new_name);
        counter += 1;
    }
    
    std::fs::copy(&source, &final_dest)
        .map_err(|e| format!("Error copiando screenshot: {}", e))?;
    
    Ok(final_dest.file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| file_name.to_string()))
}

#[tauri::command]
async fn rename_screenshot(instance_id: &str, old_filename: &str, new_filename: &str) -> Result<(), String> {
    assert_safe_component(instance_id)?; assert_safe_component(old_filename)?; assert_safe_component(new_filename)?; // G-4
    let mut screenshots_dir = get_instances_dir();
    screenshots_dir.push(instance_id);
    screenshots_dir.push("screenshots");
    
    let mut old_path = screenshots_dir.clone();
    old_path.push(old_filename);
    
    if !old_path.exists() {
        return Err(format!("Screenshot no encontrada: {}", old_filename));
    }
    
    let mut new_path = screenshots_dir.clone();
    new_path.push(new_filename);
    
    if new_path.exists() {
        return Err(format!("Ya existe un archivo con el nombre: {}", new_filename));
    }
    
    std::fs::rename(&old_path, &new_path)
        .map_err(|e| format!("Error renombrando screenshot: {}", e))?;
    
    Ok(())
}

#[tauri::command]
async fn write_temp_file(path: String, data: Vec<u8>) -> Result<(), String> {
    reject_unsafe_path(&path)?; // H1: bloquea '..' y caracteres de control
    reject_dangerous_write_target(&path)?; // LNCH ALTO: Startup/system/exe-dir
    std::fs::write(&path, data)
        .map_err(|e| format!("Error escribiendo archivo temporal: {}", e))?;
    Ok(())
}

#[tauri::command]
async fn delete_file(path: String) -> Result<(), String> {
    reject_unsafe_path(&path)?; // H1: comando sin callers legítimos — endurecido
    reject_dangerous_write_target(&path)?; // LNCH ALTO
    std::fs::remove_file(&path)
        .map_err(|e| format!("Error eliminando archivo: {}", e))?;
    Ok(())
}

#[tauri::command]
async fn delete_screenshot(instance_id: &str, filename: &str) -> Result<(), String> {
    assert_safe_component(instance_id)?; assert_safe_component(filename)?; // G-4
    let mut screenshot_path = get_instances_dir();
    screenshot_path.push(instance_id);
    screenshot_path.push("screenshots");
    screenshot_path.push(filename);
    
    if !screenshot_path.exists() {
        return Err(format!("Screenshot no encontrada: {}", filename));
    }
    
    std::fs::remove_file(&screenshot_path)
        .map_err(|e| format!("Error eliminando screenshot: {}", e))?;
    
    Ok(())
}

#[tauri::command]
async fn copy_screenshots_to_directory(instance_id: &str, filenames: Vec<String>, target_dir: String) -> Result<usize, String> {
    // G-4: instance_id y cada filename son componentes simples; target_dir lo
    // eligió el usuario en el diálogo del SO (puede ser absoluto) pero sin '..'.
    assert_safe_component(instance_id)?;
    for f in &filenames { assert_safe_component(f)?; }
    reject_unsafe_path(&target_dir)?;
    let mut screenshots_dir = get_instances_dir();
    screenshots_dir.push(instance_id);
    screenshots_dir.push("screenshots");
    
    let target_path = PathBuf::from(&target_dir);
    if !target_path.exists() {
        return Err(format!("El directorio destino no existe: {}", target_dir));
    }
    
    if !target_path.is_dir() {
        return Err(format!("La ruta especificada no es un directorio: {}", target_dir));
    }
    
    let mut copied_count = 0;
    
    for filename in filenames {
        let mut source_path = screenshots_dir.clone();
        source_path.push(&filename);
        
        if !source_path.exists() {
            println!("Screenshot no encontrada: {}", filename);
            continue;
        }
        
        let mut dest_path = target_path.clone();
        dest_path.push(&filename);
        
        // Si el archivo ya existe en el destino, agregar un número
        let mut final_dest = dest_path.clone();
        let mut counter = 1;
        while final_dest.exists() {
            let stem = dest_path.file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("screenshot");
            let ext = dest_path.extension()
                .and_then(|s| s.to_str())
                .unwrap_or("png");
            
            let new_name = format!("{} ({}).{}", stem, counter, ext);
            final_dest = target_path.clone();
            final_dest.push(new_name);
            counter += 1;
        }
        
        std::fs::copy(&source_path, &final_dest)
            .map_err(|e| format!("Error copiando {}: {}", filename, e))?;
        
        copied_count += 1;
    }
    
    Ok(copied_count)
}

fn update_instance_config_packs(instance_id: &str, packs: &[String]) -> Result<(), String> {
    let mut path = get_instances_dir();
    path.push(instance_id);

    // Bug: get_instances() llamaba a esta función para CADA instancia que el API
    // devolvía (en spawn). Eso creaba {instance_id}/ + instance_config.json para
    // instancias que el usuario nunca había lanzado — ensuciaba la carpeta de
    // instancias con docenas de folders vacíos.
    //
    // Ahora solo actualizamos config si la carpeta ya existe (= user ya lanzó la
    // instancia al menos una vez). Si no existe, los enabledResourcePacks se
    // sincronizarán en el siguiente launch via download_instance_config.
    if !path.exists() {
        return Ok(());
    }

    path.push("instance_config.json");

    let mut config: serde_json::Value = if path.exists() {
        let content = std::fs::read_to_string(&path)
            .map_err(|e| e.to_string())?;
        serde_json::from_str(&content)
            .unwrap_or_else(|_| serde_json::json!({}))
    } else {
        serde_json::json!({})
    };

    if let Some(obj) = config.as_object_mut() {
        obj.insert("enabledResourcePacks".to_string(), serde_json::json!(packs));
    }

    let new_content = serde_json::to_string_pretty(&config)
        .map_err(|e| e.to_string())?;

    std::fs::write(path, new_content)
        .map_err(|e| e.to_string())?;
        
    Ok(())
}

#[tauri::command]
async fn get_instances(username: Option<String>, role: Option<String>) -> Result<Vec<InstanceDto>, String> {
    let base = get_server_url();
    let url = format!("{}/api/instances", base);
    let client = create_http_client().map_err(|e| format!("Error creando cliente HTTP: {}", e))?;
    let username_param = username.unwrap_or_default();
    // Los query params username/role ya NO los usa el server para autorizar
    // (vulnerabilidad CR1: cualquiera mandaba ?role=admin). Se siguen enviando
    // por compatibilidad con servers viejos, pero la identidad real la deriva
    // el server del Authorization: Bearer <mc_token> que añade with_auth_headers.
    // Sin este header, el server (post-CR1) nos trata como anónimo y solo
    // devuelve instancias públicas — por eso aparecía "Username: anónimo".
    let mut query_params: Vec<(&str, String)> = vec![("username", username_param.clone())];
    if let Some(ref r) = role {
        if r == "admin" {
            query_params.push(("role", r.clone()));
        }
    }
    let resp = with_auth_headers(client.get(url).query(&query_params), &username_param)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("server error: {}", resp.status()));
    }
    let json = resp.json::<Vec<InstanceServer>>()
        .await
        .map_err(|e| e.to_string())?;
    
    let mapped: Vec<InstanceDto> = json.into_iter().map(|s| {
        InstanceDto {
            id: s.id.clone(),
            name: s.name,
            version: s.version,
            fabric: s.fabric,
            image_url: s.image_url.clone(),
            whitelist: s.visibility.to_lowercase() == "whitelist",
            visibility: s.visibility,
            whitelist_usernames: s.whitelist_usernames,
            created_by: s.created_by,
            created_at: s.created_at,
            memory_allocation: s.memory_allocation.clone(),
            enabled_resource_packs: s.enabled_resource_packs.clone(),
            block_singleplayer: s.block_singleplayer,
            disable_mods_singleplayer: s.disable_mods_singleplayer,
            capture_metadata_enabled: s.capture_metadata_enabled,
        }
    }).collect();
    
    for instance in &mapped {
        // Sincronizar packs habilitados localmente
        if let Some(ref packs) = instance.enabled_resource_packs {
            let instance_id = instance.id.clone();
            let packs_clone = packs.clone();
            tokio::spawn(async move {
                if let Err(e) = update_instance_config_packs(&instance_id, &packs_clone) {
                     println!("Error sincronizando config de packs para {}: {}", instance_id, e);
                }
            });
        }

        if let Some(ref image_url) = instance.image_url {
            // Los vídeos no: son decenas de MB y la interfaz los pide aparte (video_server en Linux).
            if !image_url.is_empty() && !video_server::is_mp4(image_url) {
                let instance_id = instance.id.clone();
                let image_url_clone = image_url.clone();
                tokio::spawn(async move {
                    if let Err(e) = cache_instance_image(&instance_id, &image_url_clone).await {
                        println!("Error cacheando imagen para instancia {}: {}", instance_id, e);
                    }
                });
            }
        }
    }
    
    Ok(mapped)
}

#[derive(Deserialize, Debug)]
struct InstanceServer {
    id: String,
    name: String,
    version: String,
    fabric: bool,
    #[serde(default, alias = "imageUrl", alias = "image_url")]
    image_url: Option<String>,
    visibility: String,
    #[serde(default, rename = "whitelistUsernames")]
    whitelist_usernames: Option<Vec<String>>,
    #[serde(default, rename = "createdBy")]
    created_by: Option<String>,
    #[serde(default, rename = "createdAt")]
    created_at: Option<String>,
    #[serde(default, alias = "memoryAllocation", alias = "memory_allocation")]
    memory_allocation: Option<String>,
    #[serde(default, rename = "enabledResourcePacks")]
    enabled_resource_packs: Option<Vec<String>>,
    #[serde(default, rename = "blockSingleplayer")]
    block_singleplayer: bool,
    #[serde(default, rename = "disableModsSingleplayer")]
    disable_mods_singleplayer: bool,
    #[serde(default = "default_capture_metadata_enabled", rename = "captureMetadataEnabled")]
    capture_metadata_enabled: bool,
}

fn default_capture_metadata_enabled() -> bool { true }

#[derive(Deserialize)]
#[allow(non_snake_case, dead_code)]
struct TokenResp { token: String, expiresIn: u32 }

#[tauri::command]
async fn mods_request_token(instance_id: String, username: String) -> Result<String, String> {
    let base = get_server_url();
    let url = format!("{}/api/mods/token", base);
    
    println!("=== SOLICITANDO TOKEN DE MODS ===");
    println!("URL: {}", url);
    println!("Instance ID: {}", instance_id);
    println!("Username: {}", username);
    
    let client = reqwest::Client::new();
    let request_body = serde_json::json!({"instanceId": instance_id, "username": username});
    println!("Request body: {}", request_body);

    let mut req = client.post(url).json(&request_body);
    if let Some(tok) = get_mc_access_token() {
        req = req.bearer_auth(tok);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| {
            println!("Error en la petición: {}", e);
            e.to_string()
        })?;
    
    let status = resp.status();
    println!("Response status: {}", status);
    
    if !status.is_success() { 
        let error_text = resp.text().await.unwrap_or_default();
        println!("Error response body: {}", error_text);
        return Err(format!("server error: {} - {}", status, error_text)); 
    }
    
    let body = resp.json::<TokenResp>().await.map_err(|e| {
        println!("Error parseando respuesta: {}", e);
        e.to_string()
    })?;
    
    println!("Token obtenido exitosamente");
    Ok(body.token)
}

#[derive(Deserialize)]
struct KeyResp { key: String }

#[tauri::command]
async fn mods_fetch_key(token: String) -> Result<String, String> {
    let base = get_server_url(); // M4: release siempre oficial
    let url = format!("{}/api/mods/key", base);
    let client = reqwest::Client::new();
    let resp = client
        .post(url)
        .json(&serde_json::json!({"token": token}))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() { return Err(format!("server error: {}", resp.status())); }
    let body = resp.json::<KeyResp>().await.map_err(|e| e.to_string())?;
    Ok(body.key)
}

#[tauri::command]
async fn mods_fetch_bundle(instance_id: String, token: String) -> Result<Vec<u8>, String> {
    let base = get_server_url(); // M4: release siempre oficial (vector de mods troyanizados)
    // Token via query param (?t=...) en lugar de header para permitir cacheado por Cloudflare CDN.
    let url = format!("{}/api/instances/{}/bundle?t={}", base, instance_id, urlencoding::encode(&token));
    let client = reqwest::Client::new();
    let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() { return Err(format!("server error: {}", resp.status())); }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    Ok(bytes.to_vec())
}

#[tauri::command]
async fn mods_decrypt_runtime(instance_id: String, username: String) -> Result<usize, String> {
    // 1) pedir token
    let token = mods_request_token(instance_id.clone(), username).await?;
    // 2) bundle cifrado
    let enc = mods_fetch_bundle(instance_id.clone(), token.clone()).await?;
    // 3) clave
    let key = mods_fetch_key(token).await?;
    // 4) descifrar en memoria
    let plain = mods_mem::read_bundle_plaintext(&enc, &key)?;
    // En esta etapa plain contendrÃ­a el zip con mods/config; integraciÃ³n con wrapper "in-memory" se harÃ¡ luego.
    Ok(plain.len())
}

#[tauri::command]
async fn check_server_status() -> Result<String, String> {
    let base = get_server_url(); // M4: release siempre oficial
    println!("Verificando estado del servidor: {}", base);
    
    let client = reqwest::Client::new();
    match client.get(&format!("{}/api/health", base)).send().await {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            println!("Servidor responde: {} - {}", status, body);
            Ok(format!("Servidor funcionando: {} - {}", status, body))
        }
        Err(e) => {
            println!("Error conectando al servidor: {}", e);
            Err(format!("No se puede conectar al servidor: {}", e))
        }
    }
}

/// Descarga mods directamente desde el endpoint /api/instances/:id/mods sin usar bundle
#[tauri::command]
async fn download_mods_direct_command(instance_id: String, username: String) -> Result<String, String> {
    assert_safe_component(&instance_id)?; // LNCH CRÍTICO
    BIGOTES_SERVES_MODS.store(false, Ordering::SeqCst); // standalone: siempre hornear
    let base = get_server_url(); // M4: release siempre oficial (vector de mods troyanizados)
    match download_mods_direct(&instance_id, &base, &username, None).await {
        Ok(count) => Ok(format!("{} mods descargados exitosamente", count)),
        Err(e) => Err(e)
    }
}


// FUNCIÓN ELIMINADA: download_mods_zip
// Esta función extraía mods desde un archivo ZIP y los descomprimía en la carpeta de la instancia,
// lo cual interfería con el sistema de encriptación que almacena los mods dentro del JAR del Fabric Loader
// en libraries\net\fabricmc\fabric-loader\
// Los mods ahora se manejan exclusivamente a través de add_mods_to_loader_jar_batch y funciones relacionadas.

// ─────────────────────────────────────────────────────────────────────────────
//  Sync Manifest — caché persistente del estado de descarga de cada instancia.
//  Permite saltear la extracción del loader JAR y el cálculo de SHA1 de
//  archivos locales cuando nada cambió, acelerando enormemente los launches
//  subsecuentes.
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
struct SyncManifestEntry {
    hash: Option<String>,
    size: Option<u64>,
    file_type: String,
    path: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct SyncManifest {
    loader_version: Option<String>,
    files: HashMap<String, SyncManifestEntry>,
    last_sync: Option<String>,
}

impl Default for SyncManifest {
    fn default() -> Self {
        Self {
            loader_version: None,
            files: HashMap::new(),
            last_sync: None,
        }
    }
}

/// No-op: load_sync_manifest devolvía un manifest que después se sobreescribía
/// (.clear() + repopulate) sin leerse, así que persistirlo era un leak inútil.
/// El .sync_manifest.json visible en instances/<id>/ exponía los nombres reales
/// de todos los mods + sus paths + hashes — info exactamente igual a la que
/// venía de /api/instances/<id>/files (cacheada localmente). Lo eliminamos.
///
/// Se devuelve un manifest vacío; los callsites lo repueblan y "guardan" (que
/// ya no escribe nada). Para compat de firma.
fn load_sync_manifest(_instance_id: &str) -> SyncManifest {
    SyncManifest::default()
}

/// No-op: ver nota en load_sync_manifest. Por seguridad también borra el
/// archivo viejo si quedó de versiones anteriores.
fn save_sync_manifest(instance_id: &str, _manifest: &SyncManifest) -> Result<(), String> {
    let mut path = get_instances_dir();
    path.push(instance_id);
    path.push(".sync_manifest.json");
    let _ = fs::remove_file(&path);
    Ok(())
}

/// SHA-256 de un buffer en hex minúscula (mismo formato que devuelve el API).
fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    format!("{:x}", hasher.finalize())
}

/// SHA-1 de un buffer en hex minúscula — mismo algoritmo que el campo `hash`
/// que manda /api/instances/:id/files para detectar cambios (routes.ts: "Calcula
/// SHA1 (compat: campo `hash`, usado por el launcher para detectar cambios)").
fn sha1_hex(data: &[u8]) -> String {
    let mut hasher = Sha1::new();
    hasher.update(data);
    format!("{:x}", hasher.finalize())
}

/// CR3: verifica que los bytes descargados de un mod coinciden con el SHA-256
/// que el API (autenticado vía bearer/Mojang sobre TLS) declaró para ese mod.
///
/// El bucket R2 se sirve por una URL firmada de Cloudflare; un atacante que
/// logre MITM/cache-poison el edge de R2 podría devolver un .jar manipulado con
/// código malicioso que se cargaría en la JVM. El hash de referencia NO viene
/// de R2: viene de la respuesta del API (TLS + bearer), así que comparar contra
/// él detecta cualquier manipulación del archivo en tránsito o en el bucket.
///
/// - `expected` = Some(hash) → comparación estricta (rechaza si no coincide).
/// - `expected` = None/"" → el server no pudo hashear (archivo ilegible en
///   disco del server): NO es un vector controlable por atacante (la respuesta
///   del API va por TLS), así que se acepta con warning en vez de bloquear.
fn verify_mod_sha256(data: &[u8], expected: Option<&str>, mod_name: &str) -> bool {
    match expected {
        Some(exp) if !exp.is_empty() => {
            let actual = sha256_hex(data);
            if actual.eq_ignore_ascii_case(exp) {
                true
            } else {
                eprintln!(
                    "[CR3] SHA-256 NO coincide para '{}': esperado={} obtenido={} ({} bytes) — RECHAZADO",
                    mod_name, exp, actual, data.len()
                );
                false
            }
        }
        _ => {
            // C-3: FAIL-CLOSED. El campo `hash` de referencia lo da el MISMO
            // server que sirve el .jar; fail-open permitía que un server
            // hostil/comprometido omitiera `sha256` y cargara cualquier .jar.
            // El API oficial SIEMPRE incluye sha256 por archivo (verificado),
            // así que ausencia = anómalo → se rechaza, no se carga en la JVM.
            eprintln!(
                "[CR3] '{}' sin sha256 de referencia del servidor — RECHAZADO (fail-closed, no se carga en la JVM)",
                mod_name
            );
            false
        }
    }
}

async fn download_mods_direct(instance_id: &str, base: &str, username: &str, window: Option<tauri::Window>) -> Result<usize, String> {
    assert_safe_component(instance_id)?; // LNCH CRÍTICO (apuntala A-2)
    println!(" [SYNC] Iniciando sincronización robusta para: {}", instance_id);
    emit_progress(&window, "preparing", "Preparando sincronización de mods...", 0, 100);

    let client = create_http_client_long_timeout().map_err(|e| format!("Error cliente HTTP: {}", e))?;

    // 2. Obtener lista de archivos del servidor
    emit_progress(&window, "listing", "Listando archivos del servidor...", 2, 100);
    let files_url = format!("{}/api/instances/{}/files", base, instance_id);
    let files_response = with_auth_headers(client.get(&files_url), username).send().await
        .map_err(|e| format!("Error obteniendo lista de archivos: {}", e))?;
    
    if !files_response.status().is_success() {
        return Err(format!("Error servidor: {}", files_response.status()));
    }
    
    let files_data: serde_json::Value = files_response.json().await.map_err(|e| e.to_string())?;
    let files_obj = files_data.get("files").and_then(|f| f.as_object()).ok_or("Respuesta inválida")?;
    
    let mut all_server_files = Vec::new();
    let categories = ["mods", "config", "texturepacks", "shaderpacks"];
    for cat in &categories {
        if let Some(arr) = files_obj.get(*cat).and_then(|a| a.as_array()) {
            for item in arr {
                let mut obj = item.as_object().cloned().unwrap_or_default();
                obj.insert("type".to_string(), serde_json::Value::String(cat.to_string()));
                all_server_files.push(obj);
            }
        }
    }
    // Extras
    if let Some(extras) = files_obj.get("extras").and_then(|e| e.as_object()) {
        for (extra_type, extra_list) in extras {
            if let Some(arr) = extra_list.as_array() {
                for item in arr {
                    let mut obj = item.as_object().cloned().unwrap_or_default();
                    obj.insert("type".to_string(), serde_json::Value::String(extra_type.clone()));
                    all_server_files.push(obj);
                }
            }
        }
    }

    // 3. Determinar versiones de loader (Migración)
    let server_loader_version = get_server_loader_version(instance_id).await.ok().flatten();
    let current_loader_version = get_current_loader_version_from_jar(instance_id);

    let loader_changed = match (&server_loader_version, &current_loader_version) {
        (Some(s), Some(c)) => s != c,
        (Some(_), None) => true,
        _ => false,
    };

    if loader_changed {
        println!(" [MIGRATE] Cambio de loader detectado: {:?} -> {:?}", current_loader_version, server_loader_version);
        if let Some(_) = &server_loader_version {
            emit_progress(&window, "loader", "Asegurando Fabric loader...", 5, 100);
            let _ = ensure_loader_exists(instance_id).await;
        }
    }

    // 4. POBLAR RAM: Fuente de verdad inicial es el JAR local
    let extraction_version = if loader_changed { current_loader_version.as_deref() } else { server_loader_version.as_deref() };
    let existing_mods_in_jar = extract_existing_mods_from_loader_jar_with_version(instance_id, extraction_version).unwrap_or_default();

    println!(" [SYNC] Inventario completo: {} mods existentes en el loader jar ({:?})", existing_mods_in_jar.len(), extraction_version);

    // Total de bytes a transferir = suma de tamaños de TODOS los archivos del servidor.
    // bytes_done irá sumando: lo que ya tenemos válido localmente + lo que descargamos.
    let total_bytes: u64 = all_server_files.iter().filter_map(|f| f.get("size").and_then(|s| s.as_u64())).sum();
    let mut bytes_done: u64 = 0;
    emit_progress(&window, "compare", "Verificando archivos locales...", 8, 100);

    // 5. Comparar y Descargar
    let mut sync_manifest = load_sync_manifest(instance_id);
    let mut name_mappings = load_mod_name_mapping(instance_id).unwrap_or_default();
    let mut mods_to_add_to_jar = Vec::new();
    let mut mods_to_remove_from_jar = Vec::new();
    let mut downloaded_count = 0;

    let server_mods: Vec<_> = all_server_files.iter().filter(|f| f.get("type").and_then(|t| t.as_str()) == Some("mods")).collect();
    
    // Identificar eliminaciones
    for (name, _) in &existing_mods_in_jar {
        let mut found = false;
        for s_mod in &server_mods {
            let s_name = s_mod.get("name").and_then(|n| n.as_str()).unwrap_or("");
            let encoded = name_mappings.get(s_name).cloned().unwrap_or_else(|| encode_mod_filename(s_name));
            if encoded == *name {
                found = true;
                break;
            }
        }
        if !found {
            println!(" [DELETE] Mod ya no está en servidor: {}", name);
            mods_to_remove_from_jar.push(name.clone());
        }
    }

    // El loop de descarga de mods SOLO corre si Bigotes Anticheat NO sirve los mods.
    // Con Bigotes Anticheat activo, los mods se sirven cifrados a RAM desde su propio
    // bundle (ETH_PIPE). Descargarlos acá sería peso muerto (doble descarga que se
    // descarta) y, con el loader jar limpio, re-descargaría TODO el set en cada
    // launch (porque el jar limpio hace que needs_action sea true para todos).
    // Sin Bigotes Anticheat (falla / no-Windows): el loop corre, descarga y hornea como
    // fallback (flow legacy), para alimentar al EmbeddedModsFinder del fork.
    let bigotes_active = BIGOTES_SERVES_MODS.load(Ordering::SeqCst);
    if bigotes_active {
        write_launch_log(instance_id, " [BIGOTES] activo → mods servidos a RAM; se omite descarga/horneado al loader jar");
        // Anti-leak: si un launch anterior (Bigotes Anticheat caído) horneó mods PLANOS en
        // resources/ del jar, los quitamos. Con ETH_PIPE el loader los ignora, pero
        // quedarían en disco extraíbles (jar contaminado) → derrotan el anticheat.
        match strip_baked_mods_from_loader_jar(instance_id) {
            Ok(0) => {}
            Ok(n) => write_launch_log(instance_id, &format!(" [BIGOTES] loader jar limpiado: {} mods horneados removidos de resources/ (anti-leak)", n)),
            Err(e) => write_launch_log(instance_id, &format!(" [BIGOTES] no se pudo limpiar resources/ del loader jar: {}", e)),
        }
        // Contamos los mods como "hechos" (Bigotes Anticheat los sirve a RAM) para que la
        // barra de progreso no salte: bytes_done arranca con el peso de los mods y
        // las fases siguientes (config/packs) continúan desde ahí hasta total_bytes.
        let mods_bytes: u64 = server_mods.iter()
            .filter_map(|m| m.get("size").and_then(|s| s.as_u64())).sum();
        bytes_done = bytes_done.saturating_add(mods_bytes);
        emit_progress(&window, "verifying", "Mods servidos por Bigotes Anticheat (RAM)", bytes_done, total_bytes);
    }

    // Procesar cada mod del servidor (solo sin Bigotes Anticheat)
    if !bigotes_active {
    for (idx, s_mod) in server_mods.iter().enumerate() {
        let s_name = s_mod.get("name").and_then(|n| n.as_str()).unwrap_or("");
        let s_hash = s_mod.get("hash").and_then(|h| h.as_str());
        let s_sha256 = s_mod.get("sha256").and_then(|h| h.as_str()); // CR3: hash de referencia
        let s_size = s_mod.get("size").and_then(|s| s.as_u64());
        let size_val = s_size.unwrap_or(0);

        let encoded_name = name_mappings.get(s_name).cloned().unwrap_or_else(|| {
            let coded = encode_mod_filename(s_name);
            name_mappings.insert(s_name.to_string(), coded.clone());
            coded
        });

        let mut needs_action = true;

        if let Some(info) = existing_mods_in_jar.get(&encoded_name) {
            if info.hash.as_deref() == s_hash && info.size == s_size {
                if !loader_changed {
                    needs_action = false;
                } else {
                    // Loader cambió: migrar el contenido del mod desde el JAR antiguo al nuevo
                    if let Some(data) = extract_mod_content_from_loader_jar(instance_id, current_loader_version.as_deref(), &encoded_name) {
                        mods_to_add_to_jar.push((encoded_name.clone(), data));
                        needs_action = false;
                        println!(" [MIGRATE] Mod {} migrado del loader antiguo sin descarga.", s_name);
                    }
                }
            }
        }

        if needs_action {
            println!(" [DOWNLOAD] Descargando: {}", s_name);
            emit_progress(&window, "downloading",
                format!("Descargando mod {}/{}: {}", idx + 1, server_mods.len(), s_name),
                bytes_done, total_bytes);
            let encoded_path = s_mod.get("path").and_then(|p| p.as_str()).unwrap_or(s_name)
                .split('/').map(|s| urlencoding::encode(s)).collect::<Vec<_>>().join("/");
            let url = format!("{}/api/instances/{}/files/{}", base, instance_id, encoded_path);
            // Endpoint que retorna {url, expiresIn} con signed URL de R2 si el mod está en
            // el bucket. Si R2 no disponible o 404, caemos al GET directo del API.
            let signed_url_endpoint = format!("{}/api/instances/{}/files/mods/{}/signed-url",
                base, instance_id, urlencoding::encode(s_name));

            let mut retry = 0;
            // Capturar el último fallo concreto para log al final (antes era silencioso).
            let mut last_fail: Option<String> = None;
            let mut got_it = false;
            while retry < 3 {
                // Intento 1: pedir signed URL al API, descargar de R2 (edge global, mucho más rápido).
                let r2_attempt = async {
                    let signed_resp = with_auth_headers(client.get(&signed_url_endpoint), username).send().await.ok()?;
                    if !signed_resp.status().is_success() { return None; }
                    let json: serde_json::Value = signed_resp.json().await.ok()?;
                    let r2_url = json.get("url").and_then(|u| u.as_str())?.to_string();
                    let dl = client.get(&r2_url).send().await.ok()?;
                    if !dl.status().is_success() { return None; }
                    dl.bytes().await.ok().map(|b| b.to_vec())
                }.await;

                if let Some(data) = r2_attempt {
                    // CR3: verificar el .jar de R2 contra el SHA-256 del API antes
                    // de aceptarlo. Si no coincide, NO romper: caer al GET directo
                    // del API (ruta de confianza) en vez de cargar un mod alterado.
                    if verify_mod_sha256(&data, s_sha256, s_name) {
                        let actual = data.len() as u64;
                        mods_to_add_to_jar.push((encoded_name.clone(), data));
                        downloaded_count += 1;
                        bytes_done = bytes_done.saturating_add(actual);
                        emit_progress(&window, "downloading",
                            format!("Descargado mod {}/{}: {} (CDN)", idx + 1, server_mods.len(), s_name),
                            bytes_done, total_bytes);
                        got_it = true;
                        break;
                    } else {
                        eprintln!("[CR3] Mod '{}' de R2 falló verificación — intentando GET directo del API", s_name);
                        last_fail = Some(format!("R2 sha256 mismatch"));
                    }
                }

                // Fallback: descargar directo del API como siempre.
                match with_auth_headers(client.get(&url), username).send().await {
                    Ok(resp) if resp.status().is_success() => {
                        match resp.bytes().await {
                            Ok(bytes) => {
                                let data = bytes.to_vec();
                                // CR3: verificar SHA-256 también en la ruta directa del
                                // API antes de cargar el mod en la JVM.
                                if !verify_mod_sha256(&data, s_sha256, s_name) {
                                    last_fail = Some("API sha256 mismatch".to_string());
                                    retry += 1;
                                    tokio::time::sleep(Duration::from_millis(500)).await;
                                    continue;
                                }
                                let actual = data.len() as u64;
                                mods_to_add_to_jar.push((encoded_name.clone(), data));
                                downloaded_count += 1;
                                bytes_done = bytes_done.saturating_add(actual);
                                emit_progress(&window, "downloading",
                                    format!("Descargado mod {}/{}: {}", idx + 1, server_mods.len(), s_name),
                                    bytes_done, total_bytes);
                                got_it = true;
                                break;
                            }
                            Err(e) => {
                                last_fail = Some(format!("body read error: {}", e));
                                retry += 1;
                                tokio::time::sleep(Duration::from_millis(500)).await;
                            }
                        }
                    },
                    Ok(resp) => {
                        last_fail = Some(format!("HTTP {}", resp.status()));
                        retry += 1;
                        tokio::time::sleep(Duration::from_millis(500)).await;
                    },
                    Err(e) => {
                        last_fail = Some(format!("connect error: {}", e));
                        retry += 1;
                        tokio::time::sleep(Duration::from_millis(500)).await;
                    }
                }
            }
            if !got_it {
                // Antes era silencioso (3 retries y a otra cosa). Eso hacía que la instancia
                // se lanzara sin mods cuando había problemas de red o auth, sin error claro.
                let reason = last_fail.unwrap_or_else(|| "desconocido".to_string());
                write_launch_log(instance_id, &format!(" [MOD-FAIL] No se pudo descargar mod '{}' tras 3 intentos: {}", s_name, reason));
                return Err(format!("Falló descarga de mod '{}': {}", s_name, reason));
            }
        } else {
            // No hay que descargarlo: el archivo ya está válido localmente, cuenta como "hecho"
            bytes_done = bytes_done.saturating_add(size_val);
            emit_progress(&window, "verifying",
                format!("Verificado mod {}/{}: {}", idx + 1, server_mods.len(), s_name),
                bytes_done, total_bytes);
        }
    }

    } // fin: if !bigotes_active — con Bigotes Anticheat activo no se descarga ni hornea

    // 6. Persistencia Física — SOLO si Bigotes Anticheat NO sirve los mods. Con el
    // Bigotes Anticheat activo los mods van a RAM por IPC y el loader ignora `resources/`
    // del jar (ETH_PIPE seteado), así que hornearlos sería peso muerto. Si el
    // Bigotes Anticheat no arrancó, horneamos como fallback (flow legacy).
    // (bigotes_active ya se leyó arriba, antes del loop de descarga.)
    let has_jar_changes = !mods_to_add_to_jar.is_empty() || !mods_to_remove_from_jar.is_empty();
    if bigotes_active && has_jar_changes {
        write_launch_log(instance_id, &format!(" [BIGOTES] activo → omitido horneado de {} mods en el loader jar (se sirven a RAM)", mods_to_add_to_jar.len()));
    }
    if has_jar_changes && !bigotes_active {
        println!(" [PERSIST] Actualizando JAR con {} cambios...", mods_to_add_to_jar.len() + mods_to_remove_from_jar.len());
        emit_progress(&window, "persisting", "Guardando mods en el loader jar...", bytes_done, total_bytes);
        let to_add_count = mods_to_add_to_jar.len();
        let to_add_names: Vec<String> = mods_to_add_to_jar.iter().map(|(n, _)| n.clone()).collect();
        // Antes era `let _ = ...`: cualquier fallo de escritura del JAR (zip corrupto,
        // disco lleno, otro proceso lo tiene abierto) se tragaba y la instancia se
        // lanzaba sin mods. Ahora lo propagamos para no enmascarar fallos silenciosos.
        if let Err(e) = add_mods_to_loader_jar_batch_with_removal_disk_persistent(instance_id, &mods_to_add_to_jar, &mods_to_remove_from_jar, &name_mappings).await {
            write_launch_log(instance_id, &format!(" [PERSIST-FAIL] Error escribiendo {} mods al loader jar: {}", to_add_count, e));
            return Err(format!("Error persistiendo mods en loader jar: {}", e));
        }
        // Verificar que los mods esperados efectivamente quedaron escritos.
        // (Captura corrupciones donde el JAR se reescribe vacío sin lanzar error.)
        if to_add_count > 0 {
            let post = extract_existing_mods_from_loader_jar_with_version(instance_id, server_loader_version.as_deref()).unwrap_or_default();
            let missing: Vec<&String> = to_add_names.iter().filter(|n| !post.contains_key(*n)).collect();
            if !missing.is_empty() {
                write_launch_log(instance_id, &format!(" [PERSIST-VERIFY] {} mods no quedaron en el JAR tras escribirlo (ej.: {})",
                    missing.len(),
                    missing.first().map(|s| s.as_str()).unwrap_or("")));
                return Err(format!("Verificación post-escritura falló: {} mods ausentes del JAR", missing.len()));
            }
        }
    }

    // 7. Procesar archivos no-mod (disco)
    let instance_path = { let mut p = get_instances_dir(); p.push(instance_id); p };
    let non_mod_files: Vec<_> = all_server_files.iter().filter(|f| f.get("type").and_then(|t| t.as_str()) != Some("mods")).collect();
    let non_mod_count = non_mod_files.len();
    for (idx, s_file) in non_mod_files.iter().enumerate() {
        let f_type = s_file.get("type").and_then(|t| t.as_str()).unwrap_or("config");
        let f_path = s_file.get("path").and_then(|p| p.as_str()).unwrap_or("");
        let f_name = s_file.get("name").and_then(|n| n.as_str()).unwrap_or("");
        let s_size = s_file.get("size").and_then(|s| s.as_u64()).unwrap_or(0);
        let s_hash = s_file.get("hash").and_then(|h| h.as_str());

        let rel_path = f_path.strip_prefix(&format!("{}/", f_type)).unwrap_or(f_name);

        // A-2: rel_path y f_type vienen de la respuesta del server. Un server
        // malicioso/MITM podía mandar "config/../../../Startup/x.bat" → escritura
        // arbitraria (persistencia/RCE).
        //
        // Antes había allowlist fija ["mods","config","resourcepacks",
        // "texturepacks","shaderpacks"] para f_type. Eso rompía carpetas
        // custom del admin (music, video, packs propios, etc.): el server las
        // mandaba en `extras` y el cliente las descartaba como "traversal".
        //
        // Ahora: validar f_type por FORMA en lugar de lista fija. Un nombre
        // seguro es [A-Za-z0-9_-]+ sin "..", sin "/", sin "\\", sin punto
        // inicial. Eso impide a un server malicioso usar "../" o
        // "C:\Windows" como f_type, manteniendo la garantía anti-traversal,
        // sin acoplar el cliente a una lista cerrada de tipos.
        let f_type_safe = !f_type.is_empty()
            && f_type.len() <= 64
            && !f_type.starts_with('.')
            && f_type.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
        if !f_type_safe
            || rel_path.is_empty()
            || rel_path.contains("..")
            || rel_path.starts_with('/')
            || rel_path.starts_with('\\')
            || std::path::Path::new(rel_path).is_absolute()
            || rel_path.split(['/', '\\']).any(|seg| seg == ".." || seg == ".")
        {
            eprintln!("[A-2] Ruta de archivo no-mod del server rechazada (posible traversal): type={:?} rel={:?}", f_type, rel_path);
            continue;
        }
        // Compat macOS/Linux: usar el separador del SO, no '\\' hardcodeado
        // (en macOS '\\' crearía un archivo con backslash literal en el nombre).
        let dest = instance_path.join(f_type).join(rel_path.replace('/', &std::path::MAIN_SEPARATOR.to_string()));
        // A-1: confinamiento canónico FAIL-CLOSED (antes fail-open). El guard de
        // strings de arriba (sin '..'/absoluto + f_type allowlist) es la
        // defensa principal y ya garantiza contención. Esto es defensa en
        // profundidad contra symlinks: si no podemos canonicalizar la
        // instancia, o el padre existe pero NO queda bajo ella, se descarta.
        let inst_canon = match instance_path.canonicalize() {
            Ok(c) => c,
            Err(_) => {
                eprintln!("[A-2] no se pudo canonicalizar instance_path — descartado: {}", dest.display());
                continue;
            }
        };
        if let Some(par) = dest.parent() {
            if par.exists() {
                match par.canonicalize() {
                    Ok(par_canon) if par_canon.starts_with(&inst_canon) => {}
                    _ => {
                        eprintln!("[A-2] dest fuera de la instancia (¿symlink?) — descartado: {}", dest.display());
                        continue;
                    }
                }
            }
        }

        // El tamaño es un filtro barato: si difiere, seguro hace falta descargar
        // (sin tocar disco de más). Si coincide, eso NO basta — un archivo puede
        // cambiar de contenido sin cambiar de bytes totales (ej. reemplazar un
        // config.json por otro del mismo tamaño) y antes se quedaba obsoleto en
        // el cliente para siempre. El server ya manda el SHA-1 de cada archivo
        // no-mod (campo `hash`, calculado para esto mismo); cuando está presente,
        // desempata por hash. Si el server no lo manda (server viejo o campo
        // ausente), se cae al comportamiento anterior (solo tamaño) — no es una
        // regresión frente a lo que había.
        let mut needs_dl = true;
        if dest.exists() {
            if let Ok(meta) = fs::metadata(&dest) {
                if meta.len() == s_size {
                    needs_dl = match s_hash {
                        Some(expected) if !expected.is_empty() => {
                            match fs::read(&dest) {
                                Ok(local_bytes) => !sha1_hex(&local_bytes).eq_ignore_ascii_case(expected),
                                Err(_) => true,
                            }
                        }
                        _ => false,
                    };
                }
            }
        }

        if needs_dl {
            let encoded_url_path = f_path.split('/').map(|s| urlencoding::encode(s)).collect::<Vec<_>>().join("/");
            let url = format!("{}/api/instances/{}/files/{}", base, instance_id, encoded_url_path);
            let signed_url_endpoint = format!("{}/signed-url", url);
            emit_progress(&window, "downloading",
                format!("Descargando {} {}/{}: {}", f_type, idx + 1, non_mod_count, f_name),
                bytes_done, total_bytes);

            // Intento 1: pedir signed URL al API y descargar de R2 (edge CDN).
            // Si el archivo no está en R2 o R2 no disponible, fallback al endpoint directo.
            let mut r2_bytes: Option<Vec<u8>> = None;
            if let Ok(signed_resp) = with_auth_headers(client.get(&signed_url_endpoint), username).send().await {
                if signed_resp.status().is_success() {
                    if let Ok(j) = signed_resp.json::<serde_json::Value>().await {
                        if let Some(r2_url) = j.get("url").and_then(|u| u.as_str()) {
                            if let Ok(dl) = client.get(r2_url).send().await {
                                if dl.status().is_success() {
                                    if let Ok(b) = dl.bytes().await {
                                        r2_bytes = Some(b.to_vec());
                                    }
                                }
                            }
                        }
                    }
                }
            }

            let bytes_opt = if let Some(b) = r2_bytes {
                Some(b)
            } else if let Ok(resp) = with_auth_headers(client.get(&url), username).send().await {
                if resp.status().is_success() { resp.bytes().await.ok().map(|b| b.to_vec()) } else { None }
            } else { None };

            if let Some(bytes) = bytes_opt {
                let actual = bytes.len() as u64;
                if let Some(parent) = dest.parent() { fs::create_dir_all(parent).ok(); }
                let _ = fs::write(&dest, &bytes);
                bytes_done = bytes_done.saturating_add(actual);
            }
        } else {
            bytes_done = bytes_done.saturating_add(s_size);
        }

        emit_progress(&window, "syncing",
            format!("Sincronizando {} {}/{}", f_type, idx + 1, non_mod_count),
            bytes_done, total_bytes);
    }

    emit_progress(&window, "done", "Sincronización completada", total_bytes, total_bytes);

    // 7.5: PRUNE — mirror inverso. Borrar archivos LOCALES que ya no estén
    // en el server (admin borró un config, una textura, etc. via Pterodactyl
    // → cliente lo refleja en el próximo launch).
    //
    // Política:
    //   * Carpetas "managed" siempre: config, resourcepacks, shaderpacks,
    //     texturepacks. Cualquier file local en estas que NO esté en server
    //     se borra.
    //   * Carpetas "managed dinámicas": cualquier top-level que aparezca en
    //     `all_server_files` (extras: music, video, xaero, etc.).
    //   * NUNCA tocar: saves, screenshots, logs, crash-reports, jars, mojang,
    //     mods (van en el JAR), libraries (vive fuera), backups, .fabric,
    //     .mixin.out, .cache, .data.
    //   * Skip archivos que empiezan con '.' (cache de mods, configs ocultos
    //     que mods crean para tracking interno).
    //   * Skip archivos del launcher en root (no están en managed dirs).
    {
        let mut server_paths: std::collections::HashSet<String> = std::collections::HashSet::new();
        for f in &all_server_files {
            if let Some(p) = f.get("path").and_then(|p| p.as_str()) {
                server_paths.insert(p.replace('\\', "/"));
            }
        }

        // Construir managed_dirs: hardcoded + cualquier dir extra que el server tenga
        let mut managed_dirs: std::collections::HashSet<String> = std::collections::HashSet::new();
        for d in ["config", "resourcepacks", "shaderpacks", "texturepacks"] {
            managed_dirs.insert(d.to_string());
        }
        for f in &all_server_files {
            if let Some(p) = f.get("path").and_then(|p| p.as_str()) {
                if let Some(top) = p.split('/').next() {
                    managed_dirs.insert(top.to_string());
                }
            }
        }
        // Nunca tocar estas (datos del usuario o caches MC/launcher)
        for never in ["mods", "libraries", "jars", "assets", "mojang", "saves",
                      "logs", "crash-reports", "screenshots", "backups",
                      ".fabric", ".mixin.out", ".cache"] {
            managed_dirs.remove(never);
        }

        let mut deleted_count = 0usize;
        for top_name in &managed_dirs {
            let top_dir = instance_path.join(top_name);
            if !top_dir.exists() || !top_dir.is_dir() { continue; }

            // Walk recursivo de la carpeta local
            let mut stack = vec![top_dir.clone()];
            while let Some(dir) = stack.pop() {
                let entries = match fs::read_dir(&dir) {
                    Ok(e) => e,
                    Err(_) => continue,
                };
                for entry in entries.flatten() {
                    let path = entry.path();
                    let name = match path.file_name().and_then(|n| n.to_str()) {
                        Some(n) => n.to_string(),
                        None => continue,
                    };
                    if path.is_dir() {
                        // No descender en dirs hidden (.cache de mods, etc.)
                        if !name.starts_with('.') {
                            stack.push(path);
                        }
                        continue;
                    }
                    // Skip archivos hidden (suelen ser de mods/runtime)
                    if name.starts_with('.') { continue; }

                    // rel path relativo a instance_path con '/' (mismo formato que server)
                    let rel = match path.strip_prefix(&instance_path) {
                        Ok(r) => r.to_string_lossy().replace('\\', "/"),
                        Err(_) => continue,
                    };

                    if !server_paths.contains(&rel) {
                        if let Err(e) = fs::remove_file(&path) {
                            eprintln!("[PRUNE] No se pudo borrar {}: {}", rel, e);
                        } else {
                            println!("[PRUNE] Borrado (no está en server): {}", rel);
                            deleted_count += 1;
                        }
                    }
                }
            }
        }
        if deleted_count > 0 {
            write_launch_log(instance_id, &format!(" [PRUNE] {} archivos borrados localmente para sincronizar con el server", deleted_count));
        }
    }

    // 8. Actualizar Manifest y mappings
    let _ = save_mod_name_mapping(instance_id, &name_mappings);
    sync_manifest.loader_version = server_loader_version;
    sync_manifest.files.clear();
    for f in &all_server_files {
         if let Some(n) = f.get("name").and_then(|n| n.as_str()) {
             sync_manifest.files.insert(n.to_string(), SyncManifestEntry {
                 hash: f.get("hash").and_then(|h| h.as_str()).map(|s| s.to_string()),
                 size: f.get("size").and_then(|s| s.as_u64()),
                 file_type: f.get("type").and_then(|t| t.as_str()).unwrap_or("").to_string(),
                 path: f.get("path").and_then(|p| p.as_str()).unwrap_or("").to_string(),
             });
         }
    }
    let _ = save_sync_manifest(instance_id, &sync_manifest);

    println!(" [DONE] Sincronización finalizada. {} mods descargados.", downloaded_count);
    Ok(downloaded_count)
}


fn extract_mod_content_from_loader_jar(instance_id: &str, version: Option<&str>, mod_name: &str) -> Option<Vec<u8>> {
    let loader_jar_path = find_loader_jar_with_version(instance_id, version)?;
    let file = std::fs::File::open(&loader_jar_path).ok()?;
    let mut archive = zip::ZipArchive::new(file).ok()?;
    
    // Primero probar si el nombre tal cual existe
    if let Ok(mut zip_file) = archive.by_name(mod_name) {
        let mut buffer = Vec::new();
        if std::io::Read::read_to_end(&mut zip_file, &mut buffer).is_ok() {
            return Some(buffer);
        }
    }

    let possible_paths = [
        format!("resources/{}", mod_name),
        format!("mods/{}", mod_name),
    ];
    
    for path in &possible_paths {
        if let Ok(mut zip_file) = archive.by_name(path) {
             let mut buffer = Vec::new();
             if std::io::Read::read_to_end(&mut zip_file, &mut buffer).is_ok() {
                 return Some(buffer);
             }
        }
    }
    None
}

#[derive(Clone)]
struct ModInfo {
    #[allow(dead_code)]
    name: String,
    hash: Option<String>,
    size: Option<u64>,
}

#[allow(dead_code)]
fn extract_existing_mods_from_loader_jar(instance_id: &str) -> Result<std::collections::HashMap<String, ModInfo>, String> {
    extract_existing_mods_from_loader_jar_with_version(instance_id, None)
}

fn extract_existing_mods_from_loader_jar_with_version(instance_id: &str, target_version: Option<&str>) -> Result<std::collections::HashMap<String, ModInfo>, String> {
    let loader_jar_path = match find_loader_jar_with_version(instance_id, target_version) {
        Some(path) => path,
        None => {
            return Ok(std::collections::HashMap::new());
        }
    };
    
    let file = fs::File::open(&loader_jar_path)
        .map_err(|e| format!("Error abriendo loader jar: {}", e))?;
    
    let mut archive = ZipArchive::new(file)
        .map_err(|e| format!("Error leyendo ZIP del loader jar: {}", e))?;
    
    let mut existing_mods = std::collections::HashMap::new();
    
    println!(" [SYNC] Extrayendo mods del JAR para poblar RAM (Instancia: {})...", instance_id);
    
    for i in 0..archive.len() {
        let mut zip_file = archive.by_index(i)
            .map_err(|e| format!("Error leyendo entrada {} del ZIP: {}", i, e))?;
        
        let name = zip_file.name().to_string();
        let mod_name_opt = if name.starts_with("resources/") && !name.ends_with("/") {
            name.strip_prefix("resources/").map(|s| s.to_string())
        } else if name.starts_with("mods/") && !name.ends_with("/") {
            name.strip_prefix("mods/").map(|s| s.to_string())
        } else {
            None
        };
        
        if let Some(mod_name) = mod_name_opt {
            let size = zip_file.size();
            let mut buffer = Vec::new();
            if zip_file.read_to_end(&mut buffer).is_ok() {
                let mut hasher = Sha1::new();
                hasher.update(&buffer);
                let hash = format!("{:x}", hasher.finalize());

                existing_mods.insert(mod_name.clone(), ModInfo {
                    name: mod_name,
                    hash: Some(hash),
                    size: Some(size as u64),
                });
            }
        }
    }

    println!(" [SYNC] Inventario del JAR: {} mods detectados.", existing_mods.len());
    Ok(existing_mods)
}

async fn get_server_loader_version(instance_id: &str) -> Result<Option<String>, String> {
    let server_url = get_server_url(); // M4: release siempre oficial
    
    let username = auth::load_session()
        .ok()
        .flatten()
        .map(|s| s.profile.gamertag)
        .unwrap_or_else(|| "TauriClient".to_string());
    
    let db_url = format!("{}/api/instances/{}/loader-version", server_url, instance_id);

    match with_auth_headers(reqwest::Client::new().get(&db_url), &username)
        .send()
        .await
    {
        Ok(response) => {
            if response.status().is_success() {
                if let Ok(result) = response.json::<serde_json::Value>().await {
                    if let Some(version) = result.get("loaderVersion").and_then(|v| v.as_str()) {
                        return Ok(Some(version.to_string()));
                    }
                }
            }
            Ok(None)
        }
        Err(e) => {
            println!("Error obteniendo versión del loader del servidor: {}", e);
            Ok(None)
        }
    }
}

fn get_current_loader_version_from_jar(instance_id: &str) -> Option<String> {
    let loader_jar_path = find_loader_jar(instance_id)?;
    
    if let Some(parent) = loader_jar_path.parent() {
        if let Some(version_dir) = parent.file_name() {
            if let Some(version_str) = version_dir.to_str() {
                return Some(version_str.to_string());
            }
        }
    }
    
    None
}

// Función para descargar instance_config.json del servidor
async fn download_instance_config(instance_id: &str, server_url: &str) -> Result<(), String> {
    let url = format!("{}/api/instances/{}/config", server_url, instance_id);
    
    println!("[Config Sync] Descargando desde: {}", url);
    
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Error creando cliente: {}", e))?;
    
    let response = client.get(&url)
        .send()
        .await
        .map_err(|e| format!("Error en request: {}", e))?;
    
    if !response.status().is_success() {
        return Err(format!("Server returned status: {}", response.status()));
    }
    
    let config_json = response.text()
        .await
        .map_err(|e| format!("Error leyendo response: {}", e))?;
    
    // Validar que sea JSON válido
    let _: serde_json::Value = serde_json::from_str(&config_json)
        .map_err(|e| format!("JSON inválido: {}", e))?;
    
    // Guardar en el cliente
    let mut config_path = get_instances_dir();
    config_path.push(instance_id);
    config_path.push("instance_config.json");
    
    std::fs::write(&config_path, config_json)
        .map_err(|e| format!("Error escribiendo config: {}", e))?;
    
    println!("[Config Sync] Guardado en: {:?}", config_path);
    Ok(())
}

#[tauri::command]
async fn download_instance_mods(instance_id: String, username: String, window: tauri::Window) -> Result<String, String> {
    download_instance_mods_inner(instance_id, username, Some(window)).await
}

async fn download_instance_mods_inner(instance_id: String, username: String, window: Option<tauri::Window>) -> Result<String, String> {
    assert_safe_component(&instance_id)?; // LNCH CRÍTICO (cubre el wrapper #[command])
    println!("=== DESCARGANDO MODS DE INSTANCIA ===");
    println!("ID: {}", instance_id);
    println!("Usuario: {}", username);
    check_abort!();
    
    let base = get_server_url(); // M4: release siempre oficial
    
    //  Sincronizar instance_config.json del servidor
    println!("[Config Sync] Descargando instance_config.json del servidor...");
    match download_instance_config(&instance_id, &base).await {
        Ok(_) => println!("[Config Sync] Config sincronizado exitosamente"),
        Err(e) => println!("[Config Sync] Error: {}, continuando...", e),
    }
    
    let server_loader_version = get_server_loader_version(&instance_id).await.ok().flatten();
    let current_loader_version = get_current_loader_version_from_jar(&instance_id);
    
    let loader_changed = match (&server_loader_version, &current_loader_version) {
        (Some(server), Some(current)) => server != current,
        (Some(_), None) => true,
        (None, _) => false,
    };
    
    if loader_changed {
        println!("Cambio de loader detectado: {} -> {:?}", 
            current_loader_version.as_deref().unwrap_or("desconocido"),
            server_loader_version.as_deref().unwrap_or("desconocido"));
        println!("🧹 Preparando nuevo loader antes de limpiar el antiguo...");
        
        // PRIMERO: Asegurar que el nuevo loader esté descargado
        if let Some(new_version) = &server_loader_version {
            println!("Asegurando que el nuevo loader {} esté descargado...", new_version);
            if let Err(e) = ensure_loader_exists(&instance_id).await {
                println!("Error asegurando nuevo loader: {}, continuando de todas formas...", e);
            } else {
                println!("Nuevo loader {} asegurado", new_version);
            }
        }
        
        // SEGUNDO: Eliminar loader antiguo si existe
        if let Some(old_version) = &current_loader_version {
            println!("Eliminando loader antiguo {}...", old_version);

            let mut old_loader_dir = get_libraries_dir(&instance_id);
            old_loader_dir.push("net");
            old_loader_dir.push("fabricmc");
            old_loader_dir.push("fabric-loader");
            old_loader_dir.push(old_version);
            
            if old_loader_dir.exists() {
                println!("Eliminando directorio del loader antiguo: {}", old_loader_dir.display());
                if let Err(e) = std::fs::remove_dir_all(&old_loader_dir) {
                    println!("Error eliminando loader antiguo: {}, continuando de todas formas...", e);
                } else {
                    println!("Loader antiguo {} eliminado exitosamente", old_version);
                }
            }
        }
    }
    
    let existing_mods_map = if !loader_changed {
        extract_existing_mods_from_loader_jar_with_version(&instance_id, server_loader_version.as_deref()).unwrap_or_default()
    } else {
        std::collections::HashMap::new()
    };
    
    let existing_mods_names: std::collections::HashSet<String> = existing_mods_map.keys().cloned().collect();
    
    println!("Mods existentes detectados: {}", existing_mods_names.len());
    
    let username_for_fallback = username.clone();
    
    let client = create_http_client().map_err(|e| {
        println!("Error creando cliente HTTP: {}", e);
        format!("Error de conexión: {}", e)
    })?;
    
    check_abort!();

    match client.get(&format!("{}/api/health", base)).send().await {
        Ok(resp) => {
            println!("Servidor responde: {}", resp.status());
        }
        Err(e) => {
            println!("Error conectando al servidor: {}", e);
            return Err(format!("No se puede conectar al servidor: {}. Asegúrate de que el servidor esté ejecutándose en {}", e, base));
        }
    }
    
    // MÉTODO DIRECTO: Descargar mods y almacenarlos en el fabric-loader JAR (sistema de encriptación)
    println!("Descargando mods mediante método directo (almacenamiento en fabric-loader JAR)...");

    // SEGUNDO intentar método alternativo directo (paralelo)
    println!("Intentando método directo (paralelo)...");
    match download_mods_direct(&instance_id, &base, &username_for_fallback, window.clone()).await {
        Ok(count) => {
            // ANTES: solo retornaba si count > 0; con count == 0 caía al método bundle.
            //
            // Esto destruía la instancia en cada 2do launch: download_mods_direct
            // veía el JAR con todos los mods correctos (hashes SHA-1 coincidían) →
            // needs_action=false para todos → no descargaba nada → Ok(0). El
            // wrapper interpretaba Ok(0) como "fallo, intenta bundle". El bundle
            // legacy traía cada entrada con `hash` = SHA-256, el cliente esperaba
            // SHA-1 en `hash` para comparar con el JAR (que extrae SHA-1) → todo
            // mismatcheaba → marcaba los 45 mods existentes como "necesitan
            // update" → re-encolaba descargas → verify_mod_sha256 (fail-closed)
            // los rechazaba todos porque el bundle no tenía campo `sha256`
            // separado → mods_to_add=[], mods_to_remove=[45] → JAR reescrito sin
            // los 45 mods. El usuario veía Minecraft vanilla en cada 2do launch.
            //
            // download_mods_direct es la ruta moderna (R2 + SHA-256 verificado
            // por archivo). Si retorna Ok, el estado del JAR es correcto sin
            // importar el count. count == 0 significa "no había trabajo", no
            // "fallo".
            println!("download_mods_direct OK: {} mods descargados/sincronizados", count);
            return Ok(format!("{} mods descargados/sincronizados (R2)", count));
        }
        Err(alt_error) => {
            println!("Método alternativo falló: {}, intentando método con bundle...", alt_error);
        }
    }
    
    // Si el método alternativo falló o no encontró mods, intentar con bundle
    println!("Intentando método con bundle cifrado...");
    
    // 1) pedir token
    println!("🔑 Solicitando token de mods...");
    let token = match mods_request_token(instance_id.clone(), username_for_fallback.clone()).await {
        Ok(t) => {
            println!("Token obtenido exitosamente");
            t
        }
        Err(e) => {
            println!("Error obteniendo token: {}", e);
            return Err(format!("Error obteniendo token: {}", e));
        }
    };
    
    // 2) bundle cifrado
    println!("Descargando bundle cifrado...");
    let enc = match mods_fetch_bundle(instance_id.clone(), token.clone()).await {
        Ok(bundle) => {
            println!("Bundle cifrado descargado: {} bytes", bundle.len());
            bundle
        }
        Err(e) => {
            println!("Error descargando bundle: {}", e);
            return Err(format!("Error descargando bundle: {}", e));
        }
    };
    
    // 3) clave
    println!("🔐 Obteniendo clave de descifrado...");
    let key = match mods_fetch_key(token.clone()).await {
        Ok(k) => {
            println!("Clave obtenida exitosamente");
            k
        }
        Err(e) => {
            println!("Error obteniendo clave: {}", e);
            return Err(format!("Error obteniendo clave: {}", e));
        }
    };
    
    // 4) descifrar en memoria
    let plain = mods_mem::read_bundle_plaintext(&enc, &key)?;
    println!("Bundle descifrado: {} bytes", plain.len());
    
    // Verificar que el bundle descifrado no esté vacío
    if plain.is_empty() {
        return Err("Bundle descifrado está vacío".to_string());
    }
    
    // Mostrar primeros bytes del bundle para debugging
    let preview_len = std::cmp::min(200, plain.len());
    let preview = String::from_utf8_lossy(&plain[..preview_len]);
    println!("Preview del bundle (primeros {} bytes): {}", preview_len, preview);
    
    // 5) parsear JSON del bundle
    let bundle_json: serde_json::Value = match serde_json::from_slice(&plain) {
        Ok(json) => json,
        Err(e) => {
            println!("Error parseando bundle JSON: {}", e);
            println!("Contenido del bundle (primeros 500 bytes): {}", 
                     String::from_utf8_lossy(&plain[..std::cmp::min(500, plain.len())]));
            println!("Bundle vacío o corrupto, intentando método alternativo de descarga directa...");
            
            // Intentar método alternativo de descarga directa
            match download_mods_direct(&instance_id, &base, &username_for_fallback, window.clone()).await {
                Ok(count) => {
                    if count > 0 {
                        return Ok(format!("{} mods descargados usando método alternativo", count));
                    } else {
                        return Err(format!("Bundle vacío y no hay mods disponibles para descargar. Error original: {} (bundle descifrado: {} bytes)", e, plain.len()));
                    }
                }
                Err(alt_error) => {
                    return Err(format!("Error parseando bundle JSON: {} (bundle descifrado: {} bytes). Método alternativo también falló: {}", e, plain.len(), alt_error));
                }
            }
        }
    };
    
    // 6) extraer archivos del bundle
    let files = bundle_json.get("files")
        .and_then(|f| f.as_array())
        .ok_or_else(|| "No se encontraron archivos en el bundle".to_string())?;
    
    println!("Archivos encontrados en bundle: {}", files.len());
    
    // Si el bundle está vacío (0 archivos), usar método alternativo
        if files.is_empty() {
            println!("Bundle decryptado está vacío, intentando descarga directa...");
            match download_mods_direct(&instance_id, &base, &username_for_fallback, window.clone()).await {
            Ok(count) => {
                // 0 mods es un estado válido (instancia vanilla, o admin removió todo).
                // No es un error — el launch debe proceder con Fabric loader sin mods.
                if count > 0 {
                    return Ok(format!("{} mods descargados usando método alternativo (bundle estaba vacío)", count));
                } else {
                    println!("Instancia sin mods en servidor. Procediendo con loader vanilla.");
                    return Ok("0 mods (instancia sin mods en servidor)".to_string());
                }
            }
            Err(alt_error) => {
                return Err(format!("Bundle vacío y método alternativo falló: {}", alt_error));
            }
        }
    }
    
    // Mostrar qué archivos están en el bundle
    for (i, file) in files.iter().enumerate() {
        if let Some(filename) = file.get("filename").and_then(|f| f.as_str()) {
            if let Some(filetype) = file.get("type").and_then(|t| t.as_str()) {
                println!("{}. {} ({})", i + 1, filename, filetype);
            } else {
                println!("{}. {} (tipo desconocido)", i + 1, filename);
            }
        }
    }
    
    // 7) preparar directorio de instancia
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    
    // Crear directorio de instancia si no existe
    if !instance_path.exists() {
        fs::create_dir_all(&instance_path).map_err(|e| e.to_string())?;
        println!("Directorio de instancia creado: {}", instance_path.display());
    }
    
    // Crear subdirectorios necesarios
    // Los mods van dentro del loader jar en {instance_id}/libraries/net/fabricmc/fabric-loader/.../
    let config_dir = instance_path.join("config");
    let resourcepacks_dir = instance_path.join("resourcepacks");
    let shaderpacks_dir = instance_path.join("shaderpacks");
    
    fs::create_dir_all(&config_dir).map_err(|e| format!("Error creando carpeta config: {}", e))?;
    fs::create_dir_all(&resourcepacks_dir).map_err(|e| format!("Error creando carpeta resourcepacks: {}", e))?;
    fs::create_dir_all(&shaderpacks_dir).map_err(|e| format!("Error creando carpeta shaderpacks: {}", e))?;
    
    println!("Directorios preparados en: {}", instance_path.display());
    
    // Cargar mapeo existente de nombres codificados
    let mut name_mappings = load_mod_name_mapping(&instance_id)
        .unwrap_or_else(|e| {
            println!("Error cargando mapeo de nombres (creando nuevo): {}", e);
            std::collections::HashMap::new()
        });
    
    let mut server_mod_names = std::collections::HashSet::new();
    for file in files.iter() {
        if ABORT_FLAG.load(Ordering::SeqCst) {
            return Err("Descarga de mods abortada".to_string());
        }
        if let Some(filename) = file.get("filename").and_then(|f| f.as_str()) {
            if file.get("type").and_then(|t| t.as_str()).unwrap_or("mods") == "mods" {
                server_mod_names.insert(filename.to_string());
            }
        }
    }
    
    let mut mods_to_remove: Vec<String> = Vec::new();
    
    for existing_mod_name in &existing_mods_names {
        let mut found_in_server = false;
        let mut needs_update = false;
        
        for server_mod_name in &server_mod_names {
            let matches = if server_mod_name == existing_mod_name {
                true
            } else if let Some(encoded) = name_mappings.get(server_mod_name) {
                encoded == existing_mod_name
            } else if let Some(encoded) = name_mappings.get(existing_mod_name) {
                encoded == server_mod_name
            } else {
                false
            };
            
            if matches {
                found_in_server = true;
                if let Some(existing_mod_info) = existing_mods_map.get(existing_mod_name) {
                    if let Some(server_mod_info) = files.iter()
                        .find(|f| f.get("type").and_then(|t| t.as_str()).unwrap_or("mods") == "mods" 
                            && f.get("filename").and_then(|n| n.as_str()) == Some(server_mod_name.as_str())) {
                        
                        let server_hash = server_mod_info.get("hash").and_then(|h| h.as_str());
                        let server_size = server_mod_info.get("size").and_then(|s| s.as_u64());
                        
                        if let (Some(existing_hash), Some(existing_size), Some(server_hash_val), Some(server_size_val)) = 
                            (existing_mod_info.hash.as_ref(), existing_mod_info.size, server_hash, server_size) {
                            if existing_hash != server_hash_val || existing_size != server_size_val {
                                needs_update = true;
                                break;
                            }
                        }
                    }
                }
                break;
            }
        }
        
        if !found_in_server {
            println!("Mod {} ya no está en el servidor, marcado para eliminación", existing_mod_name);
            mods_to_remove.push(existing_mod_name.clone());
        } else if needs_update {
            if let Some(_existing_mod_info) = existing_mods_map.get(existing_mod_name) {
                println!("Mod {} tiene versión diferente, marcado para actualización", existing_mod_name);
                mods_to_remove.push(existing_mod_name.clone());
            }
        }
    }
    
    let mut mods_to_remove_final_bundle: Vec<String> = Vec::new();
    
    for mod_name_to_remove in &mods_to_remove {
        mods_to_remove_final_bundle.push(mod_name_to_remove.clone());
        if let Some(encoded_name) = name_mappings.get(mod_name_to_remove) {
            if !mods_to_remove_final_bundle.contains(encoded_name) {
                mods_to_remove_final_bundle.push(encoded_name.clone());
                println!("Agregando nombre codificado para eliminación: {} -> {}", mod_name_to_remove, encoded_name);
            }
        }
        for (original, encoded) in &name_mappings {
            if encoded == mod_name_to_remove && !mods_to_remove_final_bundle.contains(original) {
                mods_to_remove_final_bundle.push(original.clone());
                println!("Agregando nombre original para eliminación: {} -> {}", encoded, original);
            }
        }
    }
    
    println!("Análisis de mods:");
    println!("Mods en servidor: {}", server_mod_names.len());
    println!("Mods existentes: {}", existing_mods_names.len());
    println!("Mods a eliminar/actualizar: {}", mods_to_remove_final_bundle.len());
    
    let mut mods_to_add: Vec<(String, Vec<u8>)> = Vec::new();
    let mut mods_count = 0;
    let mut config_count = 0;
    let mut problematic_mods = Vec::new();
    
    println!("Iniciando procesamiento de {} archivos del bundle...", files.len());
    
    struct ModTask {
        filename: String,
        file_type: String,
        url: String,
        #[allow(dead_code)]
        json_file: serde_json::Value,
    }
    
    let mut tasks = Vec::new();
    
    for (_index, file) in files.iter().enumerate() {
        let filename = file.get("filename")
            .and_then(|n| n.as_str())
            .ok_or_else(|| "Archivo sin nombre".to_string())?;
        
        let file_type = file.get("type")
            .and_then(|t| t.as_str())
            .unwrap_or("mods");
        
        let server_hash = file.get("hash").and_then(|h| h.as_str()).map(|s| s.to_string());
        let server_size = file.get("size").and_then(|s| s.as_u64());
        
        let should_process = match file_type {
            "mods" => {
                let encoded_name = name_mappings.get(filename).cloned()
                    .unwrap_or_else(|| encode_mod_filename(filename));
                
                let exists_in_jar = existing_mods_names.contains(&encoded_name) || existing_mods_names.contains(filename);
                
                if exists_in_jar && !loader_changed {
                    if let (Some(server_hash_val), Some(server_size_val)) = (server_hash.as_ref(), server_size) {
                        let existing_mod_key = if existing_mods_map.contains_key(&encoded_name) {
                            &encoded_name
                        } else if existing_mods_map.contains_key(filename) {
                            filename
                        } else {
                            ""
                        };
                        
                        if !existing_mod_key.is_empty() {
                            if let Some(existing_mod_info) = existing_mods_map.get(existing_mod_key) {
                                if let (Some(existing_hash), Some(existing_size)) = (existing_mod_info.hash.as_ref(), existing_mod_info.size) {
                                    if existing_hash == server_hash_val && existing_size == server_size_val {
                                        // println!("Mod {} ya existe con hash y size correctos, omitiendo", filename);
                                        continue;
                                    } else {
                                        println!("Mod {} tiene hash o size diferente, actualizando...", filename);
                                    }
                                } else {
                                    println!("Mod {} existe pero sin hash/size, actualizando...", filename);
                                }
                            }
                        }
                    } else {
                        println!("Mod {} existe pero no hay info del servidor, verificando...", filename);
                    }
                }
                true
            }
            _ => {
                // Cualquier otro tipo se escribe en instance_path/{file_type}/, preservando subrutas.
                // Si el tipo viene vacío, se escribe directamente en la raíz de la instancia.
                let custom_dir = if file_type.is_empty() {
                    instance_path.clone()
                } else {
                    instance_path.join(file_type)
                };
                let target_dir = match file_type {
                    "config" => config_dir.clone(),
                    "texturepacks" | "resourcepacks" => resourcepacks_dir.clone(),
                    "shaderpacks" => shaderpacks_dir.clone(),
                    _ => custom_dir,
                };
                if !target_dir.exists() {
                    let _ = std::fs::create_dir_all(&target_dir);
                }

                let file_path = target_dir.join(filename);
                let exists_locally = file_path.exists();

                if exists_locally {
                    // println!("Archivo {} ya existe localmente, actualizando...", filename);
                } else {
                    println!("Archivo {} no existe localmente, descargando...", filename);
                }
                true
            }
        };
        
        if should_process {
             println!("Agregando tarea de descarga: {} (tipo: {})", filename, file_type);
             let encoded_filename_url = urlencoding::encode(filename);
             let file_url = format!("{}/api/instances/{}/files/{}/{}", base, instance_id, file_type, encoded_filename_url);
             
             tasks.push(ModTask {
                 filename: filename.to_string(),
                 file_type: file_type.to_string(),
                 url: file_url,
                 json_file: file.clone(),
             });
        }
    }
    
    println!("Descargando {} archivos en paralelo...", tasks.len());
    
    // Resultados: (ModTask, Result<Bytes, String>)
    type DownloadResult = (ModTask, Result<Vec<u8>, String>);
    let results: Arc<Mutex<Vec<DownloadResult>>> = Arc::new(Mutex::new(Vec::new()));
    
    let queue = Arc::new(Mutex::new(tasks));
    let num_workers = 32;
    let mut handles = Vec::new();
    // long_timeout (600s) en lugar del default 120s: descargas de mods de 50-80 MB
    // tardan más de 2 min en conexiones lentas y caían con "error decoding response body".
    let client = create_http_client_long_timeout().unwrap_or_else(|_| reqwest::Client::new());
    
    for _ in 0..num_workers {
        let queue = queue.clone();
        let results = results.clone();
        let client = client.clone();
        let token = token.clone();
        
        handles.push(tokio::spawn(async move {
             'mod_worker_loop: loop {
                 if ABORT_FLAG.load(Ordering::SeqCst) { break 'mod_worker_loop; }
                 
                 let task = {
                     let mut lock = queue.lock().unwrap();
                     lock.pop()
                 };
                 
                 match task {
                     Some(task) => {
                         if ABORT_FLAG.load(Ordering::SeqCst) { break 'mod_worker_loop; }

                         // Intento 1: pedir signed URL al API y descargar de R2 (edge CDN) para
                         // CUALQUIER tipo de archivo (mods, config, resourcepacks, shaderpacks...).
                         // Si el archivo no está en R2 o R2 no disponible, cae al fallback HTTP directo.
                         let mut r2_data: Option<Vec<u8>> = None;
                         let r2_eligible = matches!(task.file_type.as_str(),
                             "mods" | "config" | "resourcepacks" | "texturepacks" | "shaderpacks");
                         if r2_eligible {
                             // task.url tiene forma {base}/api/instances/{id}/files/{type}/{filename-encoded}
                             let signed_endpoint = format!("{}/signed-url", task.url.split('?').next().unwrap_or(&task.url));
                             let separator = if signed_endpoint.contains('?') { '&' } else { '?' };
                             let signed_with_token = format!("{}{}t={}", signed_endpoint, separator, urlencoding::encode(&token));
                             if let Ok(signed_resp) = client.get(&signed_with_token).send().await {
                                 if signed_resp.status().is_success() {
                                     if let Ok(json) = signed_resp.json::<serde_json::Value>().await {
                                         if let Some(r2_url) = json.get("url").and_then(|u| u.as_str()) {
                                             if let Ok(dl) = client.get(r2_url).send().await {
                                                 if dl.status().is_success() {
                                                     if let Ok(b) = dl.bytes().await {
                                                         r2_data = Some(b.to_vec());
                                                     }
                                                 }
                                             }
                                         }
                                     }
                                 }
                             }
                         }

                         if let Some(data) = r2_data {
                             results.lock().unwrap().push((task, Ok(data)));
                             continue 'mod_worker_loop;
                         }

                         // Fallback: token via query, descarga directa del API.
                         let separator = if task.url.contains('?') { '&' } else { '?' };
                         let url_with_token = format!("{}{}t={}", task.url, separator, urlencoding::encode(&token));
                         let resp = client.get(&url_with_token).send().await;
                             
                         match resp {
                             Ok(response) => {
                                 if response.status().is_success() {
                                     match response.bytes().await {
                                         Ok(bytes) => {
                                             results.lock().unwrap().push((task, Ok(bytes.to_vec())));
                                         }
                                         Err(e) => {
                                              results.lock().unwrap().push((task, Err(format!("Error leyendo bytes: {}", e))));
                                         }
                                     }
                                 } else {
                                      results.lock().unwrap().push((task, Err(format!("HTTP Error: {}", response.status()))));
                                 }
                             }
                             Err(e) => {
                                 results.lock().unwrap().push((task, Err(format!("Error de conexión: {}", e))));
                             }
                         }
                     }
                     None => break 'mod_worker_loop,
                 }
             }
        }));
    }
    
    for handle in handles { let _ = handle.await; }
    
    if ABORT_FLAG.load(Ordering::SeqCst) { return Err("Descarga abortada por el usuario".to_string()); }
    
    // Procesar resultados secuencialmente
    let results_vec = {
        let mut lock = results.lock().unwrap();
        std::mem::take(&mut *lock)
    };
    
    println!("Descargas paralelas finalizadas. Procesando resultados...");
    
    for (task, result) in results_vec {
        let filename = &task.filename;
        let file_type = &task.file_type;
        
        match result {
            Ok(file_data) => {
                if file_data.is_empty() {
                    println!("ADVERTENCIA: Archivo descargado está vacío: {}", filename);
                    continue;
                }
                
                let encoded_filename = if file_type == "mods" {
                    if let Some(coded) = name_mappings.get(filename) {
                        coded.clone()
                    } else {
                        let coded = encode_mod_filename(filename);
                        name_mappings.insert(filename.to_string(), coded.clone());
                        // println!("🔐 Nombre codificado: {} -> {}", filename, coded);
                        coded
                    }
                } else {
                    filename.to_string()
                };
                
                 if file_type == "mods" {
                    // G-2/CR3: la ruta bundle también verifica el SHA-256 contra
                    // el hash del API ANTES de inyectar el .jar en el loader que
                    // ejecuta la JVM. Antes esta ruta paralela elidía la
                    // verificación por completo (bypass de CR3).
                    let bundle_sha256 = task.json_file.get("sha256").and_then(|h| h.as_str());
                    if !verify_mod_sha256(&file_data, bundle_sha256, filename) {
                        eprintln!("[CR3] Mod '{}' (bundle) falló verificación SHA-256 — DESCARTADO, no se carga en la JVM", filename);
                        continue;
                    }
                    println!("Mod preparado para añadir al loader jar: {} ({} bytes)", encoded_filename, file_data.len());
                    mods_to_add.push((encoded_filename.clone(), file_data));
                 } else {
                     let target_dir = match file_type.as_str() {
                        "config" => config_dir.clone(),
                        "texturepacks" | "resourcepacks" => resourcepacks_dir.clone(),
                        "shaderpacks" => shaderpacks_dir.clone(),
                        "" => instance_path.clone(),
                        other => instance_path.join(other),
                     };

                     // Path traversal guard simple: rechazar `..` o rutas absolutas en el filename
                     let unsafe_path = encoded_filename.split(['/', '\\'])
                         .any(|seg| seg == ".." || seg.is_empty() && encoded_filename.starts_with(['/', '\\']));
                     if unsafe_path || std::path::Path::new(&encoded_filename).is_absolute() {
                         println!("⚠️ Filename inseguro, descartando: {}", encoded_filename);
                         continue;
                     }

                     let normalized_filename = encoded_filename.replace('/', std::path::MAIN_SEPARATOR.to_string().as_str());
                     let file_path = target_dir.join(&normalized_filename);

                     if let Some(parent) = file_path.parent() {
                        if !parent.exists() { let _ = fs::create_dir_all(parent); }
                     }

                     println!("📥 Guardando {} en {}", encoded_filename, file_path.display());
                     if let Err(e) = fs::write(&file_path, &file_data) {
                         println!("Error guardando archivo en disco: {}", e);
                         return Err(format!("Error guardando archivo {} en disco: {}", file_path.display(), e));
                     } else {
                         println!("✅ {} guardado ({} bytes)", encoded_filename, file_data.len());
                     }
                 }
                 
                 // Contar
                 match file_type.as_str() {
                    "mods" => {
                        let is_fabric_api = filename.contains("fabric-api");
                        let is_problematic_fabric_api = filename.contains("0.116.6") || filename.contains("0.116.7") || filename.contains("0.116.8");
                        
                        if is_fabric_api && is_problematic_fabric_api {
                            println!("Fabric API problemático detectado: {} - se reemplazará automáticamente", filename);
                            problematic_mods.push((filename.to_string(), "Fabric API problemático".to_string()));
                            
                            println!("Reemplazando con versión compatible...");
                            if let Ok(alternative_data) = download_alternative_fabric_api_dynamic(&instance_id).await {
                                let alternative_filename = format!("fabric-api-{}.jar", get_stable_fabric_api_version(&instance_id));
                                mods_to_add.push((alternative_filename.clone(), alternative_data));
                                mods_count += 1;
                            }
                        } else {
                            mods_count += 1;
                        }
                    },
                    "texturepacks" => { println!("Texture pack guardado: {}", filename); },
                    "shaderpacks" => { println!("🎨 Shader pack guardado: {}", filename); },
                    _ => { config_count += 1; }
                 }
            }
            Err(e) => {
                println!("Error descargando {}: {}", filename, e);
                return Err(format!("Error descargando archivo {}: {}", filename, e));
            }
        }
    }
    
    if !mods_to_remove.is_empty() {
        println!("Eliminando {} mods que ya no están en el servidor...", mods_to_remove.len());
        for mod_name in &mods_to_remove {
            println!("- Eliminando: {}", mod_name);
        }
    }
    
    // Persistir los mods directamente dentro del loader jar (resources/).
    // El EmbeddedModsFinder del fabric-loader+local los descubre al arrancar.
    //
    // Guardia anti-wipe: si la ruta bundle no logró descargar ni UN solo mod
    // (mods_to_add vacío) pero quiere eliminar varios mods existentes, eso es
    // sospechoso. Pasó cuando verify_mod_sha256 rechazaba todos los .jar del
    // bundle (porque el bundle no traía campo `sha256` separado) y el cliente
    // procedía a borrar los 45 mods del JAR sin reemplazos → instancia vanilla
    // en cada 2do launch. Mejor abortar y dejar la instancia como estaba.
    if mods_to_add.is_empty() && !mods_to_remove_final_bundle.is_empty() {
        write_launch_log(&instance_id, &format!(
            " [BUNDLE-SAFE] Saltando reescritura del JAR: 0 mods nuevos vs {} a eliminar — preserva mods existentes en lugar de vaciar el JAR",
            mods_to_remove_final_bundle.len()
        ));
        println!("Sin cambios pendientes seguros en el loader jar (anti-wipe)");
    } else if (!mods_to_add.is_empty() || !mods_to_remove_final_bundle.is_empty()) && BIGOTES_SERVES_MODS.load(Ordering::SeqCst) {
        // Bigotes Anticheat activo: los mods se sirven a RAM por IPC, no se hornean en el
        // loader jar (el loader ignora resources/ con ETH_PIPE). El horneado solo
        // corre como fallback cuando Bigotes Anticheat no arrancó.
        write_launch_log(&instance_id, &format!(" [BIGOTES] activo → omitido horneado de {} mods en el loader jar (se sirven a RAM)", mods_to_add.len()));
    } else if !mods_to_add.is_empty() || !mods_to_remove_final_bundle.is_empty() {
        println!(
            "Escribiendo en el loader jar: +{} mods / -{} mods",
            mods_to_add.len(),
            mods_to_remove_final_bundle.len()
        );
        let to_add_count = mods_to_add.len();
        let to_add_names: Vec<String> = mods_to_add.iter().map(|(n, _)| n.clone()).collect();
        if let Err(e) = add_mods_to_loader_jar_batch_with_removal_disk_persistent(
            &instance_id,
            &mods_to_add,
            &mods_to_remove_final_bundle,
            &name_mappings,
        ).await {
            // Antes el error se imprimía a println! pero la función seguía devolviendo
            // Ok, así que la instancia se lanzaba sin los mods. Propagamos.
            write_launch_log(&instance_id, &format!(" [PERSIST-FAIL bundle] Error escribiendo {} mods al loader jar: {}", to_add_count, e));
            return Err(format!("Error persistiendo mods (bundle) en loader jar: {}", e));
        }
        if to_add_count > 0 {
            // Verificar que los mods esperados quedaron escritos en el JAR.
            // El loader version puede no estar disponible en este punto del flujo bundle,
            // así que usamos find_loader_jar (sin versión) implícito de extract.
            let post = extract_existing_mods_from_loader_jar(&instance_id).unwrap_or_default();
            let missing: Vec<&String> = to_add_names.iter().filter(|n| !post.contains_key(*n)).collect();
            if !missing.is_empty() {
                write_launch_log(&instance_id, &format!(" [PERSIST-VERIFY bundle] {} mods no quedaron en el JAR tras escribirlo (ej.: {})",
                    missing.len(),
                    missing.first().map(|s| s.as_str()).unwrap_or("")));
                return Err(format!("Verificación post-escritura (bundle) falló: {} mods ausentes del JAR", missing.len()));
            }
        }
    } else {
        println!("Sin cambios pendientes en el loader jar");
    }
    
    // Reportar mods problemÃ¡ticos
    if !problematic_mods.is_empty() {
        println!("Mods problemáticos detectados:");
        for (mod_name, error) in &problematic_mods {
            println!("- {}: {}", mod_name, error);
        }
    }
    
    println!("=== DESCARGA COMPLETADA ===");
    // Guardar mapeo de nombres codificados
    if !name_mappings.is_empty() {
        if let Err(e) = save_mod_name_mapping(&instance_id, &name_mappings) {
            println!("Error guardando mapeo de nombres: {}", e);
        }
    }
    
    println!("Mods guardados permanentemente en disco: {}", mods_count);
    println!("Archivos de config guardados permanentemente: {}", config_count);
    println!("Total de archivos guardados: {}", mods_count + config_count);
    println!("Ubicación base: {}", instance_path.display());
    
    // Los mods se guardan dentro del loader jar, no en una carpeta externa
    println!("Mods guardados dentro del loader jar: {} mods, {} archivos de config", mods_count, config_count);
    
    Ok(format!("Descarga completada y guardada en disco: {} mods, {} archivos de config", mods_count, config_count))
}



#[derive(Deserialize, Serialize)]
struct Manifest { 
    id: String, 
    hash: String, 
    version: u32, 
    #[serde(alias = "updated_at", alias = "updatedAt")]
    updated_at: String 
}

#[tauri::command]
async fn fetch_manifest(instance_id: String) -> Result<Manifest, String> {
    let base = get_server_url(); // M4: release siempre oficial
    let url = format!("{}/api/instances/{}/manifest", base, instance_id);
    println!("Solicitando manifiesto desde: {}", url);
    
    let client = create_http_client().map_err(|e| {
        println!("Error creando cliente HTTP: {}", e);
        format!("Error de conexión: {}", e)
    })?;
    let resp = client.get(&url).send().await.map_err(|e| {
        println!("Error de conexión: {}", e);
        if e.is_timeout() {
            println!("Timeout - La conexión tardó demasiado (posible problema de red o servidor lento)");
        } else if e.is_connect() {
            println!("Error de conexión - No se pudo conectar al servidor (posible bloqueo de red o servidor inaccesible)");
        }
        format!("Error de conexión: {}", e)
    })?;
    
    println!("Respuesta del servidor: {}", resp.status());
    
    if !resp.status().is_success() { 
        let status = resp.status();
        let text = resp.text().await.unwrap_or_else(|_| "No se pudo leer el cuerpo de la respuesta".to_string());
        
        // 404 "No bundle" es normal si la instancia no tiene mods encriptados
        if status == 404 && text.contains("No bundle") {
            println!("[manifest]  La instancia no tiene bundle de mods encriptados (esto es normal)");
            return Err("No bundle".to_string());
        }
        
        println!("Error del servidor: {} - {}", status, text);
        return Err(format!("Error del servidor: {} - {}", status, text)); 
    }
    
    // Leer el texto de la respuesta primero para debug
    let response_text = resp.text().await.map_err(|e| {
        println!("Error leyendo respuesta: {}", e);
        format!("Error leyendo respuesta: {}", e)
    })?;
    
    println!("Respuesta del servidor: {}", response_text);
    
    // Intentar parsear el JSON
    serde_json::from_str::<Manifest>(&response_text).map_err(|e| {
        println!("Error parseando JSON: {}", e);
        println!("Texto recibido: {}", response_text);
        format!("Error parseando JSON: {} - Texto: {}", e, response_text)
    })
}

fn manifest_path(instance_id: &str) -> PathBuf {
    let mut p = get_base_dir();
    p.push(instance_id);
    p.push("manifest.json");
    p
}

#[tauri::command]
fn read_local_manifest(instance_id: String) -> Option<Manifest> {
    let path = manifest_path(&instance_id);
    if !path.exists() { return None; }
    let data = fs::read(path).ok()?;
    serde_json::from_slice(&data).ok()
}

#[tauri::command]
fn write_local_manifest(m: Manifest) -> Result<(), String> {
    let path = manifest_path(&m.id);
    if let Some(dir) = path.parent() { if !dir.exists() { fs::create_dir_all(dir).map_err(|e| e.to_string())?; } }
    let data = serde_json::to_vec_pretty(&m).map_err(|e| e.to_string())?;
    fs::write(path, data).map_err(|e| e.to_string())
}

#[tauri::command]
async fn check_instance_status(_instance_id: String) -> Result<String, String> {
    // Esta función podría verificar si una instancia está ejecutándose
    // Por ahora retorna un estado básico
    Ok("running".to_string())
}

// Comandos de configuración
#[tauri::command]
async fn get_launcher_config() -> Result<LauncherConfig, String> {
    LauncherConfig::load()
}

#[tauri::command]
async fn save_launcher_config(config: LauncherConfig) -> Result<(), String> {
    config.save()
}

#[tauri::command]
async fn get_capture_metadata_status(directories: Vec<String>) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || serde_json::json!({
        "native_video_available": true,
        "directories": capture_sources::discover(&directories),
    })).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn detect_java_installations_command() -> Result<Vec<String>, String> {
    Ok(detect_java_installations())
}

/// Qué Java usaría el lanzamiento para esta versión de Minecraft, sin instalar nada. La tarjeta de
/// Java de la instancia lo muestra para que coincida con lo que pasará al darle Play (antes enseñaba
/// el de Ajustes aunque el lanzamiento eligiera otro). Usa la misma decisión que `launch_instance`.
#[tauri::command]
async fn preview_java_for_version(version: String) -> Result<java_runtime::JavaPreview, String> {
    // lanza `java -version` en cada candidato: fuera del hilo async
    tauri::async_runtime::spawn_blocking(move || {
        let required = java_runtime::required_java_major(&version);
        let configured = LauncherConfig::load().ok().and_then(|c| c.java.executable_path);
        let paths = config::detect_java_installations();
        let only_64: Vec<String> = paths.iter().filter(|p| is_64bit_java(p)).cloned().collect();
        let system = if only_64.is_empty() { paths } else { only_64 };
        let base = assets::get_base_dir();
        Ok::<_, String>(java_runtime::describe_java_choice(
            required,
            configured.as_deref(),
            &system,
            |p| std::path::Path::new(p).is_file(),
            java_runtime::probe_java_major,
            |major| {
                java_runtime::installed_java_exe(&java_runtime::runtime_dir_for(&base, major), major)
                    .map(|p| p.to_string_lossy().to_string())
            },
            is_64bit_java,
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn calculate_optimal_memory() -> Result<(String, String), String> {
    let mut config = LauncherConfig::default();
    config.calculate_optimal_memory();
    Ok((config.memory.min_memory, config.memory.max_memory))
}

#[tauri::command]
async fn get_available_ram() -> Result<u64, String> {
    Ok(config::get_available_ram())
}

#[tauri::command]
async fn force_download_assets(instance_id: String, window: tauri::Window) -> Result<String, String> {
    assert_safe_component(&instance_id)?; // M-1
    println!("Forzando descarga de assets para instancia: {}", instance_id);
    
    let instance_path = Path::new("server/instances").join(&instance_id);
    if !instance_path.exists() {
        return Err(format!("Instancia '{}' no encontrada", instance_id));
    }
    
    // Leer el version.json de la instancia
    let version_json_path = instance_path.join("1.21.1.json");
    if !version_json_path.exists() {
        return Err("Archivo version.json no encontrado en la instancia".to_string());
    }
    
    let version_content = fs::read_to_string(&version_json_path)
        .map_err(|e| format!("Error leyendo version.json: {}", e))?;
    
    let vjson_value: serde_json::Value = serde_json::from_str(&version_content)
        .map_err(|e| format!("Error parseando version.json: {}", e))?;
    
    // Forzar descarga de assets
    println!("Preparando assets...");
    let _ = window.emit("download-progress", "Downloading and synchronizing assets (Synchronous Forced Mode)...");
    if let Err(e) = assets::download_assets_robust(&vjson_value, &instance_path, Some(&window)).await {
         println!("Error descargando assets: {}", e);
         return Err(format!("Error descargando assets: {}", e));
    }
    println!("Assets descargados exitosamente");
    Ok("Assets descargados exitosamente".to_string())
}

// Función helper para limpiar carpetas de configuración y mods
fn clean_instance_folders(instance_path: &std::path::Path) -> Result<(), String> {
    println!("🧹 Limpiando carpetas de configuración y mods...");
    
    // Limpiar carpeta de configuración
    let config_dir = instance_path.join("config");
    if config_dir.exists() {
        println!("Eliminando carpeta de configuración: {}", config_dir.display());
        std::fs::remove_dir_all(&config_dir).map_err(|e| format!("Error eliminando carpeta config: {}", e))?;
    }
    
    // Limpiar carpeta de mods
    let mods_dir = instance_path.join("ethernalmodtest");
    if mods_dir.exists() {
        println!("Eliminando carpeta de mods: {}", mods_dir.display());
        std::fs::remove_dir_all(&mods_dir).map_err(|e| format!("Error eliminando carpeta ethernalmodtest: {}", e))?;
    }
    
    // Limpiar carpetas adicionales que pueden contener configuraciones
    let saves_dir = instance_path.join("saves");
    if saves_dir.exists() {
        println!("Eliminando carpeta de saves: {}", saves_dir.display());
        std::fs::remove_dir_all(&saves_dir).map_err(|e| format!("Error eliminando carpeta saves: {}", e))?;
    }
    
    let logs_dir = instance_path.join("logs");
    if logs_dir.exists() {
        println!("Eliminando carpeta de logs: {}", logs_dir.display());
        std::fs::remove_dir_all(&logs_dir).map_err(|e| format!("Error eliminando carpeta logs: {}", e))?;
    }
    
    // Limpiar carpetas de texture packs y shader packs
    let resourcepacks_dir = instance_path.join("resourcepacks");
    if resourcepacks_dir.exists() {
        println!("Eliminando carpeta de resourcepacks: {}", resourcepacks_dir.display());
        std::fs::remove_dir_all(&resourcepacks_dir).map_err(|e| format!("Error eliminando carpeta resourcepacks: {}", e))?;
    }
    
    let shaderpacks_dir = instance_path.join("shaderpacks");
    if shaderpacks_dir.exists() {
        println!("Eliminando carpeta de shaderpacks: {}", shaderpacks_dir.display());
        std::fs::remove_dir_all(&shaderpacks_dir).map_err(|e| format!("Error eliminando carpeta shaderpacks: {}", e))?;
    }
    
    println!("Carpetas limpiadas exitosamente");
    Ok(())
}

// Función helper para limpiar solo la carpeta de configuración
fn clean_config_folder(instance_path: &std::path::Path) -> Result<(), String> {
    println!("🧹 Limpiando solo carpeta de configuración...");
    
    // Limpiar solo carpeta de configuración
    let config_dir = instance_path.join("config");
    if config_dir.exists() {
        println!("Eliminando carpeta de configuración: {}", config_dir.display());
        std::fs::remove_dir_all(&config_dir).map_err(|e| format!("Error eliminando carpeta config: {}", e))?;
    }
    
    println!("Carpeta de configuración limpiada exitosamente");
    Ok(())
}

// Función para forzar descarga de configuración específicamente
async fn force_download_config(instance_id: String, username: String) -> Result<String, String> {
    println!("FORZANDO descarga de configuración para instancia: {}", instance_id);
    
    // Preparar directorio de instancia
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    
    // Limpiar solo la carpeta de configuración
    clean_config_folder(&instance_path)?;
    
    // Descargar mods y configuración (esto incluye la configuración)
    match download_instance_mods_inner(instance_id.clone(), username, None).await {
        Ok(result) => {
            println!("Configuración forzada descargada exitosamente: {}", result);
            
            // Verificar que la configuración se descargó
            let config_dir = instance_path.join("config");
            if config_dir.exists() {
                let config_files: Vec<_> = std::fs::read_dir(&config_dir)
                    .map_err(|e| e.to_string())?
                    .filter_map(|entry| entry.ok())
                    .collect();
                println!("Configuración verificada: {} archivos", config_files.len());
                Ok(format!("Configuración descargada: {} archivos", config_files.len()))
            } else {
                Err("Configuración no se descargó correctamente".to_string())
            }
        }
        Err(e) => {
            println!("Error forzando descarga de configuración: {}", e);
            Err(e)
        }
    }
}

#[tauri::command]
async fn force_update_instance_files(instance_id: String, username: String) -> Result<String, String> {
    println!("=== FORZANDO ACTUALIZACIÓN DE ARCHIVOS ===");
    println!("ID: {}", instance_id);
    println!("Usuario: {}", username);

    // Preparar directorio de instancia
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };

    // Limpiar carpetas y descargar
    clean_instance_folders(&instance_path)?;

    // Descargar mods y configuración
    match download_instance_mods_inner(instance_id.clone(), username, None).await {
        Ok(result) => {
            println!("Archivos actualizados exitosamente: {}", result);
            Ok(result)
        }
        Err(e) => {
            println!("Error actualizando archivos: {}", e);
            Err(e)
        }
    }
}

#[tauri::command]
async fn test_config_update(instance_id: String) -> Result<String, String> {
    println!("=== PROBANDO ACTUALIZACIÓN DE CONFIGURACIÓN ===");
    println!("ID: {}", instance_id);

    // 1. Verificar manifiesto del servidor
    println!("1. Verificando manifiesto del servidor...");
    match fetch_manifest(instance_id.clone()).await {
        Ok(server_m) => {
            println!("Manifiesto del servidor obtenido:");
            println!("Hash: {}", server_m.hash);
            println!("Versión: {}", server_m.version);
            println!("Actualizado: {}", server_m.updated_at);
        }
        Err(e) => {
            println!("Error obteniendo manifiesto del servidor: {}", e);
            return Err(e);
        }
    }

    // 2. Verificar manifiesto local
    println!("2. Verificando manifiesto local...");
    let local_m = read_local_manifest(instance_id.clone());
    match &local_m {
        Some(m) => {
            println!("Manifiesto local encontrado:");
            println!("Hash: {}", m.hash);
            println!("Versión: {}", m.version);
            println!("Actualizado: {}", m.updated_at);
        }
        None => {
            println!("No hay manifiesto local");
        }
    }

    // 3. Verificar archivos de configuración locales
    println!("3. Verificando archivos de configuración locales...");
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    let config_dir = instance_path.join("config");
    
    if config_dir.exists() {
        println!("Directorio de configuración existe: {}", config_dir.display());
        let config_files: Vec<_> = std::fs::read_dir(&config_dir)
            .map_err(|e| e.to_string())?
            .filter_map(|entry| entry.ok())
            .collect();
        
        println!("Archivos encontrados: {}", config_files.len());
        for file in &config_files {
            if let Some(filename) = file.file_name().to_str() {
                println!("- {}", filename);
            }
        }
    } else {
        println!("Directorio de configuración no existe: {}", config_dir.display());
    }

    Ok("Prueba completada - revisa los logs para más detalles".to_string())
}

#[tauri::command]
async fn test_config_download(instance_id: String) -> Result<String, String> {
    println!("=== PROBANDO DESCARGA DE CONFIGURACIÓN ===");
    println!("ID: {}", instance_id);

    // 1. Limpiar solo la configuración
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    
    println!("1. Limpiando configuración...");
    clean_config_folder(&instance_path)?;
    
    // 2. Descargar archivos
    println!("2. Descargando archivos...");
    match download_instance_mods_inner(instance_id.clone(), "system".to_string(), None).await {
        Ok(result) => {
            println!("Descarga exitosa: {}", result);
            
            // 3. Verificar archivos descargados
            println!("3. Verificando archivos descargados...");
            let config_dir = instance_path.join("config");
            if config_dir.exists() {
                let config_files: Vec<_> = std::fs::read_dir(&config_dir)
                    .map_err(|e| e.to_string())?
                    .filter_map(|entry| entry.ok())
                    .collect();
                
                println!("Archivos de configuración encontrados: {}", config_files.len());
                for file in &config_files {
                    if let Some(filename) = file.file_name().to_str() {
                        let file_path = file.path();
                        if let Ok(metadata) = std::fs::metadata(&file_path) {
                            println!("- {} ({} bytes)", filename, metadata.len());
                        } else {
                            println!("- {}", filename);
                        }
                    }
                }
            } else {
                println!("Directorio de configuración no existe");
            }
            
            Ok("Prueba de descarga completada".to_string())
        }
        Err(e) => {
            println!("Error en descarga: {}", e);
            Err(e)
        }
    }
}

#[tauri::command]
async fn force_download_config_command(instance_id: String, username: String) -> Result<String, String> {
    println!("=== FORZANDO DESCARGA DE CONFIGURACIÓN ===");
    println!("ID: {}", instance_id);
    println!("Usuario: {}", username);
    
    force_download_config(instance_id, username).await
}

/// Función de diagnóstico para verificar todos los componentes necesarios
fn diagnose_launch_environment(instance_id: &str, version: &str, use_fabric: bool) -> Result<(), String> {
    println!("=== DIAGNÓSTICO DE LANZAMIENTO ===");
    println!("Instancia: {}", instance_id);
    println!("Versión: {}", version);
    println!("Fabric: {}", use_fabric);
    
    // 1. Verificar Java
    println!("1. Verificando Java...");
    let java_installations = detect_java_installations();
    if java_installations.is_empty() {
        println!("No se encontraron instalaciones de Java");
        return Err("No se encontraron instalaciones de Java".to_string());
    }
    
    let java_path = &java_installations[0]; // Usar la primera instalación encontrada
    println!("Java encontrado: {}", java_path);
    
    // Probar ejecución de Java
    match test_java_execution(java_path) {
        Ok(version_output) => {
            println!("Java funciona correctamente");
            println!("Versión: {}", version_output.lines().next().unwrap_or("Desconocida"));
        }
        Err(e) => {
            println!("Java no funciona: {}", e);
            return Err(format!("Java no funciona: {}", e));
        }
    }
    
    // 2. Verificar y crear directorio de instancia si no existe
    println!("2. Verificando directorio de instancia...");
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(instance_id);
        p
    };
    
    if instance_path.exists() {
        println!("Directorio de instancia existe: {}", instance_path.display());
    } else {
        println!("Directorio de instancia no existe, creándolo...");
        std::fs::create_dir_all(&instance_path).map_err(|e| {
            format!("Error creando directorio de instancia {}: {}", instance_path.display(), e)
        })?;
        println!("Directorio de instancia creado: {}", instance_path.display());
    }
    
    // 3. Verificar assets
    println!("3. Verificando assets...");
    let assets_dir = get_assets_dir();
    if assets_dir.exists() {
        println!("Directorio de assets existe: {}", assets_dir.display());
    } else {
        println!("Directorio de assets no existe: {}", assets_dir.display());
    }
    
    // 4. Verificar mods dentro del loader jar
    println!("4. Verificando mods en el loader jar...");
    match extract_existing_mods_from_loader_jar(instance_id) {
        Ok(mods) => {
            let total_bytes: u64 = mods.values().filter_map(|m| m.size).sum();
            println!("Mods en loader jar: {} archivos, {} bytes", mods.len(), total_bytes);
        }
        Err(e) => {
            println!("Error inspeccionando loader jar: {}", e);
        }
    }

    // 5. Verificar configuración de Java
    println!("5. Verificando configuración de Java...");
    let launcher_config = LauncherConfig::load().unwrap_or_default();
    println!("Memoria: {} - {}", launcher_config.memory.min_memory, launcher_config.memory.max_memory);
    println!("Argumentos JVM: {} argumentos", launcher_config.advanced.jvm_args.len());
    
    println!("Diagnóstico completado - todos los componentes verificados");
    Ok(())
}

/// Función para probar Java con un comando simple
fn test_java_execution(java_path: &str) -> Result<String, String> {
    println!("🧪 Probando ejecución de Java...");
    
    let mut test_cmd = std::process::Command::new(java_path);
    test_cmd.arg("-version");
    
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        test_cmd.creation_flags(0x08000000);
    }
    
    match test_cmd.output() {
        Ok(output) => {
            if output.status.success() {
                let version_output = String::from_utf8_lossy(&output.stderr);
                println!("Java funciona correctamente");
                println!("Salida: {}", version_output);
                Ok(version_output.to_string())
            } else {
                let error_output = String::from_utf8_lossy(&output.stderr);
                println!("Java falló con código: {:?}", output.status.code());
                println!("Error: {}", error_output);
                Err(format!("Java falló: {}", error_output))
            }
        }
        Err(e) => {
            println!("Error ejecutando Java: {}", e);
            Err(format!("Error ejecutando Java: {}", e))
        }
    }
}

#[tauri::command]
async fn diagnose_launch_command(instance_id: String, version: String, use_fabric: bool) -> Result<String, String> {
    println!("Ejecutando diagnóstico de lanzamiento...");
    match diagnose_launch_environment(&instance_id, &version, use_fabric) {
        Ok(_) => Ok("Diagnóstico completado exitosamente".to_string()),
        Err(e) => Err(e)
    }
}

pub(crate) fn write_launch_log(instance_id: &str, message: &str) {
    println!("{}", message);
    let mut log_path = get_instances_dir();
    log_path.push(instance_id);
    log_path.push("launch_terminal.log");
    
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
    {
        let _ = writeln!(file, "{}", message);
    }
}

macro_rules! log_launch {
    ($instance_id:expr, $($arg:tt)*) => {
        write_launch_log($instance_id, &format!($($arg)*));
    };
}

#[tauri::command]
async fn abort_launch() -> Result<(), String> {
    println!("Petición de abortar lanzamiento recibida");
    ABORT_FLAG.store(true, Ordering::SeqCst);

    // Antes esto hacía `taskkill /IM java.exe /T` (Win) y `pkill -f java` (Unix),
    // sin esconder la consola y matando TODOS los procesos java del sistema —
    // mataba IntelliJ, Antigravity IDE, otros Minecrafts del usuario, etc.,
    // y mostraba flashes de ventanas CMD al cancelar.
    //
    // Ahora: solo matamos las instancias que ESTE launcher arrancó (leemos
    // los .pid que dejamos en la carpeta de estado de cada instancia, ver
    // instance_state) y suprimimos la consola con CREATE_NO_WINDOW en Windows.

    let pids: Vec<u32> = {
        let mut out = Vec::new();
        // Sin raíz de estado resoluble el .pid está en la propia carpeta de la instancia.
        let scan_root = instance_state::root().unwrap_or_else(get_instances_dir);
        if let Ok(entries) = fs::read_dir(scan_root) {
            for entry in entries.flatten() {
                let pid_file = entry.path().join(".pid");
                if !pid_file.exists() { continue; }
                if let Ok(s) = fs::read_to_string(&pid_file) {
                    if let Ok(pid) = s.trim().parse::<u32>() {
                        out.push(pid);
                    }
                }
            }
        }
        out
    };

    if pids.is_empty() {
        // No hay nada que matar — el cancel llegó antes de que se spawneara
        // Minecraft. ABORT_FLAG es suficiente para detener las descargas.
        return Ok(());
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        for pid in &pids {
            let _ = std::process::Command::new("taskkill")
                .args(["/F", "/T", "/PID", &pid.to_string()])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
        }
    }

    #[cfg(unix)]
    {
        for pid in &pids {
            // SIGTERM al PID exacto (no pkill -f java que mata todo java).
            let _ = std::process::Command::new("kill")
                .arg("-9")
                .arg(pid.to_string())
                .spawn();
        }
    }

    Ok(())
}

#[tauri::command]
async fn launch_instance(
    instance_id: String, 
    version: String, 
    use_fabric: bool, 
    _memory_mb: Option<u32>, 
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, AuthState>, 
    window: tauri::Window
) -> Result<String, String> {
    assert_safe_component(&instance_id)?; // LNCH CRÍTICO: comando de mayor superficie
    assert_safe_component(&version)?;
    // Extraer si es administrador
    let is_user_admin = {
        if let Ok(profile_guard) = state.profile.lock() {
            if let Some(profile) = profile_guard.as_ref() {
                profile.role.as_deref() == Some("admin")
            } else {
                false
            }
        } else {
            false
        }
    };

    // Resetear antes del primer await: una cancelación durante el refresh
    // debe conservarse cuando termine la preparación.
    ABORT_FLAG.store(false, Ordering::SeqCst);

    // Auto-refresh del bearer MSA si está expirado o por expirar. El bearer
    // dura ~1h; antes solo se refrescaba al arrancar el launcher, lo que
    // causaba que después de tener la app abierta >1h las llamadas API
    // (p.ej. /api/mods/token) devolvieran 401 → "Error obteniendo token:
    // 401 Unauthorized". Ahora se refresca on-demand antes de cada launch.
    if let Err(e) = auth::refresh_session_if_needed(&state).await {
        println!("[auth] No se pudo refrescar la sesión antes del launch: {} — continuando (puede fallar el download de mods)", e);
        // No bloqueamos el launch — el usuario verá el 401 si el refresh falló
        // y podrá re-loguear. Mejor degradar que abortar completamente.
    }

    check_abort!();

    // El Java se elige más abajo, cuando ya se conoce la versión FINAL de
    // Minecraft (la del servidor puede diferir de la que mandó el frontend) y
    // por tanto qué Java exige: 26.x necesita Java 25, el resto Java 21.
    let mut log_path = get_instances_dir();
    log_path.push(&instance_id);
    log_path.push("launch_terminal.log");
    let _ = std::fs::remove_file(&log_path);
    
    write_launch_log(&instance_id, "=== LANZANDO INSTANCIA ===");
    write_launch_log(&instance_id, &format!("ID: {}", instance_id));
    write_launch_log(&instance_id, &format!("Versión recibida del frontend: {}", version));
    write_launch_log(&instance_id, &format!("Fabric: {}", use_fabric));
    write_launch_log(&instance_id, &format!("Admin mode detectado: {}", is_user_admin));
    
    let server_url = get_server_url(); // M4: release siempre oficial
    
    let username = auth::load_session()
        .ok()
        .flatten()
        .map(|s| s.profile.gamertag)
        .unwrap_or_else(|| "TauriClient".to_string());
    
    log_launch!(&instance_id, " Obteniendo versión actualizada desde el servidor...");
    let instance_info_url = format!("{}/api/instances/{}", server_url, instance_id);
    log_launch!(&instance_id, " URL: {}", instance_info_url);
    log_launch!(&instance_id, " Usuario: {}", username);
    let mut actual_version = version.clone();
    
    check_abort!();

    let client = create_http_client().map_err(|e| {
        println!("Error creando cliente HTTP: {}", e);
        format!("Error de conexión: {}", e)
    })?;
    
    match client
        .get(&instance_info_url)
        .header("x-staff", &username)
        .send()
        .await
    {
        Ok(response) => {
            if response.status().is_success() {
                if let Ok(instance_data) = response.json::<serde_json::Value>().await {
                    if let Some(server_version) = instance_data.get("version")
                        .or_else(|| instance_data.get("minecraft_version"))
                        .and_then(|v| v.as_str())
                    {
                        if server_version != version {
                            log_launch!(&instance_id, " Versión desactualizada detectada:");
                            log_launch!(&instance_id, "   Versión del frontend: {}", version);
                            log_launch!(&instance_id, "   Versión del servidor: {}", server_version);
                            log_launch!(&instance_id, " Usando versión del servidor: {}", server_version);
                            actual_version = server_version.to_string();
                        } else {
                            log_launch!(&instance_id, " Versión coincide con el servidor: {}", server_version);
                        }
                    } else {
                        log_launch!(&instance_id, " No se pudo obtener versión del servidor, usando versión del frontend: {}", version);
                    }
                }
            } else {
                let status = response.status();
                let error_text = response.text().await.unwrap_or_else(|_| "Sin detalles".to_string());
                log_launch!(&instance_id, " Error obteniendo información de instancia (status: {}), usando versión del frontend: {}", status, version);
                log_launch!(&instance_id, "   Detalles del error: {}", error_text);
            }
        },
        Err(e) => {
            log_launch!(&instance_id, " Error de conexión al servidor: {}", e);
            log_launch!(&instance_id, "   URL intentada: {}", instance_info_url);
            log_launch!(&instance_id, "   Tipo de error: {:?}", e);
            if e.is_timeout() {
                log_launch!(&instance_id, "    Timeout - La conexión tardó demasiado (posible problema de red o servidor lento)");
            } else if e.is_connect() {
                log_launch!(&instance_id, "    Error de conexión - No se pudo conectar al servidor (posible bloqueo de red o servidor inaccesible)");
            }
            log_launch!(&instance_id, " No se pudo conectar al servidor, usando versión del frontend: {}", version);
        }
    }
    
    if ABORT_FLAG.load(Ordering::SeqCst) { return Err("Lanzamiento abortado por el usuario".to_string()); }
    
    log_launch!(&instance_id, " Versión final a usar: {}", actual_version);
    
    check_abort!();

    // Java que exige esta versión de Minecraft: 26.x => Java 25 (class file 69),
    // el resto => Java 21 (como siempre). Se calcula con la versión FINAL, no con
    // la del frontend.
    let required_java = java_runtime::required_java_major(&actual_version);
    log_launch!(&instance_id, "Java requerido: {} (Minecraft {})", required_java, actual_version);

    // Auto-instalar el Java requerido ANTES del diagnose. Sin esto, en Linux/macOS el
    // primer launch falla con "No se encontraron instalaciones de Java"
    // porque detect_java_installations() no encuentra el JDK bundleado en
    // resources/ hasta que ensure_java() lo copia a <base_dir>/runtime/java{major}.
    // Para 21 la ruta sigue siendo <base_dir>/runtime/java21 (la de siempre).
    if let Err(e) = java_runtime::ensure_java(&app_handle, required_java).await {
        log_launch!(&instance_id, " ensure_java({}) falló: {}", required_java, e);
        // No abortamos: detect_java_installations puede encontrar Java del
        // sistema (PATH, /usr/lib/jvm, C:\Program Files\Java, etc.) aunque
        // el bundle no se haya podido instalar. El diagnose siguiente decide.
    }

    // Elegir el ejecutable. Con required_java = 21 es la lógica de siempre; con 25
    // solo vale un Java 25 real (nunca cae a 21/17, que fallarían con
    // UnsupportedClassVersionError) y si no hay, devuelve un error claro.
    //
    // Antes de eso, el Java que el usuario eligió en Ajustes ("Java Path") manda si puede
    // arrancar esta versión (major >= al exigido). Hasta ahora el arranque lo ignoraba por
    // completo y siempre se quedaba con el Java 21 del sistema, aunque se hubiera guardado
    // otro. Si no sirve (inexistente, de 32 bits o más viejo que el exigido) se explica en el
    // log de lanzamiento y se elige uno automáticamente, como antes.
    let configured_java = LauncherConfig::load().ok().and_then(|c| c.java.executable_path);
    let user_java_path = match java_runtime::evaluate_user_java(
        configured_java.as_deref(),
        required_java,
        |p| std::path::Path::new(p).is_file(),
        java_runtime::probe_java_major,
    ) {
        java_runtime::UserJavaChoice::Use(p) if is_64bit_java(&p) => {
            log_launch!(&instance_id, "Java elegido en Ajustes: {}", p);
            Some(p)
        }
        java_runtime::UserJavaChoice::Use(p) => {
            log_launch!(&instance_id, "El Java elegido en Ajustes no se usa: es de 32 bits ({}). Se elige uno automáticamente.", p);
            None
        }
        java_runtime::UserJavaChoice::Rejected(why) => {
            log_launch!(&instance_id, "El Java elegido en Ajustes no se usa: {}. Se elige uno automáticamente.", why);
            None
        }
        java_runtime::UserJavaChoice::NotSet => None,
    };
    let java_path = match user_java_path {
        Some(p) => p,
        None => find_java_executable(&app_handle, required_java, &actual_version).await?,
    };
    let chosen_java_major = java_runtime::probe_java_major(&java_path);
    log_launch!(
        &instance_id,
        "Java elegido: {} (versión real: {})",
        java_path,
        chosen_java_major.map(|m| m.to_string()).unwrap_or_else(|| "desconocida".to_string())
    );
    if let Some(real) = chosen_java_major {
        // Solo avisa si es MÁS VIEJO que el exigido (fallaría). Uno más nuevo (p. ej. el Java 25
        // que el usuario eligió para un Minecraft que pide 21) es válido y no es una advertencia.
        if real < required_java {
            log_launch!(
                &instance_id,
                " ADVERTENCIA: Minecraft {} pide Java {} pero se usará Java {}",
                actual_version, required_java, real
            );
        }
    }

    // -XX:+UseCompressedClassPointers está obsoleta en Java 25 (es el valor por defecto): la JVM
    // imprime un aviso en cada arranque y una versión futura la eliminará (entonces sería
    // "Unrecognized VM option" y el juego no arrancaría). Se quita para Java >= 25.
    let drop_obsolete_flags = chosen_java_major.map_or(false, |m| m >= java_runtime::JAVA_MAJOR_MODERN);

    // Ejecutar diagnóstico antes del lanzamiento
    if let Err(e) = diagnose_launch_environment(&instance_id, &actual_version, use_fabric) {
        log_launch!(&instance_id, " Diagnóstico falló: {}", e);
        return Err(format!("Error en diagnóstico: {}", e));
    }
    
    // Preparar directorio de instancia
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    log_launch!(&instance_id, "Ruta de instancia: {}", instance_path.display());
    if !instance_path.exists() { std::fs::create_dir_all(&instance_path).map_err(|e| e.to_string())?; }

    // Estado del launcher de ESTA instancia (pid, perfil de Fabric, marcadores, logs de Bigotes y
    // del agente): fuera de la carpeta del juego, junto al modpack cifrado de Bigotes. En la
    // instancia solo quedan lo de Minecraft, instance_config.json, launch_terminal.log y
    // minecraft.log. De paso se limpia lo que versiones anteriores dejaron allí.
    let state_dir = instance_state::ensure_dir(&instance_id);
    instance_state::purge_legacy(&instance_path, &state_dir);

    // instances/libraries/<id> ya NO se crea desde el launcher (v0.9.32). Es el
    // mods-folder externo del fork, pero no se usa: los mods se sirven a RAM por
    // Bigotes Anticheat o van horneados en resources/ del loader jar. El fork
    // (DirectoryModCandidateFinder) fue parchado para SALTEAR ese path si no
    // existe en vez de crearlo/crashear, asi que la carpeta simplemente no
    // aparece. REQUIERE el fork nuevo: cleanup_cached_loaders_one_shot() fuerza
    // su re-descarga (marker bumpeado), y el server debe servir el fork
    // rebuildeado. Con un fork viejo cacheado + sin esta carpeta = crash, por eso
    // el bump del marker es obligatorio en esta version.

    // Crear los directorios necesarios de la instancia (config, resourcepacks,
    // shaderpacks).
    let config_dir = instance_path.join("config");
    let resourcepacks_dir = instance_path.join("resourcepacks");
    let shaderpacks_dir = instance_path.join("shaderpacks");

    // libraries del runtime (NO de la instancia): %LOCALAPPDATA%\.runtime\<sha8>\libraries\
    // Ahí vive el fabric-loader jar. Esto es legítimo y distinto del viejo
    // workaround instances/libraries/ que ya se eliminó.
    let fabric_mods_dir = get_libraries_dir(&instance_id);
    
    log_launch!(&instance_id, " Creando directorios necesarios para la instancia...");
    fs::create_dir_all(&config_dir).map_err(|e| format!("Error creando carpeta config: {}", e))?;
    fs::create_dir_all(&resourcepacks_dir).map_err(|e| format!("Error creando carpeta resourcepacks: {}", e))?;
    fs::create_dir_all(&shaderpacks_dir).map_err(|e| format!("Error creando carpeta shaderpacks: {}", e))?;
    fs::create_dir_all(&fabric_mods_dir).map_err(|e| format!("Error creando carpeta libraries/{}: {}", instance_id, e))?;
    log_launch!(&instance_id, " Directorios creados: config/, resourcepacks/, shaderpacks/, libraries/{}/ (vacía)", instance_id);
    
    // Detectar si es la primera vez que se abre la instancia (verificando si los assets existen)
    let assets_dir = get_assets_dir();
    let objects_dir = assets_dir.join("objects");
    let is_first_time = !objects_dir.exists() || 
                       objects_dir.read_dir().map_err(|e| e.to_string())?.count() < 100;
    
    // Los mods ahora están dentro del loader jar en {instance_id}/libraries/net/fabricmc/fabric-loader/.../
    // No necesitamos verificar ni crear la carpeta libraries/{instance_id} externa
    log_launch!(&instance_id, " Estado de mods:");
    log_launch!(&instance_id, "   Primera vez: {}", is_first_time);
    log_launch!(&instance_id, "   Los mods se guardan dentro del loader jar");
    
    // Siempre descargar mods al lanzar (para asegurar que estén actualizados)
    let debug_needs_download = true;
    
    log_launch!(&instance_id, "   Necesita descarga: {}", debug_needs_download);
    
    if debug_needs_download {
        log_launch!(&instance_id, " Necesario descargar mods (primera vez: {})", is_first_time);
    } else {
        log_launch!(&instance_id, " Mods ya disponibles en disco");
    }
    
    if is_first_time {
        log_launch!(&instance_id, " Primera vez abriendo la instancia - DESCARGANDO assets...");
    } else {
        log_launch!(&instance_id, "⚡ Assets ya existen - CARGANDO instancia...");
    }

    // Obtener datos de autenticación del usuario para descarga de mods
    let username_for_mods = {
        let profile_guard = state.profile.lock().map_err(|e| e.to_string())?;
        match &*profile_guard {
            Some(profile) => {
                println!("Usando usuario autenticado para descarga de mods: {}", profile.gamertag);
                profile.gamertag.clone()
            }
            None => {
                println!("No hay usuario autenticado, usando 'system' para descarga de mods");
                "system".to_string()
            }
        }
    };

    check_abort!();

    // let mut needs_download = is_first_time;
    
    let server_loader_version = get_server_loader_version(&instance_id).await.ok().flatten();
    let current_loader_version = get_current_loader_version_from_jar(&instance_id);
    
    let loader_changed = match (&server_loader_version, &current_loader_version) {
        (Some(server), Some(current)) => server != current,
        (Some(_), None) => true,
        (None, _) => false,
    };
    
    if loader_changed {
        log_launch!(&instance_id, " Cambio de loader detectado: {} -> {:?}", 
            current_loader_version.as_deref().unwrap_or("desconocido"),
            server_loader_version.as_deref().unwrap_or("desconocido"));
        // needs_download = true;
        
        // Eliminar loader antiguo si existe
        // FIX: No eliminarlo todavía, necesitamos extraer los mods de él si es posible
        if let Some(old_version) = &current_loader_version {
            log_launch!(&instance_id, " Cambio de loader detectado ({} -> {:?}). Se mantendrá el antiguo temporalmente para migración de mods.", old_version, server_loader_version);
            /*
            log_launch!(&instance_id, " Eliminando loader antiguo {}...", old_version);
            
            let mut old_loader_dir = instance_path.clone();
            old_loader_dir.push("libraries");
            old_loader_dir.push("net");
            old_loader_dir.push("fabricmc");
            old_loader_dir.push("fabric-loader");
            old_loader_dir.push(old_version);
            
            if old_loader_dir.exists() {
                log_launch!(&instance_id, " Eliminando directorio del loader antiguo: {}", old_loader_dir.display());
                if let Err(e) = std::fs::remove_dir_all(&old_loader_dir) {
                    log_launch!(&instance_id, " Error eliminando loader antiguo: {}, continuando de todas formas...", e);
                } else {
                    log_launch!(&instance_id, " Loader antiguo {} eliminado exitosamente", old_version);
                }
            }
            */
        }
    }
    
    if let Ok(server_m) = fetch_manifest(instance_id.clone()).await {
        let local_m = read_local_manifest(instance_id.clone());
        
        log_launch!(&instance_id, " Verificando actualizaciones del manifiesto...");
        log_launch!(&instance_id, "   Servidor - Hash: {}, Versión: {}", server_m.hash, server_m.version);
        
        let needs_update = match &local_m { 
            Some(m) => {
                log_launch!(&instance_id, "   Local - Hash: {}, Versión: {}", m.hash, m.version);
                let hash_different = m.hash != server_m.hash;
                let version_different = m.version < server_m.version;
                log_launch!(&instance_id, "   Hash diferente: {}, Versión diferente: {}", hash_different, version_different);
                hash_different || version_different
            },
            None => {
                log_launch!(&instance_id, "   No hay manifiesto local - necesita actualización");
                true
            }
        };
        
        if needs_update {
            // needs_download = true;
            log_launch!(&instance_id, " Cambios detectados en el servidor: hash nuevo {} (v{})", 
                server_m.hash, server_m.version);
            
            if loader_changed {
                log_launch!(&instance_id, "🧹 Cambio de loader detectado, limpiando mods y configuración...");
                clean_instance_folders(&instance_path)?;
            } else {
                log_launch!(&instance_id, " Actualizando mods sin limpiar (solo cambios de mods, no de loader)...");
            }
            
            let config_dir = instance_path.join("config");
            let mods_dir = instance_path.join("ethernalmodtest");
            log_launch!(&instance_id, " Verificando estado:");
            log_launch!(&instance_id, "   Config existe: {}", config_dir.exists());
            log_launch!(&instance_id, "   Mods existe: {}", mods_dir.exists());
            
            write_local_manifest(server_m)?;
            log_launch!(&instance_id, " Manifiesto actualizado localmente, se actualizarán los archivos a continuación");
        } else {
            log_launch!(&instance_id, " Manifiesto local ya está actualizado (v{})", local_m.as_ref().unwrap().version);
        }
    } else {
        log_launch!(&instance_id, "[manifest]  No se pudo verificar actualizaciones del manifiesto (la instancia puede no tener mods encriptados)");
    }
    
    let mut main_class: Option<String> = None;
    let mut fabric_profile_value: Option<serde_json::Value> = None;
    if use_fabric {
        let local_profile_path = state_dir.join("fabric-profile.json");
        let mut needs_new_profile = false;
        
        if local_profile_path.exists() {
            if let Ok(content) = fs::read_to_string(&local_profile_path) {
                if let Ok(existing_profile) = serde_json::from_str::<serde_json::Value>(&content) {
                    if let Some(inherits_from) = existing_profile.get("inheritsFrom").and_then(|v| v.as_str()) {
                        if inherits_from != actual_version {
                            println!("Perfil local de Fabric es para versión {}, pero necesitamos {}", inherits_from, actual_version);
                            println!("Eliminando perfil local desactualizado...");
                            if let Err(e) = fs::remove_file(&local_profile_path) {
                                println!("Error eliminando perfil local: {}", e);
                            } else {
                                println!("Perfil local eliminado, se descargará uno nuevo para {}", actual_version);
                            }
                            needs_new_profile = true;
                        } else {
                            println!("Perfil local de Fabric corresponde a la versión actual: {}", actual_version);
                        }
                    }
                }
            }
        } else {
            needs_new_profile = true;
        }
        
        let mut profile: Option<serde_json::Value> = None;
        let server_url = get_server_url(); // M4: release siempre oficial
        let profile_url = format!("{}/api/instances/{}/fabric-profile", server_url, instance_id);
        
        println!("Obteniendo perfil de Fabric desde servidor: {}", profile_url);
        if needs_new_profile {
            println!("Forzando obtención de nuevo perfil para versión {}", actual_version);
        }
        
        if let Ok(response) = reqwest::Client::new()
            .get(&profile_url)
            .header("x-staff", "TauriClient")
            .send()
            .await
        {
            if response.status().is_success() {
                if let Ok(profile_json) = response.json::<serde_json::Value>().await {
                    let profile_version = profile_json.get("inheritsFrom")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    
                    if profile_version == actual_version {
                        println!("Perfil obtenido del servidor para versión {}", actual_version);
                        profile = Some(profile_json);
                        
                        let local_profile_path = state_dir.join("fabric-profile.json");
                        if let Ok(profile_str) = serde_json::to_string_pretty(&profile.as_ref().unwrap()) {
                            if let Err(e) = fs::write(&local_profile_path, profile_str) {
                                println!("Error guardando perfil local: {}", e);
                            } else {
                                println!("Perfil guardado localmente: {}", local_profile_path.display());
                            }
                        }
                    } else {
                        println!("Perfil del servidor es para versión {}, pero necesitamos {}", profile_version, actual_version);
                        println!("El servidor necesita actualizar la versión en la base de datos");
                        println!("Usando fallback para generar perfil con versión {}", actual_version);
                        profile = None;
                    }
                }
            } else {
                println!("Servidor respondió con error: {}", response.status());
            }
        } else {
            println!("No se pudo conectar al servidor para obtener el perfil");
        }
        
        let mut loader_version_from_db: Option<String> = None;
        if profile.is_none() {
            println!("Servidor no disponible, intentando obtener versión desde BD directamente...");
            let server_url = get_server_url(); // M4: release siempre oficial
            let db_url = format!("{}/api/instances/{}/loader-version", server_url, instance_id);
            
            if let Ok(response) = reqwest::Client::new()
                .get(&db_url)
                .header("x-staff", "TauriClient")
                .send()
                .await
            {
                if response.status().is_success() {
                    if let Ok(result) = response.json::<serde_json::Value>().await {
                        if let Some(version) = result.get("loaderVersion").and_then(|v| v.as_str()) {
                            loader_version_from_db = Some(version.to_string());
                            println!("Versión de loader obtenida desde BD: {}", version);
                        }
                    }
                } else {
                    let status = response.status();
                    println!("Error obteniendo versión desde BD (status: {}): {}", status, db_url);
                }
            } else {
                println!("No se pudo conectar al servidor para obtener versión desde BD");
            }
        }
        
        if profile.is_none() {
            println!("Intentando usar perfil local como respaldo...");
            let local_profile_path = state_dir.join("fabric-profile.json");
            if local_profile_path.exists() {
                let profile_content = match fs::read_to_string(&local_profile_path) {
                    Ok(content) => {
                        println!("Perfil leído correctamente desde local, tamaño: {} bytes", content.len());
                        content
                    }
                    Err(e) => {
                        println!("Error leyendo perfil de Fabric local: {}", e);
                        return Err(format!("Error leyendo perfil de Fabric: {}", e));
                    }
                };
                
                profile = match serde_json::from_str::<serde_json::Value>(&profile_content) {
                    Ok(p) => {
                        let local_profile_version = p.get("inheritsFrom")
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        
                        if local_profile_version == actual_version {
                            println!("Perfil local corresponde a la versión actual: {}", actual_version);
                            Some(p)
                        } else {
                            println!("Perfil local es para versión {}, pero necesitamos {}", local_profile_version, actual_version);
                            println!("Generando nuevo perfil con fallback para versión {}", actual_version);
                            None
                        }
                    }
                    Err(e) => {
                        println!("Error parseando perfil de Fabric local: {}", e);
                        None
                    }
                };
            }
            
            if profile.is_none() {
                println!("Intentando solicitar al servidor que genere perfil para versión {}", actual_version);
                
                let fabric_info_url = format!("{}/api/fabric/info/{}", server_url, actual_version);
                println!("Consultando información de Fabric desde servidor: {}", fabric_info_url);
                
                if let Ok(info_response) = reqwest::Client::new()
                    .get(&fabric_info_url)
                    .header("x-staff", &username)
                    .send()
                    .await
                {
                    if info_response.status().is_success() {
                        if let Ok(info_data) = info_response.json::<serde_json::Value>().await {
                            if let Some(_profile_data) = info_data.get("profile") {
                                println!("Información de perfil obtenida del servidor");
                            }
                        }
                    }
                }
                
                println!("Reintentando obtener perfil del servidor...");
                if let Ok(retry_response) = reqwest::Client::new()
                    .get(&profile_url)
                    .header("x-staff", &username)
                    .send()
                    .await
                {
                    if retry_response.status().is_success() {
                        if let Ok(retry_profile_json) = retry_response.json::<serde_json::Value>().await {
                            let retry_profile_version = retry_profile_json.get("inheritsFrom")
                                .and_then(|v| v.as_str())
                                .unwrap_or("");
                            
                            if retry_profile_version == actual_version {
                                println!("Perfil obtenido del servidor en reintento para versión {}", actual_version);
                                profile = Some(retry_profile_json);
                            }
                        }
                    }
                }
                
                if profile.is_none() {
                    println!("Usando fallback con API oficial de Fabric para versión {}", actual_version);
                    
                    let loader_url = format!("https://meta.fabricmc.net/v2/versions/loader/{}", actual_version);
                    println!("Obteniendo loader desde API oficial: {}", loader_url);
                    
                    if let Ok(loader_response) = reqwest::Client::new()
                        .get(&loader_url)
                        .header("User-Agent", "EthernalClient/1.0")
                        .header("Accept", "application/json")
                        .send()
                        .await
                    {
                        if loader_response.status().is_success() {
                            if let Ok(loaders_data) = loader_response.json::<serde_json::Value>().await {
                                if let Some(loaders_array) = loaders_data.as_array() {
                                    let mut loader_version_opt: Option<String> = None;
                                    for loader in loaders_array {
                                        if let Some(loader_obj) = loader.as_object() {
                                            if let Some(loader_info) = loader_obj.get("loader") {
                                                if let Some(version) = loader_info.get("version").and_then(|v| v.as_str()) {
                                                    if let Some(stable) = loader_info.get("stable").and_then(|s| s.as_bool()) {
                                                        if stable {
                                                            loader_version_opt = Some(version.to_string());
                                                            println!("Loader estable encontrado: {}", version);
                                                            break;
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    
                                    if loader_version_opt.is_none() {
                                        if let Some(first_loader) = loaders_array.first() {
                                            if let Some(loader_obj) = first_loader.as_object() {
                                                if let Some(loader_info) = loader_obj.get("loader") {
                                                    if let Some(version) = loader_info.get("version").and_then(|v| v.as_str()) {
                                                        loader_version_opt = Some(version.to_string());
                                                        println!("Usando primer loader disponible: {}", version);
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    
                                    if let Some(loader_version) = loader_version_opt {
                                        let profile_url = format!("https://meta.fabricmc.net/v2/versions/loader/{}/{}/profile/json", actual_version, loader_version);
                                        println!("Generando perfil desde API oficial: {}", profile_url);
                                        
                                        if let Ok(profile_response) = reqwest::Client::new()
                                            .get(&profile_url)
                                            .header("User-Agent", "EthernalClient/1.0")
                                            .header("Accept", "application/json")
                                            .send()
                                            .await
                                        {
                                            if profile_response.status().is_success() {
                                                if let Ok(profile_json) = profile_response.json::<serde_json::Value>().await {
                                                    println!("Perfil generado desde API oficial de Fabric");
                                                    
                                                    let local_profile_path = state_dir.join("fabric-profile.json");
                                                    if let Ok(profile_str) = serde_json::to_string_pretty(&profile_json) {
                                                        if let Err(e) = fs::write(&local_profile_path, profile_str) {
                                                            println!("Error guardando perfil local: {}", e);
                                                        } else {
                                                            println!("Perfil guardado localmente: {}", local_profile_path.display());
                                                        }
                                                    }
                                                    
                                                    profile = Some(profile_json);
                                                }
                                            } else {
                                                println!("Error obteniendo perfil desde API oficial: HTTP {}", profile_response.status());
                                            }
                                        }
                                    } else {
                                        println!("No se encontró ningún loader disponible para versión {}", actual_version);
                                    }
                                }
                            }
                        } else {
                            println!("Error obteniendo loaders desde API oficial: HTTP {}", loader_response.status());
                        }
                    }
                    
                    if profile.is_none() {
                        println!("Intentando con ensure_fabric_profile como último recurso...");
                        match fabric::ensure_fabric_profile(&actual_version, &state_dir).await {
                            Ok(fabric_profile) => {
                                println!("Perfil de Fabric generado con ensure_fabric_profile: {}", fabric_profile.id);
                                profile = serde_json::to_value(&fabric_profile).ok();
                            }
                            Err(e) => {
                                println!("Error generando perfil de Fabric: {}", e);
                                println!("El servidor necesita actualizar la versión en la base de datos a {}", actual_version);
                                return Err(format!("Error configurando Fabric: {}. Por favor, actualiza la versión de Minecraft en el servidor a {}", e, actual_version));
                            }
                        }
                    }
                }
            }
        }
        
        let mut profile = profile.unwrap();
        
        let mut loader_version_in_profile: Option<String> = None;
        
        if let Some(ref db_version) = loader_version_from_db {
            loader_version_in_profile = Some(db_version.clone());
            println!("Usando versión de loader desde BD: {}", db_version);
        } else if let Some(actual_version) = profile.get("actualLoaderVersion").and_then(|v| v.as_str()) {
            loader_version_in_profile = Some(actual_version.to_string());
            println!("Versión de loader desde actualLoaderVersion del servidor: {}", actual_version);
        } else {
            if let Some(libraries) = profile.get("libraries").and_then(|l| l.as_array()) {
                for lib in libraries.iter() {
                    if let Some(name) = lib.get("name").and_then(|n| n.as_str()) {
                        if name.contains("fabric-loader") {
                            let parts: Vec<&str> = name.split(':').collect();
                            if parts.len() >= 3 {
                                loader_version_in_profile = Some(parts[2].to_string());
                                println!("Versión de loader extraída de librerías del perfil: {}", parts[2]);
                                break;
                            }
                        }
                    }
                }
            }
        }
        
        let profile_loader_version_str = loader_version_in_profile.as_deref().unwrap_or("0.16.14");
        println!("Versión de loader final a usar: {}", profile_loader_version_str);
        
        // Versiones del fork del loader `ethernal+local` que el cliente sabe
        // servir (ver forks porteados: 0.16.14, 0.17.2, 0.18.4, 0.19.3, 0.19.5). El
        // whitelist ANTES solo tenía las dos viejas → cualquier loader nuevo
        // (0.18.4/0.19.3) se degradaba a 0.16.14, lo que corrompía el
        // fabric-profile.json (actualLoaderVersion/fabric-loader → 0.16.14) y el
        // cleanup de abajo intentaba BORRAR la carpeta del loader correcto.
        const SUPPORTED_LOADERS: [&str; 5] = ["0.16.14", "0.17.2", "0.18.4", "0.19.3", "0.19.5"];
        let mut needs_fix = false;
        let version_to_use_str = if !SUPPORTED_LOADERS.contains(&profile_loader_version_str) {
            println!("Versión de loader no válida en perfil: {}, usando fallback...", profile_loader_version_str);
            needs_fix = true;
            "0.16.14"
        } else {
            profile_loader_version_str
        };
        
        let version_to_use = version_to_use_str.to_string();
        
        {
            let mut fabric_loader_base_dir = get_libraries_dir(&instance_id);
            fabric_loader_base_dir.push("net");
            fabric_loader_base_dir.push("fabricmc");
            fabric_loader_base_dir.push("fabric-loader");
            
            if fabric_loader_base_dir.exists() {
                println!("🧹 Limpiando carpetas de fabric-loader antiguas, manteniendo solo: {}", version_to_use);
                if let Ok(entries) = std::fs::read_dir(&fabric_loader_base_dir) {
                    for entry in entries.flatten() {
                        let version_dir = entry.path();
                        if version_dir.is_dir() {
                            if let Some(version_name) = version_dir.file_name().and_then(|n| n.to_str()) {
                                if version_name != version_to_use {
                                    println!("Eliminando carpeta de fabric-loader antigua: {}", version_name);
                                    if let Err(e) = std::fs::remove_dir_all(&version_dir) {
                                        println!("Error eliminando carpeta {}: {}, continuando...", version_name, e);
                                    } else {
                                        println!("Carpeta de fabric-loader {} eliminada exitosamente", version_name);
                                    }
                                } else {
                                    println!("Manteniendo carpeta de fabric-loader: {}", version_name);
                                }
                            }
                        }
                    }
                }
            }
        }
        
        // Asegurar que solo haya UNA versión de sponge-mixin en el perfil
        // Mantener solo la versión más reciente para evitar ClassCastException
        if let Some(libraries) = profile.get_mut("libraries").and_then(|l| l.as_array_mut()) {
            let mut mixin_versions: Vec<(usize, String)> = Vec::new();
            
            // Encontrar todas las versiones de sponge-mixin
            for (idx, lib) in libraries.iter().enumerate() {
                if let Some(name) = lib.get("name").and_then(|n| n.as_str()) {
                    if name.contains("sponge-mixin") {
                        mixin_versions.push((idx, name.to_string()));
                    }
                }
            }
            
            // Si hay múltiples versiones, mantener solo la más reciente
            if mixin_versions.len() > 1 {
                println!("Múltiples versiones de sponge-mixin detectadas: {:?}", mixin_versions);
                
                // Ordenar por versión (asumiendo formato net.fabricmc:sponge-mixin:VERSION)
                mixin_versions.sort_by(|a, b| b.1.cmp(&a.1));
                
                let _keep_idx = mixin_versions[0].0;
                let keep_version = &mixin_versions[0].1;
                
                println!("Manteniendo versión más reciente: {}", keep_version);
                
                // Eliminar las demás versiones (en orden inverso para no invalidar índices)
                let mut indices_to_remove: Vec<usize> = mixin_versions.iter()
                    .skip(1)
                    .map(|(idx, _)| *idx)
                    .collect();
                indices_to_remove.sort_by(|a, b| b.cmp(a));
                
                for idx in indices_to_remove {
                    println!("🧹 Eliminando versión duplicada: {}", mixin_versions.iter().find(|(i, _)| *i == idx).unwrap().1);
                    libraries.remove(idx);
                }
            }
        }
        
        // Limpiar versiones antiguas de sponge-mixin del disco
        let mixin_base_path = get_libraries_dir(&instance_id).join("net").join("fabricmc").join("sponge-mixin");
        if mixin_base_path.exists() {
            if let Ok(entries) = std::fs::read_dir(&mixin_base_path) {
                let mut versions: Vec<String> = Vec::new();
                for entry in entries.flatten() {
                    if entry.path().is_dir() {
                        if let Some(version) = entry.file_name().to_str() {
                            versions.push(version.to_string());
                        }
                    }
                }
                
                if versions.len() > 1 {
                    versions.sort();
                    let keep_version = versions.last().unwrap().clone();
                    println!("🧹 Limpiando versiones antiguas de sponge-mixin, manteniendo: {}", keep_version);
                    
                    for version in &versions {
                        if version != &keep_version {
                            let old_path = mixin_base_path.join(version);
                            println!("Eliminando versión antigua: {}", version);
                            if let Err(e) = std::fs::remove_dir_all(&old_path) {
                                println!("Error eliminando {}: {}", version, e);
                            }
                        }
                    }
                }
            }
        }

        if needs_fix {
            println!("Corrigiendo perfil para usar loader: {}", version_to_use);
            if let Some(libraries) = profile.get_mut("libraries").and_then(|l| l.as_array_mut()) {
                for lib in libraries.iter_mut() {
                    if let Some(name_val) = lib.get_mut("name") {
                        if let Some(name) = name_val.as_str() {
                            if name.contains("fabric-loader") {
                                let new_name = format!("net.fabricmc:fabric-loader:{}", version_to_use);
                                *name_val = serde_json::Value::String(new_name.clone());
                                
                                if let Some(downloads) = lib.get_mut("downloads") {
                                    if let Some(artifact) = downloads.get_mut("artifact") {
                                        if let Some(path) = artifact.get_mut("path") {
                                            *path = serde_json::Value::String(format!("net/fabricmc/fabric-loader/{}/fabric-loader-{}.jar", version_to_use, version_to_use));
                                        }
                                        if let Some(url) = artifact.get_mut("url") {
                                            *url = serde_json::Value::String(format!("https://maven.fabricmc.net/net/fabricmc/fabric-loader/{}/fabric-loader-{}.jar", version_to_use, version_to_use));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            
            if let Some(profile_obj) = profile.as_object_mut() {
                profile_obj.insert("actualLoaderVersion".to_string(), serde_json::Value::String(version_to_use.clone()));
            }
            println!("Guardando actualLoaderVersion en perfil: {}", version_to_use);
            
            let local_profile_path = state_dir.join("fabric-profile.json");
            if let Ok(profile_str) = serde_json::to_string_pretty(&profile) {
                if let Err(e) = fs::write(&local_profile_path, profile_str) {
                    println!("Error guardando perfil corregido: {}", e);
                } else {
                    println!("Perfil corregido guardado localmente");
                }
            }
        } else {
            println!("Usando versión del perfil del servidor: {}", version_to_use);
            if let Some(profile_obj) = profile.as_object_mut() {
                profile_obj.insert("actualLoaderVersion".to_string(), serde_json::Value::String(version_to_use.clone()));
            }
            println!("Guardando actualLoaderVersion en perfil: {}", version_to_use);
            
            let local_profile_path = state_dir.join("fabric-profile.json");
            if let Ok(profile_str) = serde_json::to_string_pretty(&profile) {
                if let Err(e) = fs::write(&local_profile_path, profile_str) {
                    println!("Error guardando perfil: {}", e);
                } else {
                    println!("actualLoaderVersion guardado en perfil local");
                }
            }
        }
        
        if let Some(main_class_str) = profile.get("mainClass").and_then(|v| v.as_str()) {
            let profile_id = profile.get("id").and_then(|v| v.as_str()).unwrap_or("unknown").to_string();
            main_class = Some(main_class_str.to_string());
            fabric_profile_value = Some(profile.clone());
            println!("Fabric listo: {} (mainClass: {})", profile_id, main_class_str);
            
            let fabric_libs_dir = get_libraries_dir(&instance_id);
            if !fabric_libs_dir.exists() {
                println!("Creando carpeta de librerías de Fabric: {}", fabric_libs_dir.display());
                std::fs::create_dir_all(&fabric_libs_dir).map_err(|e| format!("Error creando directorio de librerías: {}", e))?;
            }
            
            let loader_version_from_profile = if let Some(version) = loader_version_in_profile {
                version.to_string()
            } else {
                version_to_use.clone()
            };
            
            println!("Versión de loader a usar: {} (del perfil del servidor)", loader_version_from_profile);
            
            let client_loader_dir = get_libraries_dir(&instance_id).join("net").join("fabricmc").join("fabric-loader").join(&loader_version_from_profile);
            let client_loader = client_loader_dir.join(format!("fabric-loader-{}+local.jar", loader_version_from_profile));
            let loader_exists_in_client = client_loader.exists() && 
                std::fs::metadata(&client_loader).map(|m| m.len() > 0).unwrap_or(false);
            
            if !loader_exists_in_client {
                println!("Loader {} no encontrado en cliente, intentando restaurar desde BD...", loader_version_from_profile);
                
                let server_url = get_server_url(); // M4: release siempre oficial
                
                let ensure_url = format!("{}/api/instances/{}/ensure-loader", server_url, instance_id);
                
                println!("Intentando restaurar loader desde BD (el servidor obtendrá la versión correcta)...");
                let mut loader_restored = false;
                if let Ok(response) = reqwest::Client::new()
                    .post(&ensure_url)
                    .json(&serde_json::json!({}))
                    .header("x-staff", "TauriClient")
                    .send()
                    .await
                {
                    if response.status().is_success() {
                        if let Ok(result) = response.json::<serde_json::Value>().await {
                            if let Some(download_url) = result.get("downloadUrl").and_then(|u| u.as_str()) {
                                println!("Descargando loader desde servidor: {}", download_url);
                                
                                let full_download_url = if download_url.starts_with("http") {
                                    download_url.to_string()
                                } else {
                                    format!("{}{}", server_url, download_url)
                                };
                                
                                if let Ok(download_response) = reqwest::Client::new()
                                    .get(&full_download_url)
                                    .send()
                                    .await
                                {
                                    if download_response.status().is_success() {
                                        if let Ok(loader_bytes) = download_response.bytes().await {
                                            let loader_dir = get_libraries_dir(&instance_id).join("net").join("fabricmc").join("fabric-loader").join(&loader_version_from_profile);
                                            
                                            if !loader_dir.exists() {
                                                std::fs::create_dir_all(&loader_dir).map_err(|e| format!("Error creando directorio: {}", e))?;
                                            }
                                            
                                            let default_file_name = format!("fabric-loader-{}.jar", loader_version_from_profile);
                                            let file_name = result.get("fileName")
                                                .and_then(|n| n.as_str())
                                                .unwrap_or(&default_file_name);
                                            
                                            let loader_path = loader_dir.join(file_name);
                                            
                                            std::fs::write(&loader_path, &loader_bytes)
                                                .map_err(|e| format!("Error guardando loader: {}", e))?;
                                            
                                            println!("Loader descargado y guardado: {} ({} bytes)", loader_path.display(), loader_bytes.len());
                                            loader_restored = true;
                                        } else {
                                            println!("Error descargando bytes del loader");
                                        }
                                    } else {
                                        println!("Error descargando loader: HTTP {}", download_response.status());
                                    }
                                } else {
                                    println!("Error conectando al servidor para descargar loader");
                                }
                            } else if let Some(_restored) = result.get("restored").and_then(|r| r.as_bool()) {
                                println!("Servidor dice que restauró el loader, pero no hay downloadUrl. El loader debe descargarse manualmente.");
                            } else {
                                println!("Respuesta del servidor recibida (sin downloadUrl ni restored)");
                            }
                        }
                    } else {
                        let status = response.status();
                        println!("No se pudo restaurar el loader desde BD (status: {}), continuando...", status);
                    }
                } else {
                    println!("No se pudo conectar al servidor para restaurar el loader, continuando...");
                }
                
                let loader_version = loader_version_from_profile;
                let loader_dir = get_libraries_dir(&instance_id).join("net").join("fabricmc").join("fabric-loader").join(&loader_version);
                
                if loader_restored {
                    let possible_names = vec![
                        format!("fabric-loader-{}+local.jar", loader_version),
                        format!("fabric-loader-{}.jar", loader_version),
                    ];
                    
                    let mut found_loader = false;
                    for name in possible_names {
                        let test_path = loader_dir.join(&name);
                        if test_path.exists() {
                            let metadata = std::fs::metadata(&test_path).ok();
                            if let Some(md) = metadata {
                                if md.len() > 0 {
                                    println!("Loader verificado: {} ({} bytes)", test_path.display(), md.len());
                                    found_loader = true;
                                    break;
                                }
                            }
                        }
                    }
                    
                    if !found_loader {
                        println!("Loader descargado pero no se pudo verificar");
                    }
                } else {
                    println!("Loader no se pudo restaurar, intentando descargar directamente...");
                    let download_url = format!("{}/api/fabric/loader/{}/download", server_url, loader_version);
                    println!("Descargando loader desde servidor: {}", download_url);
                    
                    if let Ok(download_response) = reqwest::Client::new()
                        .get(&download_url)
                        .send()
                        .await
                    {
                        if download_response.status().is_success() {
                            if let Ok(loader_bytes) = download_response.bytes().await {
                                if !loader_dir.exists() {
                                    std::fs::create_dir_all(&loader_dir).map_err(|e| format!("Error creando directorio: {}", e))?;
                                }
                                
                                let loader_path = loader_dir.join(format!("fabric-loader-{}+local.jar", loader_version));
                                
                                std::fs::write(&loader_path, &loader_bytes)
                                    .map_err(|e| format!("Error guardando loader: {}", e))?;
                                
                                println!("Loader descargado y guardado: {} ({} bytes)", loader_path.display(), loader_bytes.len());
                                check_abort!();
                                
                                let metadata = std::fs::metadata(&loader_path).ok();
                                if let Some(md) = metadata {
                                    if md.len() > 0 {
                                        println!("Loader verificado: {} ({} bytes)", loader_path.display(), md.len());
                                    }
                                }
                            }
                        } else {
                            println!("Error descargando loader: HTTP {}", download_response.status());
                        }
                    } else {
                        println!("Error conectando al servidor para descargar loader");
                    }
                }
            }
        } else {
            println!("No se pudo obtener mainClass del perfil de Fabric");
            return Err("Error: No se pudo obtener mainClass del perfil de Fabric".to_string());
        }
    }
    
    // Migración v0.10.0 por instancia: usuarios que vienen de <=0.9.9 tienen libraries/ DENTRO de
    // la carpeta de la instancia (visible incluso para usuarios con todos los flags de hidden
    // destapados). En 0.10.0 se movió libraries/ fuera, al runtime cache global hashed. Esta
    // migración:
    //   1) borra el viejo {instance}/libraries/ si existe (ya no se usa).
    //   2) borra get_libraries_dir() actual también para que prepare_libraries lo reconstruya
    //      desde cero con el loader patcheado (solo si el paso 1 salió bien: si no, repetiría el
    //      borrado del runtime cache en cada launch).
    // NO deja marcador en disco: se decide mirando si la instancia aún tiene el diseño viejo (ver
    // instance_state::libs_migration_needed). Tras migrar no queda nada de eso y no vuelve a
    // correr; una instancia nueva nunca la hace. Costo: un launch lento (~200MB de libs Mojang +
    // loader) por instancia vieja, una sola vez.
    if instance_state::libs_migration_needed(&instance_path) {
        // 1) Limpiar el path viejo dentro de la instancia (si quedó algo)
        let mut old_libs_gone = true;
        let old_libs_in_instance = instance_path.join("libraries");
        if old_libs_in_instance.exists() {
            log_launch!(&instance_id, " [migrate v0.10.0] Borrando {}/libraries (path viejo)...", instance_id);
            if let Err(e) = fs::remove_dir_all(&old_libs_in_instance) {
                old_libs_gone = false;
                log_launch!(&instance_id, " [migrate v0.10.0] Error borrando libraries vieja: {} — continuando", e);
            }
        }
        // 2) Limpiar el path nuevo también para forzar redownload con el
        //    loader patcheado actual (por si quedó algo de un 0.9.9 incompleto).
        if old_libs_gone {
            let new_libs = get_libraries_dir(&instance_id);
            if new_libs.exists() {
                log_launch!(&instance_id, " [migrate v0.10.0] Limpiando runtime cache nuevo para redescarga limpia...");
                if let Err(e) = fs::remove_dir_all(&new_libs) {
                    log_launch!(&instance_id, " [migrate v0.10.0] Error limpiando runtime cache: {} — continuando", e);
                }
            }
        }

        // Limpiar caches de metadata orfanados que filtraban nombres de mods:
        //   .mod_names.json  — mapping real_name → encoded_name (anulaba la
        //                      ofuscación de encode_mod_filename)
        //   .sync_manifest.json — lista de archivos sincronizados con nombres
        //                         reales, paths y hashes
        // Ambos eran caches de perf que en realidad no se necesitaban; ahora
        // save/load son no-ops y los recalculamos en RAM cada launch.
        for f in [".mod_names.json", ".sync_manifest.json"] {
            let p = instance_path.join(f);
            if p.exists() {
                if let Err(e) = fs::remove_file(&p) {
                    log_launch!(&instance_id, " [migrate v0.10.0] Error borrando {}: {}", f, e);
                } else {
                    log_launch!(&instance_id, " [migrate v0.10.0] Borrado {}", f);
                }
            }
        }
    }

    // Fresh-loader one-shot v0.9.28: hasta 0.9.27 los mods se horneaban dentro del
    // fabric-loader jar (resources/), dejándolo en ~400 MB. Desde 0.9.28 Bigotes Anticheat
    // los sirve a RAM y NO se hornean. Borramos el loader fork viejo (bloated) UNA vez
    // para que se re-descargue limpio (~2 MB). Marker por instancia para no repetir.
    // Solo borramos el dir del loader fork — NO las libs Mojang (~200 MB, no hace falta).
    // Loader limpio en CADA update del launcher (todas las instancias). El marker
    // guarda la versión que limpió por última vez; si la versión actual del
    // launcher es distinta (hubo update) → borramos el loader fork (que pudo
    // quedar con mods horneados de un launch SIN Bigotes Anticheat) → se re-descarga limpio
    // (~2 MB). Una vez por versión, por instancia. Con Bigotes Anticheat sirviendo los
    // mods a RAM, el loader limpio es lo correcto (y más seguro: sin mods planos
    // en disco). La descarga de mods al jar ya se omite con Bigotes Anticheat activo
    // (ver download_mods_direct), así que un loader limpio NO re-descarga los mods.
    let fresh_loader_marker = state_dir.join(".ethernal-loader-fresh");
    let launcher_ver = env!("CARGO_PKG_VERSION");
    let needs_fresh_loader = match fs::read_to_string(&fresh_loader_marker) {
        Ok(prev) => prev.trim() != launcher_ver,
        Err(_) => true,
    };
    if needs_fresh_loader {
        let mut loader_dir = get_libraries_dir(&instance_id);
        loader_dir.push("net");
        loader_dir.push("fabricmc");
        loader_dir.push("fabric-loader");
        if loader_dir.exists() {
            log_launch!(&instance_id, " [fresh loader] Update detectado (v{}) → borrando loader fork para re-descarga limpia...", launcher_ver);
            if let Err(e) = fs::remove_dir_all(&loader_dir) {
                log_launch!(&instance_id, " [fresh loader] Error borrando loader: {} — continuando", e);
            }
        }
        if let Err(e) = fs::write(&fresh_loader_marker, launcher_ver) {
            log_launch!(&instance_id, " [fresh loader] No se pudo escribir el marker: {}", e);
        }
    }

    // Fabric loader: preparar el JAR ANTES del paralelo. mods_handle reescribe
    // este mismo archivo (remove + rename) y assets::prepare_libraries lo escanea
    // y, si no lo encuentra, lo redescarga limpio sobreescribiendo los mods recién
    // parchados. Hacerlo aquí, secuencial, elimina la race que dejaba la
    // instancia sin mods de forma intermitente.
    if use_fabric {
        if let Some(fp) = fabric_profile_value.as_ref() {
            log_launch!(&instance_id, " Asegurando librerías Fabric (loader) antes del paralelo...");
            if let Err(e) = assets::prepare_libraries(fp, &instance_path, Some(&window)).await {
                log_launch!(&instance_id, " Error preparando Fabric libs: {}", e);
                return Err(format!("Error Fabric libs: {}", e));
            }
        }
    }

    // PARALELIZACIÓN DE DESCARGAS (Mods + Assets + Librerías Mojang)
    log_launch!(&instance_id, " Iniciando descargas optimizadas en paralelo...");
    check_abort!();

    let window_clone = window.clone();

    // ─────────────────────────────────────────────────────────────────────
    // Bigotes Anticheat: spawn ANTES del sync de mods. Si el binario existe + hay bearer
    // Mojang, arranca el guardian (handshake + bundle + pipe) y devuelve un
    // handle que vive hasta que Java termina (Drop lo mata). Se movió acá arriba
    // para saber si Bigotes Anticheat sirve los mods ANTES de hornearlos en el loader
    // jar: si arrancó OK, NO se hornean (Bigotes Anticheat los sirve a RAM); si falla,
    // se hornean como fallback (flow legacy). El user no nota la diferencia.
    // ─────────────────────────────────────────────────────────────────────
    // Bigotes Anticheat funciona en Windows (pipe nombrado), Linux y macOS (socket Unix). El Loader abre el socket Unix
    // con la API de Java 16 o superior; con un Java anterior (solo posible si el usuario fija uno a mano en Ajustes)
    // no podría conectar y Minecraft arrancaría SIN mods. En ese caso no se usa el Bigotes y los mods se hornean en el
    // loader jar (flow legacy), igual que cuando el binario no arranca.
    let unix_java_too_old = cfg!(unix) && chosen_java_major.map_or(false, |m| m < 16);
    let guardian_handle: Option<BigotesHandle> = if unix_java_too_old {
        log_launch!(&instance_id, " [BIGOTES] Java {} < 16: el Loader necesita sockets Unix (Java 16 o superior) → mods se HORNEAN (fallback)", chosen_java_major.unwrap_or(0));
        None
    } else {
        match get_mc_access_token() {
            Some(bearer) if !bearer.is_empty() => {
                use tauri::Manager;
                let resource_dir = app_handle.path().resource_dir().ok();
                // La primera descarga del bundle (~540 MB) puede tardar minutos: se enseña el progreso en la pantalla de carga.
                // El avance va como struct (stage/message/current/total/percent) para que la barra se mueva; un string suelto solo
                // cambia el texto. Las fases van como texto.
                let ui_window = Some(window.clone());
                let ui_status = |ev: &crate::bigotes_wait::BigotesEvent| match ev {
                    crate::bigotes_wait::BigotesEvent::Progress { bytes, total } => emit_progress(
                        &ui_window,
                        "bigotes",
                        "Descargando los mods protegidos...",
                        *bytes,
                        *total,
                    ),
                    other => {
                        if let Some(text) = crate::bigotes_wait::status_text(other) {
                            let _ = window.emit("download-progress", text);
                        }
                    }
                };
                let opts = SpawnOptions {
                    mojang_bearer: &bearer,
                    instance_id: &instance_id,
                    api_base_url: None,
                    resource_dir,
                    on_status: Some(&ui_status),
                };
                try_spawn_bigotes(opts)
            }
            _ => {
                println!("[bigotes] sin bearer Mojang en sesión, skip");
                None
            }
        }
    };
    // Si el usuario canceló mientras se esperaba al Bigotes, no se sigue con las descargas de mods ni de assets.
    check_abort!();
    // Señal global para que el sync de mods omita el horneado si Bigotes Anticheat sirve.
    BIGOTES_SERVES_MODS.store(guardian_handle.is_some(), Ordering::SeqCst);
    if guardian_handle.is_some() {
        log_launch!(&instance_id, " [BIGOTES] activo → los mods se sirven a RAM; se omite hornearlos en el loader jar");
    }

    // Tarea de mods con reintentos exponenciales para tolerar errores de red transitorios
    let mods_handle = {
        let instance_id = instance_id.clone();
        let username_for_mods = username_for_mods.clone();
        let window_clone = window_clone.clone();
        tokio::spawn(async move {
            log_launch!(&instance_id, " Verificando y actualizando mods...");
            const MAX_ATTEMPTS: u32 = 3;
            let mut last_err: Option<String> = None;
            for attempt in 1..=MAX_ATTEMPTS {
                match download_instance_mods_inner(instance_id.clone(), username_for_mods.clone(), Some(window_clone.clone())).await {
                    Ok(result) => {
                        if attempt > 1 {
                            log_launch!(&instance_id, " Mods actualizados en intento {}: {}", attempt, result);
                        } else {
                            log_launch!(&instance_id, " Mods actualizados: {}", result);
                        }
                        return Ok(());
                    }
                    Err(e) => {
                        log_launch!(&instance_id, " Error mods (intento {}/{}): {}", attempt, MAX_ATTEMPTS, e);
                        last_err = Some(e);
                        if attempt < MAX_ATTEMPTS {
                            // Backoff: 1s, 2s, 4s...
                            let backoff_ms = 1000u64 * (1u64 << (attempt - 1));
                            log_launch!(&instance_id, " Reintentando en {}ms...", backoff_ms);
                            tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
                        }
                    }
                }
            }
            let err_msg = last_err.unwrap_or_else(|| "Error desconocido".to_string());
            log_launch!(&instance_id, " Error final mods después de {} intentos: {}", MAX_ATTEMPTS, err_msg);
            Err(err_msg)
        })
    };

    // Tarea de assets y recursos (Fabric libs ya se ejecutaron arriba, secuencial)
    let assets_handle = {
        let actual_version = actual_version.clone();
        let instance_path = instance_path.clone();
        let assets_dir = assets_dir.clone();
        let window = window.clone(); // Asegurar que sea Clone o Arc

        tokio::spawn(async move {
             println!("Preparando version.json para {}", actual_version);
             let vjson = launch::ensure_version_json(&actual_version, &instance_path).await
                .map_err(|e| format!("Error version.json: {}", e))?;

             let vjson_value = serde_json::to_value(&vjson).map_err(|e| e.to_string())?;

             println!("Iniciando descarga de librerías Mojang...");
             assets::prepare_libraries(&vjson_value, &instance_path, Some(&window)).await
                .map_err(|e| format!("Error Mojang libs: {}", e))?;

             println!("Iniciando descarga de assets...");
             assets::download_assets_robust(&vjson_value, &assets_dir, Some(&window)).await
                .map_err(|e| format!("Error Assets: {}", e))?;

             Ok(vjson)
        })
    };
    
    // Esperar resultados con capacidad de abortar tareas
    let (mods_result, assets_result) = loop {
        if ABORT_FLAG.load(Ordering::SeqCst) {
            mods_handle.abort();
            assets_handle.abort();
            BIGOTES_SERVES_MODS.store(false, Ordering::SeqCst);
            return Err("Lanzamiento abortado por el usuario".to_string());
        }

        if mods_handle.is_finished() && assets_handle.is_finished() {
            let mods_res = mods_handle.await.map_err(|e| format!("Error joining mods task: {}", e))?;
            let assets_res = assets_handle.await.map_err(|e| format!("Error joining assets task: {}", e))?;
            break (mods_res, assets_res);
        }

        tokio::time::sleep(Duration::from_millis(100)).await;
    };

    // El sync de mods ya terminó: limpiamos la señal para no afectar llamadas
    // standalone de descarga de mods (que SÍ deben hornear).
    BIGOTES_SERVES_MODS.store(false, Ordering::SeqCst);

    if ABORT_FLAG.load(Ordering::SeqCst) { return Err("Lanzamiento abortado por el usuario".to_string()); }
    check_abort!();
    
    // Si los mods fallaron tras todos los reintentos, abortamos el launch.
    // Antes el launcher arrancaba la instancia sin mods, lo cual sorprendía al usuario
    // con un Minecraft vanilla. Mejor que vea un error claro y pueda reintentar.
    if let Err(e) = mods_result {
        log_launch!(&instance_id, " Error en proceso de mods: {}", e);
        return Err(format!(
            "No se pudieron descargar los mods de la instancia. Verifica tu conexión a internet y reintenta. Detalles: {}",
            e
        ));
    }
    
    let vjson = match assets_result {
        Ok(v) => v,
        Err(e) => return Err(e),
    };

    check_abort!();

    if !use_fabric {
        // Mensaje de compatibilidad para flujo no-fabric que esperaba vjson_value
        let _vjson_value = serde_json::to_value(&vjson).unwrap_or_default();
    }

    
    println!("Configurando client.jar oficial...");
    let client_jar = {
        let minecraft_version = version.clone();
        println!("Descargando client.jar oficial desde servidor local para versión {}", minecraft_version);
        
        let server_url = get_server_url(); // M4: release siempre oficial
        let check_url = format!("{}/api/minecraft/client/{}", server_url, minecraft_version);
        
        println!("Verificando disponibilidad en: {}", check_url);
        
        if let Ok(response) = reqwest::Client::new()
            .get(&check_url)
            .send()
            .await
        {
            if response.status().is_success() {
                println!("Client.jar disponible en el servidor");
            } else {
                println!("Client.jar no disponible en el servidor (status: {})", response.status());
            }
        }
        
        println!("Configurando instancia para usar client.jar oficial...");
        let use_official_url = format!("{}/api/instances/{}/use-official-client", server_url, instance_id);
        
        let body = serde_json::json!({
            "version": minecraft_version
        });
        
        println!("URL: {}", use_official_url);
        println!("Body: {}", serde_json::to_string_pretty(&body).unwrap_or_default());
        
        if let Ok(response) = reqwest::Client::new()
            .post(&use_official_url)
            .json(&body)
            .header("x-staff", &username)
            .send()
            .await
        {
            let status = response.status();
            println!("Respuesta recibida: HTTP {} {}", status.as_u16(), status.canonical_reason().unwrap_or(""));
            
            if status.is_success() {
                if let Ok(result) = response.json::<serde_json::Value>().await {
                    if let Some(client_jar_path_val) = result.get("clientJarPath").and_then(|v| v.as_str()) {
                        println!("Client.jar oficial configurado en servidor: {}", client_jar_path_val);
                    }
                }
            }
        }
        check_abort!();
        
        let client_jar_path = instance_path.join("jars").join(format!("{}.jar", minecraft_version));
        
        // Verificar si el client.jar existe y tiene contenido
        // Verificar si el client.jar existe y tiene contenido válido
        let _ = window.emit("download-progress", format!("Verificando integridad del cliente {}...", minecraft_version));
        let needs_download = if client_jar_path.exists() {
            let metadata = std::fs::metadata(&client_jar_path).ok();
            let has_content = metadata.map(|m| m.len() > 0).unwrap_or(false);
            
            if !has_content {
                println!("Client.jar existe pero está vacío, redownloading...");
                true
            } else {
                // Verificar integridad del ZIP
                println!("Verificando integridad de client.jar...");
                match std::fs::File::open(&client_jar_path) {
                    Ok(file) => {
                        match zip::ZipArchive::new(file) {
                            Ok(_) => {
                                println!("Client.jar verificado correctamente (ZIP válido)");
                                false
                            },
                            Err(e) => {
                                println!("Client.jar corrupto (Error ZIP: {}), eliminando y redescargando...", e);
                                if let Err(err) = std::fs::remove_file(&client_jar_path) {
                                    println!("Error eliminando archivo corrupto: {}", err);
                                }
                                true
                            }
                        }
                    },
                    Err(_) => true // Si no se puede abrir, reintentar descargar
                }
            }
        } else {
            println!("Client.jar no existe, descargando...");
            true
        };
        
        // Descargar client.jar si es necesario
        if needs_download {
            println!("Descargando client.jar desde servidor...");
            // Intentar descargar desde servidor local primero
            println!("Descargando client.jar desde servidor local...");
            let download_url = format!("{}/api/minecraft/client/{}", server_url, minecraft_version);
            let mut download_success = false;
            
            match reqwest::Client::new().get(&download_url).send().await {
                Ok(response) => {
                    if response.status().is_success() {
                        if let Ok(bytes) = response.bytes().await {
                            // Guardar y verificar
                            let jars_dir = instance_path.join("jars");
                            if !jars_dir.exists() { let _ = fs::create_dir_all(&jars_dir); }
                            
                            if let Ok(_) = fs::write(&client_jar_path, &bytes) {
                                // Verificar integridad
                                if let Ok(file) = std::fs::File::open(&client_jar_path) {
                                    if let Ok(_) = zip::ZipArchive::new(file) {
                                        println!("Client.jar descargado y verificado desde servidor local");
                                        download_success = true;
                                    } else {
                                        println!("Client.jar del servidor local corrupto, eliminando...");
                                        let _ = std::fs::remove_file(&client_jar_path);
                                    }
                                }
                            }
                        }
                    } else {
                        println!("Servidor local retornó error: HTTP {}", response.status());
                    }
                }
                Err(e) => println!("Error conectando al servidor local: {}", e),
            }
            
            // Si falló la descarga local, usar fallback de Mojang
            if !download_success {
                println!("Intentando descargar desde Mojang (Fallback)...");
                
                // Intentar obtener URL desde vjson ya cargado
                let mojang_url = if let Some(downloads) = vjson.downloads.as_ref() {
                    downloads.get("client")
                        .and_then(|c| c.get("url"))
                        .and_then(|u| u.as_str())
                        .map(|s| s.to_string())
                } else {
                    None
                };
                
                if let Some(url) = mojang_url {
                    println!("Descargando oficial desde Mojang: {}", url);
                    match reqwest::Client::new().get(&url).send().await {
                        Ok(response) => {
                            if response.status().is_success() {
                                if let Ok(bytes) = response.bytes().await {
                                     let jars_dir = instance_path.join("jars");
                                     if !jars_dir.exists() { let _ = fs::create_dir_all(&jars_dir); }
                                     
                                     if let Ok(_) = fs::write(&client_jar_path, &bytes) {
                                         println!("Client.jar descargado desde Mojang");
                                     } else {
                                         return Err("Error guardando client.jar de Mojang".to_string());
                                     }
                                } else {
                                    return Err("Error leyendo bytes de Mojang".to_string());
                                }
                            } else {
                                return Err(format!("Error descargando de Mojang: {}", response.status()));
                            }
                        }
                        Err(e) => return Err(format!("Error conectando a Mojang: {}", e)),
                    }
                } else {
                    return Err("No se encontró URL de descarga en version.json y falló servidor local".to_string());
                }
            }
        }
        
        client_jar_path
    };
    
    if ABORT_FLAG.load(Ordering::SeqCst) { return Err("Lanzamiento abortado por el usuario".to_string()); }
    
    let main_class_str = if let Some(ref mc) = main_class {
        mc.clone()
    } else if use_fabric {
        "net.fabricmc.loader.impl.launch.knot.KnotClient".to_string()
    } else {
        "net.minecraft.client.main.Main".to_string()
    };
    
    println!("MainClass: {}", main_class_str);
    let _ = window.emit("download-progress", format!("Iniciando entorno de Java para {}...", version));
    
    if use_fabric {
        println!("[java_config] Configuración de Fabric aplicada para prevenir error de namespace");
        println!("[java_config] Argumentos de rendimiento agregados para mejorar carga de assets");
        println!("=== CONFIGURACIÓN FABRIC APLICADA ===");
        println!("Fix de namespace aplicado para prevenir AccessWidenerFormatException");
    }
    
    // Cargar configuración del launcher
    let config = LauncherConfig::load().unwrap_or_else(|_| LauncherConfig::default());
    
    // Obtener memoria de la configuración
    let max_memory_str = config.memory.max_memory.clone();
    let max_memory_mb = max_memory_str
        .trim_end_matches('M')
        .trim_end_matches('G')
        .parse::<u32>()
        .unwrap_or(4096)
        * if max_memory_str.ends_with('G') { 1024 } else { 1 };
    
    if max_memory_mb > 16384 {
        println!("RAM asignada ({}MB) es muy alta. Si experimentas congelamientos, intenta reducirla a 8-12GB.", max_memory_mb);
    }
    
    if use_fabric {
        println!("[java_config] Configuración de Fabric aplicada para prevenir error de namespace");
        println!("[java_config] Argumentos de rendimiento agregados para mejorar carga de assets");
        println!("=== ARGUMENTOS CRÍTICOS DE FABRIC AGREGADOS (configuración optimizada) ===");
        println!("=== ARGUMENTOS DE RENDIMIENTO AGREGADOS PARA CARGA DE ASSETS ===");
    }
    
    println!("Los mods están dentro del jar del loader (mods/ dentro del jar)");
    
    // Construir classpath con las librerías
    let mut classpath_entries = Vec::new();
    let libraries_dir = get_libraries_dir(&instance_id);
    
    // Agregar librerías de Mojang (excluyendo librerías de Fabric si se usa Fabric)
    if libraries_dir.exists() {
        fn collect_jar_files(dir: &Path, entries: &mut Vec<PathBuf>, exclude_fabric: bool) {
            if let Ok(entries_iter) = std::fs::read_dir(dir) {
                for entry in entries_iter.flatten() {
                    let path = entry.path();
                    if path.is_dir() {
                        collect_jar_files(&path, entries, exclude_fabric);
                    } else if path.extension().and_then(|s| s.to_str()) == Some("jar") {
                        let path_str = path.to_string_lossy().to_lowercase();
                        // Excluir librerías de Fabric y Mixin del classpath cuando se usa Fabric
                        // El problema de ClassCastException ocurre cuando hay múltiples versiones de Mixin
                        // o cuando Mixin está en diferentes classloaders (loader 'app' vs loader 'knot')
                        // El loader JAR maneja Mixin internamente, por lo que no debemos incluir Mixin desde libraries/
                        if exclude_fabric {
                            // Solo excluir fabric-loader del classpath (se agrega al final)
                            // Sponge-mixin SÍ debe estar en el classpath para que Fabric Loader lo encuentre
                            if path_str.contains("fabric-loader") {
                                println!("[classpath] Excluyendo fabric-loader (se agregará al final): {}", path.display());
                                continue;
                            }
                        }
                        entries.push(path);
                    }
                }
            }
        }
        collect_jar_files(&libraries_dir, &mut classpath_entries, use_fabric);

        // collect_jar_files mete TODOS los .jar de la carpeta y nada la limpia al cambiar de
        // versión de Minecraft: una instancia que pasó de 1.21.11 a 26.3 conserva LWJGL 3.3.3,
        // jtracy 1.0.37, authlib 7.0.61... junto a las nuevas y la JVM carga la primera que ve
        // (NoSuchMethodError en jtracy, "Incompatible Java and native library versions"). Se
        // descartan las versiones que el JSON de ESTA versión de Minecraft no declara. Solo es un
        // filtro del classpath: no borra nada del disco (ver library_prune.rs).
        let wanted_libs = library_prune::wanted_versions(vjson.libraries.as_ref());
        let stale_libs = library_prune::drop_stale(&mut classpath_entries, &libraries_dir, &wanted_libs);
        if !stale_libs.is_empty() {
            log_launch!(&instance_id, " [classpath] {} librería(s) de otra versión de Minecraft descartadas del classpath", stale_libs.len());
            for p in &stale_libs {
                println!("[classpath] 🧹 Librería de otra versión descartada: {}", p.display());
            }
        }
    } else {
        println!("[classpath] ADVERTENCIA: ¡El directorio de librerías no existe! {}", libraries_dir.display());
    }

    // ── DEDUP de artefactos Maven duplicados en el classpath ──────────────
    // Causa raíz del crash "duplicate ASM classes found on classpath": al
    // cambiar de versión de loader (p.ej. 0.17.2 → 0.19.3) se descarga la ASM
    // nueva (9.10.1) pero la vieja (9.8) queda en el runtime cache; como
    // `collect_jar_files` mete TODOS los .jar de libraries/ al -cp, ambas ASM
    // terminaban en el classpath y Fabric aborta en LoaderUtil.verifyClasspath.
    // Colapsamos cada artefacto a su versión más ALTA usando comparación
    // NUMÉRICA por segmentos (no lexicográfica: "9.10.1" > "9.8"). Generaliza
    // el dedup que antes existía solo para sponge-mixin y cubre ASM + cualquier
    // duplicado futuro. Se corre antes de la verificación de ASM para que
    // `has_asm` vea la lista ya saneada.
    if use_fabric && classpath_entries.len() > 1 {
        // (artifact_dir, base_sin_version, version) a partir de un layout Maven
        // .../<grupo>/<artifact>/<version>/<artifact>-<version>.jar
        fn artifact_key(p: &Path) -> Option<(String, String, String)> {
            let file = p.file_name()?.to_str()?;
            let version = p.parent()?.file_name()?.to_str()?.to_string();
            let artifact_dir = p.parent()?.parent()?.to_string_lossy().to_lowercase();
            let stem = file.strip_suffix(".jar").unwrap_or(file);
            let base = stem.strip_suffix(&format!("-{}", version)).unwrap_or(stem).to_lowercase();
            Some((artifact_dir, base, version))
        }
        fn version_cmp(a: &str, b: &str) -> std::cmp::Ordering {
            let seg = |s: &str| s.split(|c| c == '.' || c == '-' || c == '+')
                .map(|x| x.to_string()).collect::<Vec<_>>();
            let (sa, sb) = (seg(a), seg(b));
            for i in 0..sa.len().max(sb.len()) {
                let x = sa.get(i).map(String::as_str).unwrap_or("0");
                let y = sb.get(i).map(String::as_str).unwrap_or("0");
                let ord = match (x.parse::<u64>(), y.parse::<u64>()) {
                    (Ok(nx), Ok(ny)) => nx.cmp(&ny),
                    _ => x.cmp(y),
                };
                if ord != std::cmp::Ordering::Equal { return ord; }
            }
            std::cmp::Ordering::Equal
        }
        use std::collections::{HashMap, HashSet};
        let mut best: HashMap<(String, String), usize> = HashMap::new();
        let mut drop: HashSet<usize> = HashSet::new();
        for i in 0..classpath_entries.len() {
            // Acotar el dedup SOLO a las librerías internas del loader que Fabric
            // verifica y son forward-compatibles (ASM y sponge-mixin). NO tocar
            // artefactos fijados a la versión de Minecraft (p.ej.
            // net.fabricmc:intermediary:<mcver>) ni jars con classifier (LWJGL
            // natives): ahí "la versión más alta" NO es la correcta y colapsarlos
            // rompería un cambio/downgrade de versión de MC.
            let plc = classpath_entries[i].to_string_lossy().to_lowercase();
            let is_dedupable = (plc.contains("ow2") && plc.contains("asm")) || plc.contains("sponge-mixin");
            if !is_dedupable { continue; }
            let (art, base, ver) = match artifact_key(&classpath_entries[i]) {
                Some(k) => k,
                None => continue,
            };
            let key = (art, base);
            if let Some(&prev) = best.get(&key) {
                let prev_ver = artifact_key(&classpath_entries[prev]).map(|k| k.2).unwrap_or_default();
                if version_cmp(&ver, &prev_ver) == std::cmp::Ordering::Greater {
                    drop.insert(prev);
                    best.insert(key, i);
                } else {
                    drop.insert(i);
                }
            } else {
                best.insert(key, i);
            }
        }
        if !drop.is_empty() {
            let mut kept = Vec::with_capacity(classpath_entries.len() - drop.len());
            for (i, p) in classpath_entries.drain(..).enumerate() {
                if drop.contains(&i) {
                    println!("[classpath] 🧹 Dedup artefacto: descartada versión no-máxima {}", p.display());
                } else {
                    kept.push(p);
                }
            }
            classpath_entries = kept;
        }
    }

    // VERIFICACIÓN CRÍTICA Y AUTORREPARACIÓN DE ASM PARA FABRIC
    if use_fabric {
        let has_asm = classpath_entries.iter().any(|entry| {
            let s = entry.to_string_lossy().to_lowercase();
            s.contains("asm") && s.ends_with(".jar")
        });
        
        if !has_asm {
            println!("[classpath] ⚠️ ERROR CRÍTICO: ¡No se detectó ninguna librería de ASM en el classpath!");
            println!("[classpath] Iniciando autorreparación de ASM (descarga directa de emergencia)...");
            
            let asm_libs = vec![
                ("org/ow2/asm/asm/9.8/asm-9.8.jar", "https://repo1.maven.org/maven2/org/ow2/asm/asm/9.8/asm-9.8.jar"),
                ("org/ow2/asm/asm-analysis/9.8/asm-analysis-9.8.jar", "https://repo1.maven.org/maven2/org/ow2/asm/asm-analysis/9.8/asm-analysis-9.8.jar"),
                ("org/ow2/asm/asm-commons/9.8/asm-commons-9.8.jar", "https://repo1.maven.org/maven2/org/ow2/asm/asm-commons/9.8/asm-commons-9.8.jar"),
                ("org/ow2/asm/asm-tree/9.8/asm-tree-9.8.jar", "https://repo1.maven.org/maven2/org/ow2/asm/asm-tree/9.8/asm-tree-9.8.jar"),
                ("org/ow2/asm/asm-util/9.8/asm-util-9.8.jar", "https://repo1.maven.org/maven2/org/ow2/asm/asm-util/9.8/asm-util-9.8.jar"),
            ];
            
            for (rel_path, fallback_url) in asm_libs {
                let target_path = libraries_dir.join(rel_path.replace('/', &std::path::MAIN_SEPARATOR.to_string()));
                if !target_path.exists() {
                    if let Some(parent) = target_path.parent() {
                        let _ = std::fs::create_dir_all(parent);
                    }
                    
                    println!("[classpath] Descargando de emergencia: {}", fallback_url);
                    match client.get(fallback_url).send().await {
                        Ok(resp) if resp.status().is_success() => {
                            if let Ok(bytes) = resp.bytes().await {
                                if !bytes.is_empty() {
                                    if std::fs::write(&target_path, &bytes).is_ok() {
                                        println!("[classpath] ¡Autorreparado con éxito! Guardado en: {}", target_path.display());
                                        classpath_entries.push(target_path.clone());
                                    }
                                }
                            }
                        }
                        _ => {
                            println!("[classpath] Falló descarga de emergencia de: {}", fallback_url);
                        }
                    }
                } else {
                    println!("[classpath] El archivo de ASM ya existe físicamente en el disco pero no estaba en el classpath: {}", target_path.display());
                    classpath_entries.push(target_path);
                }
            }
        } else {
            println!("[classpath] Verificación de ASM exitosa (ya presente en el classpath)");
        }
    }
    
    // Agregar client.jar
    classpath_entries.push(client_jar.clone());
    
    // Agregar loader JAR si se usa Fabric (debe ser el ÚLTIMO en el classpath)
    if use_fabric {
        if let Some(loader_jar) = find_loader_jar(&instance_id) {
            println!("[classpath]  Loader JAR encontrado: {}", loader_jar.display());
            if loader_jar.exists() {
                classpath_entries.push(loader_jar);
                println!("[classpath]  Loader JAR agregado al classpath");
            } else {
                println!("[classpath]  ERROR: Loader JAR no existe en: {}", loader_jar.display());
                return Err(format!("El loader JAR de Fabric no existe en: {}. Por favor, descarga el loader nuevamente.", loader_jar.display()));
            }
        } else {
            println!("[classpath]  ERROR: No se pudo encontrar el loader JAR para la instancia {}", instance_id);
            return Err(format!("No se pudo encontrar el loader JAR de Fabric para la instancia {}. Por favor, descarga el loader nuevamente.", instance_id));
        }
    }
    
    // Para Fabric, el classpath debe estar en este orden:
    // 1. Mixin (sponge-mixin) - PRIMERO para que Fabric Loader lo cargue antes que cualquier cosa
    // 2. Otras librerías de Minecraft
    // 3. Client.jar
    // 4. Fabric Loader JAR - ÚLTIMO
    if use_fabric {
        let mut mixin_jars = Vec::new();
        let mut other_libs = Vec::new();
        let mut loader_jars = Vec::new();
        
        for entry in &classpath_entries {
            let path_str = entry.to_string_lossy().to_lowercase();
            if path_str.contains("fabric-loader") {
                loader_jars.push(entry.clone());
            } else if path_str.contains("sponge-mixin") {
                mixin_jars.push(entry.clone());
                println!("[classpath] Mixin encontrado: {}", entry.display());
            } else {
                other_libs.push(entry.clone());
            }
        }
        
        // Si hay múltiples versiones de Mixin, usar solo la más reciente
        if mixin_jars.len() > 1 {
            println!("[classpath]  Detectadas {} versiones de Mixin, usando solo la más reciente", mixin_jars.len());
            // Ordenar por nombre de archivo (las versiones más recientes suelen tener números mayores)
            mixin_jars.sort_by(|a, b| {
                let a_str = a.to_string_lossy();
                let b_str = b.to_string_lossy();
                b_str.cmp(&a_str) // Orden descendente
            });
            // Mantener solo la primera (más reciente)
            mixin_jars.truncate(1);
            println!("[classpath]  Usando Mixin: {}", mixin_jars[0].display());
        } else if !mixin_jars.is_empty() {
            println!("[classpath]  Mixin se cargará PRIMERO: {}", mixin_jars[0].display());
        }
        
        // Verificar si hay loader JARs antes de moverlos
        if loader_jars.is_empty() {
            println!("[classpath]  ADVERTENCIA: No se encontró ningún loader JAR en el classpath después del reordenamiento!");
            println!("[classpath] Buscando loader JAR manualmente...");
            if let Some(loader_jar) = find_loader_jar(&instance_id) {
                if loader_jar.exists() {
                    println!("[classpath]  Loader JAR encontrado manualmente: {}", loader_jar.display());
                    loader_jars.push(loader_jar);
                } else {
                    println!("[classpath]  Loader JAR no existe: {}", loader_jar.display());
                }
            } else {
                println!("[classpath]  No se pudo encontrar el loader JAR");
            }
        } else {
            println!("[classpath]  {} loader JAR(s) encontrado(s) en el classpath", loader_jars.len());
            for loader in &loader_jars {
                println!("[classpath]   - {}", loader.display());
            }
        }
        
        // Reconstruir classpath en el orden correcto
        let mut reordered = Vec::new();
        reordered.extend(mixin_jars);      // 1. Mixin PRIMERO (solo una versión)
        reordered.extend(other_libs);       // 2. Otras libs + client.jar
        reordered.extend(loader_jars);      // 3. Loader ÚLTIMO
        
        classpath_entries = reordered;
        
        println!("[classpath]  Classpath reordenado para Fabric (Mixin primero, Loader último)");
        println!("[classpath] Total de entradas en classpath: {}", classpath_entries.len());
    }
    
    // Construir string del classpath
    let classpath_separator = if cfg!(target_os = "windows") { ";" } else { ":" };
    let classpath_str = classpath_entries
        .iter()
        .map(|p| p.to_string_lossy().replace("\\\\?\\", ""))
        .collect::<Vec<_>>()
        .join(classpath_separator);
    
    println!("[classpath] Classpath construido con {} entradas:", classpath_entries.len());
    for (i, entry) in classpath_entries.iter().enumerate() {
        if i < 5 || i >= classpath_entries.len() - 5 {
            println!("[classpath]   {}. {}", i + 1, entry.display());
        } else if i == 5 {
            println!("[classpath]   ... ({} entradas más) ...", classpath_entries.len() - 10);
        }
    }
    
    struct ClasspathInfo {
        libraries: Vec<PathBuf>,
        #[allow(dead_code)]
        fabric_loader_paths: Vec<PathBuf>,
    }
    
    let filtered_classpath = ClasspathInfo {
        libraries: classpath_entries.clone(),
        fabric_loader_paths: if use_fabric {
            find_loader_jar(&instance_id).into_iter().collect()
        } else {
            Vec::new()
        },
    };
    
    println!("[classpath] Encontrados {} JARs en libraries/ (después de filtrar duplicados)", filtered_classpath.libraries.len());
    
    let assets_dir = get_assets_dir();
    println!("[assets]  Usando directorio de assets estándar: {}", assets_dir.display());
    println!("[assets]  Minecraft creará la estructura virtual internamente");
    
    println!("[assets] Verificando estructura de assets...");
    let objects_dir = assets_dir.join("objects");
    if objects_dir.exists() {
        let object_count = std::fs::read_dir(&objects_dir)
            .map(|entries| entries.count())
            .unwrap_or(0);
        println!("[assets]  Assets verificados: {} archivos en objects/", object_count);
    }
    
    let indexes_dir = assets_dir.join("indexes");
    if let Some(asset_index) = vjson.asset_index.as_ref() {
        if let Some(asset_id) = asset_index.get("id").and_then(|v| v.as_str()) {
            let index_file = indexes_dir.join(format!("{}.json", asset_id));
            if index_file.exists() {
                println!("[assets]  Índice de assets encontrado: {}", asset_id);
            }
        }
    }
    
    println!("[assets]  Minecraft creará la estructura virtual automáticamente desde objects/ e indexes/");
    
    println!("[assets]  Estructura de assets verificada y lista");
    
    println!("[assets]  Estructura de assets verificada y lista; omitiendo descarga forzada redundante.");
    
    println!("=== DEBUG AUTENTICACIÓN ===");
    let session = auth::load_session().ok().flatten();
    let profile_guard = session.as_ref().map(|s| &s.profile);
    let token_guard = session.as_ref().map(|s| &s.access_token);
    
    println!("Profile guard: {:?}", profile_guard);
    println!("Token guard: {:?}", if token_guard.is_some() { Some("eyJraWQi...") } else { None });
    
    let (username, uuid, access_token) = if let Some(session) = session {
        let profile = &session.profile;
        let token = &session.access_token;
        
        println!("[auth]  Validando perfil:");
        println!("[auth]   - Gamertag recibido: '{}'", profile.gamertag);
        println!("[auth]   - UUID: '{}'", profile.uuid);
        println!("[auth]   - Gamertag vacío: {}", profile.gamertag.is_empty());
        println!("[auth]   - Es 'authenticated_user': {}", profile.gamertag == "authenticated_user");
        println!("[auth]   - Empieza con 'Player': {}", profile.gamertag.starts_with("Player"));
        
        if profile.gamertag.is_empty() || profile.gamertag == "authenticated_user" || profile.gamertag.starts_with("Player") {
            println!("[auth]  Username inválido detectado, usando fallback");
            ("Player".to_string(), profile.uuid.clone(), token.clone())
        } else {
            println!("[auth]  Username válido detectado: '{}'", profile.gamertag);
            (profile.gamertag.clone(), profile.uuid.clone(), token.clone())
        }
    } else {
        println!("[auth]  No hay sesión guardada, usando fallback");
        ("Player".to_string(), "00000000-0000-0000-0000-000000000000".to_string(), "".to_string())
    };
    
    println!("[auth] Usando autenticación real: usuario='{}', uuid='{}', token='{}'", username, uuid, if !access_token.is_empty() { "eyJraWQi..." } else { "" });
    
    let game_dir_abs = instance_path.canonicalize().unwrap_or_else(|_| instance_path.clone());
    let assets_dir_abs = assets_dir.canonicalize().unwrap_or_else(|_| assets_dir.clone());
    
    println!("[paths]  GameDir (absoluto): {}", game_dir_abs.display());
    println!("[paths]  AssetsDir (absoluto): {}", assets_dir_abs.display());
    
    let game_dir_clean = game_dir_abs.to_string_lossy().replace("\\\\?\\", "");
    let assets_dir_clean = assets_dir_abs.to_string_lossy().replace("\\\\?\\", "");
    
    println!("[paths]  GameDir (limpio): {}", game_dir_clean);
    println!("[paths]  AssetsDir (limpio): {}", assets_dir_clean);
    
    // Sincronizar resource packs persistentes antes de lanzar
    // Esto corrige el problema donde el juego sobrescribe options.txt al cerrar, perdiendo la selección del launcher
    log_launch!(&instance_id, "ResourcePacks: Iniciando sincronización...");
    let config_path = instance_path.join("instance_config.json");
    if config_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&config_path) {
            if let Ok(config) = serde_json::from_str::<serde_json::Value>(&content) {
                 if let Some(enabled_packs) = config.get("enabledResourcePacks").and_then(|v| v.as_array()) {
                      let packs_to_enforce: Vec<String> = enabled_packs.iter()
                          .filter_map(|v| v.as_str().map(|s| s.to_string()))
                          .collect();
                      
                      log_launch!(&instance_id, "ResourcePacks: Packs forzados encontrados en config: {:?}", packs_to_enforce);
                      
                      if !packs_to_enforce.is_empty() {
                          let options_path = instance_path.join("options.txt");
                          let content = if options_path.exists() {
                              std::fs::read_to_string(&options_path).unwrap_or_default()
                          } else {
                              String::new()
                          };
                          
                          let mut lines: Vec<String> = content.lines().map(|s| s.to_string()).collect();
                          let mut found_line_idx = None;
                          let mut existing_packs = Vec::new();
                          
                          for (i, line) in lines.iter().enumerate() {
                              if line.starts_with("resourcePacks:") {
                                  found_line_idx = Some(i);
                                  let json_part = line.trim_start_matches("resourcePacks:");
                                  if let Ok(list) = serde_json::from_str::<Vec<String>>(json_part) {
                                      existing_packs = list;
                                  }
                                  break;
                              }
                          }
                          
                          log_launch!(&instance_id, "ResourcePacks: Packs actuales en options.txt: {:?}", existing_packs);

                          // Combinar listas manteniendo prioridad
                          let mut final_packs = Vec::new();
                          
                          // 1. Mantener vanilla y mods (base)
                          for p in &existing_packs {
                              if p == "vanilla" || p == "Mod Resources" || p.contains("Fabric Mods") {
                                  if !final_packs.contains(p) {
                                      final_packs.push(p.clone());
                                  }
                              }
                          }
                          
                          // 2. Agregar packs forzados por el launcher
                          for p in &packs_to_enforce {
                              if !final_packs.contains(p) {
                                  final_packs.push(p.clone());
                              } else {
                                  // Ya existe, aseguramos que se mantenga (el orden importa en MC?)
                                  // MC carga de abajo hacia arriba en la UI (último en la lista = top prioridad)
                                  // Así que should append them.
                              }
                          }
                          
                          // 3. Mantener cualquier otro pack que ya estaba (preservar selecciones in-game)
                          for p in &existing_packs {
                              if !final_packs.contains(p) {
                                  final_packs.push(p.clone());
                              }
                          }
                          
                          log_launch!(&instance_id, "ResourcePacks: Lista final a escribir: {:?}", final_packs);

                          let new_json = serde_json::to_string(&final_packs).unwrap_or_else(|_| "[]".to_string());
                          let new_line = format!("resourcePacks:{}", new_json);
                          
                          if let Some(idx) = found_line_idx {
                              lines[idx] = new_line;
                          } else {
                              lines.push(new_line);
                          }
                          
                          let final_content = lines.join("\n");
                          if let Err(e) = std::fs::write(&options_path, final_content) {
                              log_launch!(&instance_id, "ResourcePacks:  Error escribiendo options.txt: {}", e);
                          } else {
                              log_launch!(&instance_id, "ResourcePacks:  options.txt actualizado correctamente");
                          }
                      } else {
                          log_launch!(&instance_id, "ResourcePacks: No hay packs para forzar.");
                      }
                 }
            } else {
                log_launch!(&instance_id, "ResourcePacks: Error parseando instance_config.json");
            }
        } else {
            log_launch!(&instance_id, "ResourcePacks: Error leyendo instance_config.json");
        }
    } else {
        log_launch!(&instance_id, "ResourcePacks: instante_config.json no existe");
    }
    
    let mut game_args = vec![
        "--gameDir".to_string(),
        game_dir_clean.clone(),
        "--assetsDir".to_string(),
        assets_dir_clean.clone(),
        "--version".to_string(),
        actual_version.clone(),
        "--username".to_string(),
        username.clone(),
        "--uuid".to_string(),
        uuid.clone(),
        "--accessToken".to_string(),
        access_token.clone(),
        "--userType".to_string(),
        "legacy".to_string(),
        "--versionType".to_string(),
        "release".to_string(),
        "--width".to_string(),
        "854".to_string(),
        "--height".to_string(),
        "480".to_string(),
    ];
    
    if let Some(asset_index) = vjson.asset_index.as_ref() {
        if let Some(asset_id) = asset_index.get("id").and_then(|v| v.as_str()) {
            game_args.push("--assetIndex".to_string());
            game_args.push(asset_id.to_string());
            println!("[args]  AssetIndex agregado a argumentos: {}", asset_id);
        }
    }
    
    println!("=== ARGUMENTOS DEL JUEGO ===");
    println!("Username: '{}'", username);
    println!("UUID: '{}'", uuid);
    println!("Access Token: '{}'", if !access_token.is_empty() { "eyJraWQi..." } else { "" });
    println!("Game args: {:?}", game_args);
    
    if game_args.iter().any(|arg| arg == &username) {
        println!("[args]  Username encontrado en argumentos: '{}'", username);
    }
    
    if game_args.iter().any(|arg| arg == &assets_dir_clean) {
        println!("[args]  AssetsDir encontrado en argumentos: '{}'", assets_dir_clean);
    }
    
    // java_path ya se definió al inicio de la función
    
    // (antes imprimía una versión de Java fija "21.0.7", falsa para 26.x)
    println!(
        "Java detectado: {} - versión real: {}",
        java_path,
        chosen_java_major.map(|m| m.to_string()).unwrap_or_else(|| "desconocida".to_string())
    );
    println!("Usando Java {} (requerido por Minecraft {})", required_java, actual_version);

    println!("[java_detection] Java encontrado automáticamente: {}", java_path);
    println!("[java_detection] Java requerido: {} / elegido: {}", required_java, chosen_java_major.map(|m| m.to_string()).unwrap_or_else(|| "desconocida".to_string()));
    
    println!("=== CONFIGURACIÓN JAVA ===");
    
    // Crear configuración de Java
    // Crear configuración de Java
    let mut java_config_obj = if use_fabric {
        java_config::JavaConfig::for_fabric(&actual_version, &client_jar.to_string_lossy())
    } else {
        java_config::JavaConfig::for_version(&actual_version)
    };
    
    // APLICAR CONFIGURACIÓN DEL USUARIO (CRÍTICO: Sobrescribir defaults)
    // Convertir formato de memoria si es necesario (ej. "8192M" -> "8G" si se prefiere, pero Java acepta ambos)
    // La configuración del usuario tiene prioridad sobre los defaults de for_fabric/for_version
    // APLICAR CONFIGURACIÓN DEL USUARIO (CRÍTICO: Sobrescribir defaults)
    // Convertir formato de memoria si es necesario (ej. "8192M" -> "8G" si se prefiere, pero Java acepta ambos)
    // La configuración del usuario tiene prioridad sobre los defaults de for_fabric/for_version
    
    // Verificar override por instancia
    if let Some(memory_override) = load_instance_memory_override_sync(&instance_id) {
        println!("Usando configuración de memoria específica de la instancia: {}M", memory_override);
        let mem_formatted = format!("{}M", memory_override);
        // Establecer min y max iguales para mejor rendimiento
        java_config_obj.memory.min = mem_formatted.clone();
        java_config_obj.memory.max = mem_formatted;
    } else {
        // Sin override por instancia → default fijo de 4 GB. La config global de
        // memoria (Settings → Memoria) se eliminó; cada instancia arranca con 4GB
        // salvo que se le configure RAM propia en su InstanceView.
        java_config_obj.memory.min = "4096M".to_string();
        java_config_obj.memory.max = "4096M".to_string();
    }

    // SEGURIDAD: Si Java es 32-bit, no podemos asignar más de ~1.5GB
    if !is_64bit_java(&java_path) {
        println!("DETECTADO JAVA 32-BIT. Limitando RAM para evitar crash...");
        // Intentar parsear el valor actual y limitarlo a 1536M si es mayor
        let current_max = java_config_obj.memory.max.replace("G", "000").replace("M", "").parse::<u32>().unwrap_or(4096);
        if current_max > 1536 {
            println!("RAM de {}M reducida a 1536M por limitación de 32-bit", current_max);
            java_config_obj.memory.min = "512M".to_string();
            java_config_obj.memory.max = "1536M".to_string();
        }
    }
    
    println!("Configuración de memoria aplicada: Min={} Max={}", java_config_obj.memory.min, java_config_obj.memory.max);
    
    // Aplicar argumentos avanzados personalizados si existen
    if !config.advanced.jvm_args.is_empty() {
        println!("Agregando {} argumentos JVM personalizados del usuario", config.advanced.jvm_args.len());
        #[cfg(target_os = "macos")]
        {
            let user_args: Vec<String> = config.advanced.jvm_args.iter()
                .filter(|arg| *arg != "-XstartOnFirstThread")
                .cloned()
                .collect();
            java_config_obj.jvm_args.extend(user_args);
        }
        #[cfg(not(target_os = "macos"))]
        {
            java_config_obj.jvm_args.extend(config.advanced.jvm_args.clone());
        }
    }

    // Bridge RAM eliminado: los mods se cargan desde resources/ dentro del
    // fabric-loader+local.jar vía EmbeddedModsFinder. Solo preservamos el
    // flag -Dethernal.admin que puede leer un mod en runtime.
    if is_user_admin {
        println!("Pasando flag de admin a Minecraft!");
        java_config_obj.jvm_args.push("-Dethernal.admin=true".to_string());
    }

    // Argumentos de JVM que Mojang declara para 26.x (arguments.jvm del JSON de la versión) y que
    // este launcher no pasaba. Se añaden solo si no están ya (el usuario puede haberlos puesto).
    if required_java >= java_runtime::JAVA_MAJOR_MODERN {
        let mojang_args = java_runtime::mojang_jvm_args_for_major(required_java);
        let mut added: Vec<String> = Vec::new();
        let mut i = 0;
        while i < mojang_args.len() {
            // `--add-exports` lleva su valor en el elemento siguiente: se trata como un par
            let takes_value = mojang_args[i] == "--add-exports";
            let value = if takes_value { mojang_args.get(i + 1).map(|s| s.as_str()) } else { None };
            if !java_runtime::jvm_args_contain(&java_config_obj.jvm_args, &mojang_args[i], value) {
                java_config_obj.jvm_args.push(mojang_args[i].clone());
                added.push(mojang_args[i].clone());
                if let Some(v) = value {
                    java_config_obj.jvm_args.push(v.to_string());
                    added.push(v.to_string());
                }
            }
            i += if takes_value { 2 } else { 1 };
        }
        if !added.is_empty() {
            log_launch!(&instance_id, "Argumentos de JVM de Mojang para Minecraft {}: {}", actual_version, added.join(" "));
        }
    }

    // Banderas obsoletas en Java >= 25 (ver `drop_obsolete_flags` más arriba).
    if drop_obsolete_flags {
        let before = java_config_obj.jvm_args.len();
        java_config_obj.jvm_args.retain(|a| a != "-XX:+UseCompressedClassPointers");
        if java_config_obj.jvm_args.len() != before {
            log_launch!(&instance_id, "Java {} o superior: se omite -XX:+UseCompressedClassPointers (obsoleta, ya es el valor por defecto)", java_runtime::JAVA_MAJOR_MODERN);
        }
    }

    // Anti-cheat (Bigotes Anticheat): desactiva la HotSpot Attach API en la JVM del juego.
    // Cierra de raíz la inyección vía VirtualMachine.attach+loadAgent (inyectores
    // tipo "Doomsday" que se enganchan a una Minecraft ya corriendo). Se inyecta
    // AQUÍ —no en el fabric-profile.json— porque el launch arma los args desde
    // java_config_obj, no desde el array arguments.jvm del perfil. No afecta a
    // los -javaagent de arranque (los controla el launcher).
    if !java_config_obj.jvm_args.iter().any(|a| a.contains("DisableAttachMechanism")) {
        java_config_obj.jvm_args.push("-XX:+DisableAttachMechanism".to_string());
        println!("[anticheat] -XX:+DisableAttachMechanism aplicado a la JVM del juego");
    }

    // Agente in-JVM de Bigotes Anticheat (-javaagent): corre DENTRO del JVM del juego y
    // detecta cheats inyectados NATIVAMENTE (CreateRemoteThread+JNI, p.ej.
    // DoomsDay) que el Bigotes Anticheat (C++) no puede ver desde fuera ni el flag de attach
    // bloquea. Se resuelve del mismo resource dir que el binario; si no está, se
    // omite (no rompe el launch). El agente escribe su log diagnóstico
    // (bigotes-agent.log) en la carpeta de estado de la instancia (instance_state).
    {
        use tauri::Manager;
        let resource_dir = app_handle.path().resource_dir().ok();
        match bigotes_spawn::locate_bigotes_agent(resource_dir.as_ref()) {
            Some(agent_jar) => {
                // resource_dir() devuelve paths verbatim (\\?\...) en Windows. El
                // parser de -javaagent del JVM NO los acepta: falla con
                // "AddToSystemClassLoaderSearch error 103" y aborta el arranque de
                // Minecraft. Command::new sí los acepta (por eso el binario del
                // Bigotes Anticheat arranca), pero acá hay que quitar el prefijo.
                let raw = agent_jar.display().to_string();
                let clean = raw.strip_prefix(r"\\?\").unwrap_or(raw.as_str());
                // Pasamos la carpeta de estado de la instancia como agent arg: el
                // agente escribe ahí su log + el marcador .guardian-detection que el
                // launcher lee tras la salida de MC para reportar el ban. (No la
                // carpeta del juego: ahí solo queda lo de Minecraft.)
                let inst_raw = state_dir.display().to_string();
                let inst_clean = inst_raw.strip_prefix(r"\\?\").unwrap_or(inst_raw.as_str());
                let already = java_config_obj.jvm_args.iter()
                    // Acepta ambos nombres del jar (rebrand + histórico) para que
                    // la deduplicación del -javaagent siga funcionando con una
                    // instalación previa que aún tenga el jar viejo.
                    .any(|a| a.starts_with("-javaagent:")
                        && (a.contains("bigotes-agent") || a.contains("guardian-agent")));
                if !already {
                    java_config_obj.jvm_args.push(format!("-javaagent:{}={}", clean, inst_clean));
                    println!("[anticheat] agente in-JVM cargado: {}", clean);
                }
            }
            None => println!("[anticheat] bigotes-agent.jar no encontrado — se omite el agente in-JVM"),
        }
    }

    // Agente de capas (ethernal-cape-agent.jar): añade la capa Ethernal al resultado de authlib sin
    // ningún mod. Va DESPUÉS del de Bigotes (el anticheat debe cargar primero). Si el jar no está
    // se omite sin romper el arranque; kill-switch: -Dethernal.capes.disable=true.
    {
        use tauri::Manager;
        let resource_dir = app_handle.path().resource_dir().ok();
        match cape_agent::locate_cape_agent(resource_dir.as_ref()) {
            Some(jar) => {
                let already = java_config_obj.jvm_args.iter()
                    .any(|a| a.starts_with("-javaagent:") && a.contains("ethernal-cape-agent"));
                if !already {
                    let arg = cape_agent::javaagent_arg(&jar);
                    println!("[capes] agente de capas cargado: {}", arg);
                    java_config_obj.jvm_args.push(arg);
                }
            }
            None => println!("[capes] ethernal-cape-agent.jar no encontrado — las capas Ethernal no se mostrarán"),
        }
    }

    // Control de singleplayer (Bigotes): la política de la instancia (bloquear mundos locales / apagar mods
    // en ellos) se la pasamos al agente in-JVM firmada con una clave por lanzamiento, y se mantiene al día
    // mientras el juego corre (ver sp_policy). Va siempre armado: el admin puede activar un switch con el
    // juego ya abierto y debe surtir efecto sin reiniciarlo.
    let sp_writer = std::sync::Arc::new(sp_policy::PolicyWriter::new(&state_dir, &instance_id));
    let sp_initial = sp_policy::initial(&instance_id, &username, &state_dir).await;
    let capture_metadata_enabled = Arc::new(AtomicBool::new(sp_initial.capture_metadata));
    match sp_writer.write(sp_initial) {
        Ok(()) => {
            java_config_obj.jvm_args.push(format!("-Dethernal.sp.key={}", sp_writer.key_hex()));
            java_config_obj.jvm_args.push(format!("-Dethernal.sp.instance={}", instance_id));
            java_config_obj.jvm_args.push(format!("-Dethernal.mcversion={}", actual_version));
            log_launch!(&instance_id, "Control de singleplayer: bloquear={} apagar mods={}", sp_initial.block, sp_initial.mods);
        }
        Err(e) => println!("[sp] no se pudo escribir la política de singleplayer: {} — control inactivo", e),
    }
    let sp_stop = std::sync::Arc::new(AtomicBool::new(false));

    let jvm_args = java_config_obj.get_all_jvm_args();
    let total_args = jvm_args.len() + game_args.len();
    
    println!("Lanzando Java con {} argumentos...", total_args);
    println!("Java executable: {}", java_path);
    println!("Classpath: configurado");
    println!("GameDir: {}", game_dir_abs.display());
    println!("AssetsDir: {}", assets_dir_abs.display());
    println!("Client.jar: {}", client_jar.display());
    println!("Jars encontrados: {}", filtered_classpath.libraries.len());
    println!("Main class: {}", main_class_str);
    
    if use_fabric {
        println!("=== FABRIC CONFIGURADO CON FIX DE NAMESPACE ===");
        println!("Los argumentos aplicados deberían prevenir AccessWidenerFormatException");
    }
    
    println!("=== EJECUTANDO MINECRAFT (ESTILO MODRINTH) ===");
    println!("Java: {}", java_path);
    println!("Memoria: {} - {}", config.memory.min_memory, config.memory.max_memory);
    println!("Versión: {}", actual_version);
    println!("Fabric: {}", if use_fabric { "Sí" } else { "No" });
    println!("Classpath: {} JARs", filtered_classpath.libraries.len());
    println!("Argumentos JVM: {} argumentos", jvm_args.len());
    println!("Argumentos del juego: {} argumentos", game_args.len());
    
    if !assets_dir.exists() {
        return Err("Directorio de assets no existe".to_string());
    }
    
    println!("Directorio de assets existe");
    
    let icon_path = instance_path.join("icons").join("icon_16x16.png");
    println!("[icon]  Ruta del icono para Minecraft: {}", icon_path.display());
    
    println!("[assets]  Buscando icono icon_16x16.png...");
    let assets_icon_path = assets_dir.join("icons").join("icon_16x16.png");
    println!("[assets] Verificando en assets: {}", assets_icon_path.display());
    
    if !assets_icon_path.exists() {
        println!("[assets]  Icono no encontrado en assets, buscando alternativas...");
    }
    
    let source_icon = std::path::Path::new("target/debug/icons/icon_16x16.png");
    if !source_icon.exists() {
        println!("Archivo de icono fuente no encontrado: {}", source_icon.display());
        println!("El juego puede mostrar un error sobre el icono faltante, pero continuará funcionando");
    }
    
    println!("[assets]  Verificación final de assets antes del lanzamiento:");
    println!("[assets]   - Objects dir: {}", objects_dir.display());
    println!("[assets]   - Indexes dir: {}", indexes_dir.display());
    println!("[assets]   - AssetsDir que se pasará a Minecraft: {}", assets_dir_clean);
    
    if objects_dir.exists() {
        let object_count = std::fs::read_dir(&objects_dir)
            .map(|entries| entries.count())
            .unwrap_or(0);
        println!("[assets]  Assets descargados: {} archivos en objects/", object_count);
        
        if object_count > 100 {
            println!("[assets]  Cantidad de assets parece correcta ({} archivos)", object_count);
        }
    }
    
    if let Some(asset_index) = vjson.asset_index.as_ref() {
        if let Some(asset_id) = asset_index.get("id").and_then(|v| v.as_str()) {
            let index_file = indexes_dir.join(format!("{}.json", asset_id));
            if index_file.exists() {
                println!("[assets]  Índice de assets verificado: {} ({})", asset_id, index_file.display());
                
                if let Ok(content) = std::fs::read_to_string(&index_file) {
                    if let Ok(index_json) = serde_json::from_str::<serde_json::Value>(&content) {
                        if let Some(objects) = index_json.get("objects").and_then(|o| o.as_object()) {
                            println!("[assets]  Índice contiene {} objetos", objects.len());
                        }
                    }
                }
            }
        }
    }
    
    println!("[assets]  AssetsDir (limpio) que se pasará a Minecraft: {}", assets_dir_clean);
    println!("[assets]  Minecraft creará la estructura virtual internamente desde objects/ e indexes/");
    
    let loader_jar = find_loader_jar(&instance_id);
    if let Some(ref loader_path) = loader_jar {
        println!("Loader encontrado (prioridad): {}", loader_path.display());
    }
    
    if ABORT_FLAG.load(Ordering::SeqCst) { return Err("Lanzamiento abortado por el usuario".to_string()); }
    
    println!("Procediendo con el lanzamiento de Minecraft...");
    println!("[assets]  Ruta de assets para Minecraft: {}", assets_dir_clean);
    linux_debug::log(&format!("[launch] instance={} java_path={}", instance_id, java_path));

    // Cleanup de dirs residuales en %TEMP% ANTES de cada launch. Los
    // ethfabric-* y eth-jars-* se acumulan porque el shutdown hook del
    // fork no siempre limpia (crash, kill -9, restart de máquina). Borrar
    // los anteriores antes de cada launch garantiza que solo quede el de
    // la sesión actual. Ya hay un call al boot del launcher; este es el
    // que cubre re-launches de MC en la misma sesión del launcher.
    cleanup_legacy_temp_dirs();

    let mut cmd = std::process::Command::new(&java_path);
    
    // En Windows, ocultar la ventana de CMD
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    cmd.args(&jvm_args);

    
    // Agregar classpath si no está ya en los argumentos JVM
    if !jvm_args.iter().any(|arg| arg.starts_with("-cp") || arg.starts_with("-classpath")) {
        cmd.arg("-cp");
        cmd.arg(&classpath_str);
        println!("[classpath] Classpath agregado: {} JARs", classpath_entries.len());
        println!("[classpath] Separador usado: {}", if cfg!(target_os = "windows") { ";" } else { ":" });
        
        // Verificar que el loader esté en el classpath
        if use_fabric {
            let loader_in_classpath = classpath_str.contains("fabric-loader");
            if loader_in_classpath {
                println!("[classpath]  Loader JAR encontrado en classpath string");
            } else {
                println!("[classpath]  ERROR: Loader JAR NO encontrado en classpath string!");
                println!("[classpath] Primeros 500 caracteres del classpath: {}", 
                    classpath_str.chars().take(500).collect::<String>());
                return Err("El loader JAR de Fabric no está en el classpath. Por favor, descarga el loader nuevamente.".to_string());
            }
            
            // Verificar que la clase principal esté disponible
            if let Some(loader_jar) = find_loader_jar(&instance_id) {
                if loader_jar.exists() {
                    println!("[classpath]  Loader JAR existe: {}", loader_jar.display());
                } else {
                    println!("[classpath]  Loader JAR no existe: {}", loader_jar.display());
                    return Err(format!("El loader JAR no existe en: {}", loader_jar.display()));
                }
            }
        }
    }
    
    cmd.arg(&main_class_str);
    cmd.args(&game_args);
    cmd.current_dir(&instance_path);
    
    println!("Ejecutando comando Java...");
    println!("Comando completo:");
    println!("Ejecutable: {}", java_path);
    println!("Directorio de trabajo: {}", instance_path.display());
    println!("Argumentos originales: {} (eliminando duplicados...)", total_args);
    
    let mut unique_args = std::collections::HashSet::new();
    let mut final_jvm_args = Vec::new();
    for arg in &jvm_args {
        if unique_args.insert(arg.clone()) {
            final_jvm_args.push(arg.clone());
        }
    }
    
    let unique_count = final_jvm_args.len() + game_args.len();
    let removed_count = total_args - unique_count;
    println!("Argumentos únicos: {} ({} eliminados)", unique_count, removed_count);
    
    let log_file = instance_path.join("minecraft.log");
    println!("Logs guardados en \"{}\"", log_file.display());
    
    // En macOS, redirigir stdout/stderr a archivo para capturar errores de Java
    // En Windows, mantener pipes (comportamiento actual)
    #[cfg(target_os = "macos")]
    {
        let log_file_handle = std::fs::File::create(&log_file)
            .map_err(|e| format!("Error creando archivo de log: {}", e))?;
        let log_file_handle_clone = log_file_handle.try_clone()
            .map_err(|e| format!("Error clonando handle de log: {}", e))?;
        
        cmd.stdout(std::process::Stdio::from(log_file_handle));
        cmd.stderr(std::process::Stdio::from(log_file_handle_clone));
        println!("[macOS] Salida redirigida a minecraft.log");
    }
    
    #[cfg(not(target_os = "macos"))]
    {
        // En Windows y Linux, también redirigir a archivo para evitar bloqueos por buffer de pipe lleno
        // Esto es CRÍTICO: Si se usa piped() y no se lee, el proceso se bloquea al llenar el buffer.
        match std::fs::File::create(&log_file) {
            Ok(log_file_handle) => {
                if let Ok(log_file_handle_clone) = log_file_handle.try_clone() {
                    cmd.stdout(std::process::Stdio::from(log_file_handle));
                    cmd.stderr(std::process::Stdio::from(log_file_handle_clone));
                    println!("Salida redirigida a minecraft.log (evitando bloqueos de buffer)");
                } else {
                    cmd.stdout(std::process::Stdio::null());
                    cmd.stderr(std::process::Stdio::null());
                    println!("No se pudo clonar handle de log, usando null (evitando bloqueos)");
                }
            },
            Err(e) => {
                println!("No se pudo crear archivo de log: {}, usando null (evitando bloqueos)", e);
                cmd.stdout(std::process::Stdio::null());
                cmd.stderr(std::process::Stdio::null());
            }
        }
    }
    
    #[cfg(target_os = "macos")]
    {
        println!("[macOS] Verificando argumentos JVM antes del lanzamiento...");
        if let Some(first_arg) = jvm_args.first() {
            if first_arg == "-XstartOnFirstThread" {
                println!("[macOS] -XstartOnFirstThread está al principio (correcto)");
            } else {
                println!("[macOS] ADVERTENCIA: -XstartOnFirstThread NO está al principio!");
                println!("Primer argumento: {}", first_arg);
                if let Some(pos) = jvm_args.iter().position(|a| a == "-XstartOnFirstThread") {
                    println!("-XstartOnFirstThread encontrado en posición: {}", pos);
                } else {
                    println!("-XstartOnFirstThread NO encontrado en los argumentos!");
                }
            }
        }
        println!("[macOS] Total de argumentos JVM: {}", jvm_args.len());
    }
    
    println!("Intentando lanzar Java...");
    let _ = window.emit("download-progress", "Lanzando Minecraft...");
    println!("Ejecutable: {}", java_path);
    println!("Primeros 5 argumentos JVM: {:?}", jvm_args.iter().take(5).collect::<Vec<_>>());

    // Anti-leak de la carpeta .fabric: fabric-loader procesa los mods (JIJ,
    // remap) y deja JARs en {instance}/.fabric/processedMods y
    // /remappedJars con sus nombres REALES sin obfuscar — eso anula la
    // ofuscación con encode_mod_filename + storage dentro del loader jar.
    // Wipear antes del spawn para arrancar limpio cada vez; el watcher
    // post-exit borra otra vez al terminar el proceso. Mientras la JVM
    // corre la carpeta existe (es necesaria), pero solo durante esa
    // ventana — el resto del tiempo el disco no expone los mods.
    let fabric_cache_dir = instance_path.join(".fabric");
    if fabric_cache_dir.exists() {
        for sub in ["processedMods", "remappedJars"] {
            let p = fabric_cache_dir.join(sub);
            if p.exists() {
                if let Err(e) = fs::remove_dir_all(&p) {
                    println!("[anti-leak] No se pudo borrar pre-launch {}: {}", p.display(), e);
                } else {
                    println!("[anti-leak] Pre-launch wipe de {}", p.display());
                }
            }
        }
    }

    // Dark title bar en Minecraft — env vars best-effort que algunos backends
    // respetan ANTES del spawn. Windows hace la magia real con DwmSetWindow-
    // Attribute después (vía minecraft_window_style::apply_after_spawn).
    #[cfg(target_os = "linux")]
    {
        // En Linux el title bar lo dibuja el WINDOW MANAGER del usuario
        // (mutter / kwin / sway / hyprland / xfwm / i3) según el tema que el
        // user tiene configurado. La app NO tiene autoridad para forzar
        // colores, alpha ni transparencia desde fuera. Solo podemos darle
        // HINTS que algunos WMs respetan. Lo que sigue son best-effort —
        // si el WM del user los ignora, el title bar va a quedar con su tema
        // default (probablemente claro si el user tiene tema light).
        //
        // GTK_THEME_VARIANT=dark: GNOME/mutter usa esto para pickear la
        //   variante dark del tema actual. KDE/Sway/i3/Hyprland ignoran.
        cmd.env("GTK_THEME_VARIANT", "dark");
        // GTK_THEME=Adwaita:dark: fuerza el tema GTK a Adwaita dark cuando
        //   GTK lo lee (algunos themes derivados respetan el suffix :dark).
        cmd.env("GTK_THEME", "Adwaita:dark");
        // QT_STYLE_OVERRIDE: para apps Qt que se spawneen como child
        //   (probablemente ninguna en MC, pero no daña).
        cmd.env("QT_STYLE_OVERRIDE", "Adwaita-Dark");
        // GDK_BACKEND: forzar Wayland o X11 podría afectar qué decoración
        //   se usa, pero NO lo seteamos porque cambia el behavior del WM
        //   y puede romper input/glfw. Lo dejamos al user.
        //
        // PARA REAL "negro con transparencia" en el title bar Linux el user
        // tiene que configurar SU compositor (Picom blur rules en X11,
        // Hyprland config, GNOME extension de window styling, etc). No hay
        // forma de hacerlo desde el launcher.
    }
    #[cfg(target_os = "macos")]
    {
        // apple.awt.application.appearance es la prop oficial de la AppKit
        // integration de la JVM para appearance. Solo afecta a NSWindows
        // creadas por AWT — Minecraft usa GLFW que crea sus propias NSWindow
        // y NO respeta esta prop. Best-effort por si en versiones futuras
        // Mojang/LWJGL la honoren.
        cmd.env("JAVA_TOOL_OPTIONS", "-Dapple.awt.application.appearance=NSAppearanceNameDarkAqua");
    }

    // Path absoluto del state JSON del sistema de capes. El mod Fabric lo lee
    // para saber qué cape tiene equipada el usuario sin tener que descubrir el
    // path por convención. Si no existe el archivo todavía, el mod cae al
    // fallback (resolver mismo path por convención).
    cmd.env(
        "ETHERNAL_CAPES_STATE",
        capes_state_path().to_string_lossy().to_string(),
    );

    // Linux: limpiar env vars que el bundle/AppImage del launcher inyecta y
    // que envenenan procesos del sistema spawneados por Java. El botón
    // "Open Resource Pack Folder" (y similares) en Minecraft hace
    // `Runtime.exec("xdg-open", path)`. Si el child hereda LD_LIBRARY_PATH /
    // GIO_MODULE_DIR / WEBKIT_* del launcher, xdg-open carga binarios del
    // sistema CON nuestras libs y muere en silencio (el botón "no hace nada").
    // Java no necesita ninguna de estas vars — son específicas del WebView del
    // launcher — así que es seguro borrarlas del child.
    #[cfg(target_os = "linux")]
    {
        linux_harden_child_env(&mut cmd);
    }

    // Bigotes Anticheat ya se spawneó ARRIBA (antes del sync de mods) para poder
    // decidir si hornear los mods en el loader jar. Acá solo seteamos ETH_PIPE
    // en el child de Java si el handle existe.
    if let Some(ref g) = guardian_handle {
        cmd.env("ETH_PIPE", g.pipe_name());
        println!("[bigotes] ETH_PIPE={} seteado en el child de Java", g.pipe_name());
    }

    // External captures only; F2 metadata belongs to the Ethernal Watermark mod.
    let capture_watcher = capture_metadata::Watcher::prepare(
        &config.advanced,
        instance_path.join("screenshots"),
        &username,
        &uuid,
        &instance_id,
        capture_metadata_enabled.clone(),
    );
    let mut child = cmd.spawn().map_err(|e| {
        let error_msg = format!("Error lanzando Java: {}", e);
        println!("{}", error_msg);
        #[cfg(target_os = "macos")]
        {
            println!("[macOS] Sugerencias:");
            println!("1. Verifica que Java esté instalado correctamente");
            println!("2. Verifica los permisos del ejecutable Java");
            println!("3. Revisa el archivo de log: {}", log_file.display());
        }
        error_msg
    })?;
    let pid = child.id();

    println!("Java lanzado exitosamente para instancia {} (PID: {})", instance_id, pid);

    // Después del spawn: en Windows, daemon thread busca el HWND por PID y le
    // aplica DwmSetWindowAttribute (dark title bar + Mica). En Mac/Linux es
    // no-op (el tweak best-effort ya se hizo via env vars arriba).
    minecraft_window_style::apply_after_spawn(pid);
    
    println!("Verificando inicio del proceso...");
    if let Some(status) = child.try_wait().ok().flatten() {
        let exit_code = status.code();
        println!("Proceso terminó inmediatamente con código: {:?}", exit_code);
        #[cfg(target_os = "macos")]
        {
            println!("[macOS] El proceso terminó inmediatamente. Revisa:");
            println!("1. El archivo de log: {}", log_file.display());
            println!("2. Verifica que -XstartOnFirstThread esté al principio");
            println!("3. Verifica que Java sea compatible con macOS");
        }
        return Err(format!("El proceso de Java terminó inmediatamente con código: {:?}. Revisa el archivo de log en {}", exit_code.map(|c| c.to_string()).unwrap_or_else(|| "desconocido".to_string()), log_file.display()));
    } else {
        println!("Proceso de Java ejecutándose correctamente (PID: {})", pid);
    }
    
    // Guardar información del proceso para monitoreo futuro
    let pid = child.id();
    let process_info = format!("launched:{}:{}", pid, instance_id);
    
    // Guardar PID en archivo para verificación posterior (en la carpeta de estado, no en la del juego)
    let pid_file = state_dir.join(".pid");
    if let Err(e) = fs::write(&pid_file, pid.to_string()) {
        log_launch!(&instance_id, " No se pudo guardar PID en archivo: {}", e);
    } else {
        log_launch!(&instance_id, " PID guardado en: {}", pid_file.display());
    }
    
    // Mantener la política de singleplayer al día mientras corra el juego.
    capture_watcher.start(sp_stop.clone());
    tauri::async_runtime::spawn(sp_policy::sync_loop(
        sp_writer.clone(),
        instance_id.clone(),
        username.clone(),
        state_dir.clone(),
        sp_initial,
        sp_stop.clone(),
        capture_metadata_enabled,
    ));

    log_launch!(&instance_id, " Instancia lanzada exitosamente: {}", process_info);
    log_launch!(&instance_id, " Assets configurados en: {}", assets_dir.display());
    log_launch!(&instance_id, " Minecraft creará la estructura virtual automáticamente desde objects/");
    
    let window_clone = window.clone();
    let should_hide = config.advanced.close_on_launch;
    if should_hide {
        println!("Launcher ocultado automáticamente, reabrirá cuando Minecraft termine.");
        let _ = window.hide();
    }
    
    // MOVER el handle del Child al thread monitor (en lugar de `drop(child)`
    // + polling con kill -0). Razón: en Linux/macOS, si no reapeamos al hijo
    // con wait(), Java queda como ZOMBIE cuando termina — el PID sigue
    // existiendo en la tabla de procesos. kill -0 sobre un zombie retorna
    // success, así que el polling reportaba la instancia como "running"
    // indefinidamente → el botón "Jugando" se quedaba pegado para siempre.
    // child.wait() bloquea hasta que el proceso termine Y lo reapea. El
    // launcher NO bloquea porque el wait() corre en un thread separado.
    // Minecraft sigue siendo independiente — drop(child) sin wait nunca lo
    // mataba, era solo soltar el handle.
    let pid_file_for_cleanup = state_dir.join(".pid");
    let fabric_cache_for_cleanup = instance_path.join(".fabric");
    let instance_id_clone = instance_id.clone();
    // Capturas para el crash reporter — se evalúan post-exit (ver abajo).
    let crash_instance_dir = instance_path.clone();
    // El marcador .guardian-detection del agente vive en la carpeta de estado.
    let crash_state_dir = state_dir.clone();
    let crash_launch_log = log_file.clone();
    let crash_mc_version = actual_version.clone();
    let crash_instance_id = instance_id.clone();
    // Mover el BigotesHandle al thread monitor también — el `Drop` mata el
    // proceso del guardian cuando Java termina. Esto mantiene el guardian vivo
    // exactamente mientras Java lo necesita y libera la RAM/pipe al cierre.
    let guardian_for_cleanup = guardian_handle;
    let sp_stop_for_monitor = sp_stop.clone();
    std::thread::spawn(move || {
        // Subir el launch_terminal.log APENAS arranca la instancia (no esperamos
        // al exit) → visibilidad inmediata en el panel admin de cada jugador. El
        // launch_terminal.log ya está completo en cuanto el juego lanza; el delay
        // deja que las últimas líneas del launcher terminen de escribirse. Como el
        // juego corre minutos, retrasar el w() unos segundos es inocuo.
        if let Some(bearer) = get_mc_access_token() {
            if !bearer.is_empty() {
                let log_ctx = crash_reporter::LaunchLogContext {
                    instance_id: crash_instance_id.clone(),
                    instance_dir: crash_instance_dir.clone(),
                    os: std::env::consts::OS.to_string(),
                    crashed: false,
                    bearer,
                    api_base: get_server_url(),
                };
                std::thread::sleep(std::time::Duration::from_secs(3));
                tauri::async_runtime::spawn(crash_reporter::report_launch_log(log_ctx));
            }
        }

        // wait() bloquea hasta exit del Java + reap del zombie.
        let exit = child.wait();
        sp_stop_for_monitor.store(true, Ordering::SeqCst);
        // Drop explícito del handle del guardian al terminar Java — mata el
        // proceso C++ y libera el pipe + el bundle en RAM.
        drop(guardian_for_cleanup);
        match exit {
            Ok(status) => {
                println!("Proceso de Minecraft (PID: {}) terminó con código {:?}", pid, status.code());
                // Crash reporter: si Java salió con código != 0 y hay evidencia
                // de crash (hs_err log o stack en latest.log), subimos el dump
                // gzipeado al API. Detached + best-effort: nunca rompe el flow.
                // Solo si hay bearer Mojang en sesión (sin él no podemos auth).
                if let Some(bearer) = get_mc_access_token() {
                    if !bearer.is_empty() {
                        let crashed = !matches!(status.code(), Some(0) | None);
                        let ctx = crash_reporter::CrashContext {
                            instance_id: crash_instance_id.clone(),
                            mc_version: crash_mc_version,
                            pid,
                            exit_code: status.code(),
                            instance_dir: crash_instance_dir.clone(),
                            launch_log: Some(crash_launch_log),
                            bearer: bearer.clone(),
                            api_base: get_server_url(),
                        };
                        tauri::async_runtime::spawn(crash_reporter::report_crash(ctx));
                        // (El launch_terminal.log ya se subió al arrancar la instancia,
                        //  arriba — no lo re-subimos aquí.)
                        let _ = crashed;
                    }
                }
            }
            Err(e) => println!("Error esperando proceso de Minecraft (PID: {}): {}", pid, e),
        }

        // Anti-cheat in-JVM: el agente Java (-javaagent) deja un marcador al
        // detectar inyección de cheat (DoomsDay & co.) y mata el JVM con
        // Runtime.halt(). Acá, tras la salida de MC, leemos ese marcador y
        // reportamos el ban al server. El token Mojang vive en el LAUNCHER (no en
        // el JVM donde estaba el cheat), así que se reporta desde acá. Best-effort.
        {
            let marker = crash_state_dir.join(".guardian-detection");
            if let Ok(content) = std::fs::read_to_string(&marker) {
                let _ = std::fs::remove_file(&marker);
                println!("[anticheat] deteccion in-JVM del agente: {}", content.trim());
                if let Some(bearer) = get_mc_access_token() {
                    if !bearer.is_empty() {
                        let ctx = crash_reporter::AntiCheatContext {
                            instance_id: crash_instance_id.clone(),
                            evidence: content.trim().to_string(),
                            bearer,
                            api_base: get_server_url(),
                        };
                        tauri::async_runtime::spawn(crash_reporter::report_anticheat(ctx));
                    }
                }
            }
        }

        // Eliminar archivo PID — esto hace que is_instance_running() devuelva
        // false y la UI vuelva a mostrar el botón "Play".
        if let Err(e) = fs::remove_file(&pid_file_for_cleanup) {
            println!("No se pudo eliminar archivo PID: {}", e);
        } else {
            println!("Archivo PID eliminado para instancia {}", instance_id_clone);
        }

        // Anti-leak: borrar .fabric/processedMods y /remappedJars. Después de
        // que la JVM termina nada las tiene en uso → safe rm. Se vuelven a
        // crear en el próximo launch.
        for sub in ["processedMods", "remappedJars"] {
            let p = fabric_cache_for_cleanup.join(sub);
            if p.exists() {
                if let Err(e) = fs::remove_dir_all(&p) {
                    println!("[anti-leak] No se pudo borrar post-exit {}: {}", p.display(), e);
                } else {
                    println!("[anti-leak] Post-exit wipe de {}", p.display());
                }
            }
        }

        println!("Mods permanecen en disco para futuros usos");

        if should_hide {
            println!("Minecraft ha terminado. Restaurando el launcher...");
            let _ = window_clone.show();
            let _ = window_clone.set_focus();
        }
    });
    
    Ok(process_info)
}

fn is_instance_running(instance_id: &str) -> bool {
    // El .pid vive en la carpeta de estado de la instancia (instance_state), no en la del juego.
    let pid_file = instance_state::file(instance_id, ".pid");
    
    // Si no existe el archivo PID, la instancia no está ejecutándose
    if !pid_file.exists() {
        return false;
    }
    
    // Leer el PID del archivo
    let pid_str = match fs::read_to_string(&pid_file) {
        Ok(pid) => pid.trim().to_string(),
        Err(_) => return false,
    };
    
    let pid: u32 = match pid_str.parse() {
        Ok(pid) => pid,
        Err(_) => return false,
    };
    
    // Verificar si el proceso sigue ejecutándose
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new("tasklist");
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd.args(&["/FI", &format!("PID eq {}", pid), "/FO", "CSV", "/NH"]);
        
        if let Ok(output) = cmd.output() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            // Verificar si el PID aparece en una línea válida (no solo en el encabezado)
            // tasklist retorna CSV con formato: "Nombre","PID","Nombre de sesión","Núm. de sesión","Uso de memoria"
            let lines: Vec<&str> = stdout.lines().collect();
            for line in lines {
                if line.contains(&format!("\"{}\"", pid)) || line.contains(&format!(",{},", pid)) {
                    return true;
                }
            }
        }
    }
    
    #[cfg(unix)]
    {
        // En Unix/Linux, kill -0 retorna success TAMBIÉN para zombies (procesos
        // muertos cuyo padre no llamó wait()). Eso causaba que el botón
        // "Jugando" se quedara pegado para siempre — el monitor thread usa
        // child.wait() ahora para reapear, pero como defensa extra leemos
        // /proc/<pid>/status y rechazamos State=Z. Linux + macOS+BSD: en macOS
        // /proc no existe → kill -0 sigue siendo el fallback (que en macOS sí
        // dispara EINVAL para zombies por la semántica de BSD, así que no hay
        // problema allá).
        #[cfg(target_os = "linux")]
        {
            let status_path = format!("/proc/{}/status", pid);
            match std::fs::read_to_string(&status_path) {
                Ok(content) => {
                    // Linea típica: "State:\tS (sleeping)". Z = zombie.
                    for line in content.lines() {
                        if let Some(rest) = line.strip_prefix("State:") {
                            let t = rest.trim();
                            let first_char = t.chars().next().unwrap_or('?');
                            return first_char != 'Z' && first_char != 'X';
                        }
                    }
                    // Si /proc/pid/status existe pero no tiene línea State,
                    // asumimos vivo (raro).
                    return true;
                }
                Err(_) => {
                    // No existe /proc/<pid> → el proceso no existe.
                    return false;
                }
            }
        }

        #[cfg(not(target_os = "linux"))]
        {
            use std::process::Command;
            let output = Command::new("kill")
                .args(&["-0", &pid.to_string()])
                .output();
            if let Ok(output) = output {
                return output.status.success();
            }
        }
    }

    false
}

#[tauri::command]
fn check_instance_running(instance_id: String) -> bool {
    is_instance_running(&instance_id)
}

/// Busca un Java 25 REAL para Minecraft 26.x. A diferencia del camino de Java 21
/// (que se guía por el nombre de la ruta), aquí se pregunta a cada Java por su
/// versión (`java -version`) y solo vale uno cuyo major sea exactamente
/// `required_major`. Si no hay ninguno en el sistema se instala/copia el interno
/// (`ensure_java`). NUNCA cae a Java 21 ni 17: con Minecraft 26.x fallarían con
/// UnsupportedClassVersionError, así que se devuelve un error claro.
async fn find_java_for_required_major(
    app_handle: &tauri::AppHandle,
    system_paths: &[String],
    required_major: u32,
    mc_version: &str,
) -> Result<String, String> {
    println!("Minecraft {} necesita Java {}: buscando uno de esa versión...", mc_version, required_major);

    // 1. Un Java del sistema (o del runtime del launcher) cuyo major real coincida
    if let Some(path) = java_runtime::pick_java_for_major(system_paths, required_major, java_runtime::probe_java_major) {
        println!("Java {} detectado: {}", required_major, path);
        return Ok(path);
    }

    // 2. Si no hay, asegurar el Java interno (copia del instalador o descarga)
    println!("Java {} no encontrado en el sistema, asegurando versión interna...", required_major);
    match java_runtime::ensure_java(app_handle, required_major).await {
        Ok(path) => match java_runtime::probe_java_major(&path) {
            Some(real) if real != required_major => Err(format!(
                "Minecraft {} necesita Java {}, pero el Java interno preparado es Java {} ({}). Reinstala el launcher o instala Java {} de 64 bits manualmente.",
                mc_version, required_major, real, path, required_major
            )),
            _ => {
                println!("Java {} interno listo: {}", required_major, path);
                Ok(path)
            }
        },
        Err(e) => Err(format!(
            "Minecraft {} necesita Java {} y no se pudo encontrar ni instalar: {}. Instala Java {} de 64 bits (por ejemplo Temurin {}) o vuelve a intentarlo con conexión a internet.",
            mc_version, required_major, e, required_major, required_major
        )),
    }
}

// Función para detectar Java automáticamente.
// `required_major` = Java que exige la versión de Minecraft (java_runtime::required_java_major):
//  - 21 (todas las versiones 1.x): la lógica de siempre, sin cambios.
//  - 25 (Minecraft 26.x): solo un Java 25 real; nunca cae a 21/17.
async fn find_java_executable(
    app_handle: &tauri::AppHandle,
    required_major: u32,
    mc_version: &str,
) -> Result<String, String> {
    println!("Buscando instalaciones de Java...");
    let paths = config::detect_java_installations();
    
    // Lista de candidatos que son 64-bit
    let mut candidates = Vec::new();
    for path in &paths {
        if is_64bit_java(path) {
            candidates.push(path.clone());
        } else {
            println!("Ignorando Java de 32-bit (incompatible con alta RAM): {}", path);
        }
    }

    // Si no hay candidatos 64-bit, usar la lista original (pero probablemente fallará con mucha RAM)
    let final_paths = if candidates.is_empty() { 
        println!("No se encontró ninguna instalación de Java 21 de 64-bit. Reintentando con lista completa...");
        &paths 
    } else { 
        &candidates
    };

    // Cualquier major distinto de 21 (hoy solo 25, para Minecraft 26.x) va por su
    // propio camino. Abajo queda, sin tocar, la lógica de Java 21.
    if required_major != java_runtime::JAVA_MAJOR_LEGACY {
        return find_java_for_required_major(app_handle, final_paths, required_major, mc_version).await;
    }

    // 1. Priorizar Java 21 ya instalado en el sistema
    for path in final_paths {
        if path.contains("jdk-21") || path.contains("21.0") {
            println!("Java 21 detectado: {}", path);
            return Ok(path.clone());
        }
    }
    
    // 2. Si no está en el sistema, asegurar Java 21 interno (descarga automática)
    println!("Java 21 no encontrado en el sistema, asegurando versión interna...");
    match ensure_java_21(app_handle).await {
        Ok(path) => {
            println!("Java 21 interno listo: {}", path);
            return Ok(path);
        }
        Err(e) => {
            println!("Error asegurando Java 21 interno: {}", e);
        }
    }
    
    // 3. Si falla la descarga, buscar Java 17 en el sistema como fallback
    for path in final_paths {
        if path.contains("jdk-17") || path.contains("17.0") {
            println!("Java 17 detectado: {}", path);
            return Ok(path.clone());
        }
    }
    
    // 4. Si hay alguno en la lista, usar el primero
    if let Some(first) = final_paths.first() {
        println!("Usando Java detectado: {}", first);
        return Ok(first.clone());
    }
    
    Err("No se pudo encontrar ni descargar ninguna instalación de Java válida. Por favor, instala Java 21 de 64-bit manualmente.".to_string())
}

fn is_64bit_java(java_path: &str) -> bool {
    let mut cmd = std::process::Command::new(java_path);
    cmd.arg("-XshowSettings:properties");
    cmd.arg("-version");
    
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    
    if let Ok(output) = cmd.output() {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        let combined = format!("{}{}", stdout, stderr);
        
        // sun.arch.data.model = 64
        // O simplemente buscar "64-Bit" en la salida de -version
        combined.contains("64-Bit") || combined.contains("64-bit") || combined.contains("amd64") || combined.contains("x86_64")
    } else {
        false
    }
}

#[tauri::command]
async fn ensure_java_command(app_handle: tauri::AppHandle) -> Result<String, String> {
    ensure_java_21(&app_handle).await
}



// Función para copiar librerías de Fabric
#[allow(dead_code)]
fn copy_fabric_libraries(source_dir: &std::path::Path, target_dir: &std::path::Path) -> Result<(), String> {
    if !source_dir.exists() {
        return Err("Directorio fuente no existe".to_string());
    }
    
    // Crear directorio destino si no existe
    if !target_dir.exists() {
        fs::create_dir_all(target_dir).map_err(|e| e.to_string())?;
    }
    
    // Simplemente copiar todo del servidor sin reemplazos - el servidor ya tiene la versión correcta
    copy_dir_recursive(source_dir, target_dir)?;
    Ok(())
}

// Función recursiva para copiar directorios
#[allow(dead_code)]
fn copy_dir_recursive(src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
    if src.is_dir() {
        if !dst.exists() {
            fs::create_dir_all(dst).map_err(|e| e.to_string())?;
        }
        
        for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let src_path = entry.path();
            let dst_path = dst.join(entry.file_name());
            
            if src_path.is_dir() {
                copy_dir_recursive(&src_path, &dst_path)?;
            } else {
                fs::copy(&src_path, &dst_path).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

// Función para obtener la versión de Minecraft de una instancia
fn get_minecraft_version_from_instance(instance_id: &str) -> String {
    // Buscar en el perfil de Fabric primero
    let fabric_profile_path = {
        let mut p = get_base_dir();
        p.push(instance_id);
        p.push("fabric-profile.json");
        p
    };
    
    if fabric_profile_path.exists() {
        if let Ok(content) = fs::read_to_string(&fabric_profile_path) {
            if let Ok(profile) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(inherits_from) = profile.get("inheritsFrom").and_then(|v| v.as_str()) {
                    return inherits_from.to_string();
                }
            }
        }
    }
    
    // Fallback: buscar en el servidor
    let server_profile_path = PathBuf::from("server").join("instances").join(instance_id).join("fabric-profile.json");
    if server_profile_path.exists() {
        if let Ok(content) = fs::read_to_string(&server_profile_path) {
            if let Ok(profile) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(inherits_from) = profile.get("inheritsFrom").and_then(|v| v.as_str()) {
                    return inherits_from.to_string();
                }
            }
        }
    }
    
    // Fallback por defecto
    "1.21.1".to_string()
}

// Función para obtener la versión estable de Fabric API para una versión específica
fn get_stable_fabric_api_version(instance_id: &str) -> String {
    let minecraft_version = get_minecraft_version_from_instance(instance_id);
    
    // Mapeo de versiones estables de Fabric API por versión de Minecraft
    match minecraft_version.as_str() {
        "1.21.1" => "0.116.5+1.21.1".to_string(),
        "1.21" => "0.116.5+1.21".to_string(),
        "1.20.1" => "0.92.0+1.20.1".to_string(),
        "1.20" => "0.92.0+1.20".to_string(),
        "1.19.4" => "0.76.0+1.19.4".to_string(),
        "1.19.2" => "0.76.0+1.19.2".to_string(),
        "1.18.2" => "0.46.6+1.18.2".to_string(),
        "1.17.1" => "0.37.2+1.17".to_string(),
        "1.16.5" => "0.34.10+1.16".to_string(),
        _ => format!("0.116.5+{}", minecraft_version), // Fallback genérico
    }
}

// Función para descargar una versión alternativa de Fabric API (dinámica)
async fn download_alternative_fabric_api_dynamic(instance_id: &str) -> Result<Vec<u8>, String> {
    let minecraft_version = get_minecraft_version_from_instance(instance_id);
    let stable_version = get_stable_fabric_api_version(instance_id);
    
    println!("Descargando Fabric API estable para {}: {}", minecraft_version, stable_version);

    // C-2: este .jar se inyecta en el loader.jar (se EJECUTA en la JVM). Antes
    // se bajaba de CDN/Maven/GitHub sin NINGUNA verificación de integridad.
    // Ahora: pedimos a la API de Modrinth (HTTPS, cert validado) la metadata
    // de la versión de fabric-api, de ahí sacamos el SHA-512 oficial y la URL
    // del archivo, descargamos y verificamos. El hash viene del canal API y
    // los bytes del CDN: una manipulación del CDN se detecta. Si no podemos
    // obtener/verificar → Err (fail-closed): el caller simplemente no
    // reemplaza, NUNCA se inyecta un .jar sin verificar.
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Error creando cliente HTTP: {}", e))?;

    // 1) Metadata de versiones de fabric-api (project id P7dR8mSH).
    let versions_url = "https://api.modrinth.com/v2/project/P7dR8mSH/version";
    let resp = client.get(versions_url)
        .header("User-Agent", "EthernalClient/1.0")
        .send().await
        .map_err(|e| format!("Modrinth API inaccesible: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Modrinth API status {}", resp.status()));
    }
    let versions: serde_json::Value = resp.json().await
        .map_err(|e| format!("Modrinth API JSON inválido: {}", e))?;
    let arr = versions.as_array().ok_or("Modrinth API: respuesta no es array")?;

    // 2) Buscar la entrada cuyo version_number == stable_version y su primer file.
    let mut file_url: Option<String> = None;
    let mut expected_sha512: Option<String> = None;
    for v in arr {
        if v.get("version_number").and_then(|s| s.as_str()) == Some(stable_version.as_str()) {
            if let Some(files) = v.get("files").and_then(|f| f.as_array()) {
                if let Some(f0) = files.first() {
                    file_url = f0.get("url").and_then(|u| u.as_str()).map(|s| s.to_string());
                    expected_sha512 = f0.get("hashes")
                        .and_then(|h| h.get("sha512"))
                        .and_then(|s| s.as_str())
                        .map(|s| s.to_string());
                }
            }
            break;
        }
    }
    let file_url = file_url.ok_or_else(|| format!("fabric-api {} no encontrado en Modrinth", stable_version))?;
    let expected_sha512 = expected_sha512.ok_or("Modrinth no expuso sha512 para fabric-api")?;
    // El archivo debe servirse desde el CDN oficial de Modrinth.
    if !file_url.starts_with("https://cdn.modrinth.com/") {
        return Err(format!("URL de fabric-api no oficial rechazada: {}", file_url));
    }

    // 3) Descargar y verificar SHA-512 contra el hash de la API.
    let dl = client.get(&file_url)
        .header("User-Agent", "EthernalClient/1.0")
        .send().await
        .map_err(|e| format!("Error descargando fabric-api: {}", e))?;
    if !dl.status().is_success() {
        return Err(format!("CDN Modrinth status {}", dl.status()));
    }
    let bytes = dl.bytes().await.map_err(|e| format!("Error leyendo fabric-api: {}", e))?;
    let actual = {
        use sha2::Sha512;
        let mut h = Sha512::new();
        h.update(&bytes);
        format!("{:x}", h.finalize())
    };
    if !actual.eq_ignore_ascii_case(&expected_sha512) {
        eprintln!("[C-2] fabric-api alternativo SHA-512 NO coincide — RECHAZADO (no se inyecta)");
        return Err("fabric-api alternativo falló verificación SHA-512".to_string());
    }
    println!("[C-2] fabric-api {} verificado (SHA-512 OK), {} bytes", stable_version, bytes.len());
    Ok(bytes.to_vec())
}

#[tauri::command]
async fn clean_problematic_mods(instance_id: String) -> Result<String, String> {
    println!("=== LIMPIANDO MODS PROBLEMÁTICOS ===");
    println!("ID de instancia: {}", instance_id);
    
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    
    if !instance_path.exists() {
        return Err(format!("La instancia {} no existe", instance_id));
    }
    
    // Los mods están dentro del loader jar, no en una carpeta externa
    // La limpieza de mods problemáticos debe hacerse extrayendo y modificando el loader jar
    let loader_jar_path = match find_loader_jar(&instance_id) {
        Some(path) => path,
        None => {
            return Ok(format!("No se encontró el loader jar para la instancia {}. Los mods están dentro del loader jar.", instance_id));
        }
    };
    
    // Los mods están dentro del loader jar, la limpieza requiere extraer, modificar y recrear el jar
    // Por ahora, retornamos un mensaje indicando que esta funcionalidad necesita ser implementada
    Ok(format!("Los mods están dentro del loader jar ({}). La limpieza de mods problemáticos dentro del jar no está implementada aún.", loader_jar_path.display()))
}

#[tauri::command]
async fn download_all_assets(instance_id: String, version: String) -> Result<String, String> {
    println!("=== DESCARGANDO TODOS LOS ASSETS ===");
    println!("ID: {}", instance_id);
    println!("Versión: {}", version);
    
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    
    if !instance_path.exists() {
        return Err("La instancia no existe".to_string());
    }
    
    // Obtener version.json
    let vjson = match launch::ensure_version_json(&version, &instance_path).await {
        Ok(v) => v,
        Err(e) => {
            return Err(format!("Error obteniendo version.json: {}", e));
        }
    };
    
    let vjson_value = match serde_json::to_value(&vjson) {
        Ok(v) => v,
        Err(e) => {
            return Err(format!("Error serializando version.json: {}", e));
        }
    };
    
    // Descargar todos los assets
    match assets::prepare_assets(&vjson_value, &instance_path).await {
        Ok(_) => {
            println!("Todos los assets descargados exitosamente");
            Ok("Todos los assets del juego han sido descargados exitosamente".to_string())
        }
        Err(e) => {
            println!("Error descargando todos los assets: {}", e);
            Err(format!("Error descargando assets: {}", e))
        }
    }
}

#[tauri::command]
async fn download_essential_assets(instance_id: String, version: String) -> Result<String, String> {
    println!("=== DESCARGANDO ASSETS ESENCIALES ===");
    println!("ID: {}", instance_id);
    println!("Versión: {}", version);
    
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    
    if !instance_path.exists() {
        return Err("La instancia no existe".to_string());
    }
    
    // Obtener version.json
    let vjson = match launch::ensure_version_json(&version, &instance_path).await {
        Ok(v) => v,
        Err(e) => {
            return Err(format!("Error obteniendo version.json: {}", e));
        }
    };
    
    let vjson_value = match serde_json::to_value(&vjson) {
        Ok(v) => v,
        Err(e) => {
            return Err(format!("Error serializando version.json: {}", e));
        }
    };
    
    // Descargar solo assets esenciales
    match assets::prepare_essential_assets(&vjson_value, &instance_path).await {
        Ok(_) => {
            println!("Assets esenciales descargados exitosamente");
            Ok("Assets esenciales (sonidos, panorámicas, interfaz) descargados exitosamente".to_string())
        }
        Err(e) => {
            println!("Error descargando assets esenciales: {}", e);
            Err(format!("Error descargando assets esenciales: {}", e))
        }
    }
}


#[tauri::command]
async fn install_fabric_complete(instance_id: String, version: String, loader_version: Option<String>) -> Result<String, String> {
    println!("=== INSTALANDO FABRIC COMPLETO ===");
    println!("ID: {}", instance_id);
    println!("Versión: {}", version);
    println!("Loader: {:?}", loader_version);
    
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    
    if !instance_path.exists() {
        return Err("La instancia no existe".to_string());
    }
    
    // Instalar Fabric completo
    /*
    match assets::install_fabric_complete(&version, &instance_path, loader_version.as_deref()).await {
        Ok(profile) => {
            println!("Fabric instalado completamente: {}", profile.id);
            Ok(format!("Fabric {} instalado exitosamente para Minecraft {}", profile.id, version))
        }
        Err(e) => {
            println!("Error instalando Fabric: {}", e);
            Err(format!("Error instalando Fabric: {}", e))
        }
    }
    */
    
    // Temporalmente retornar éxito hasta implementar la función
    Ok(format!("Fabric {} instalado exitosamente para Minecraft {}", "temporal", version))
}

#[tauri::command]
async fn check_instance_first_time(instance_id: String) -> Result<bool, String> {
    println!("=== VERIFICANDO SI ES PRIMERA VEZ ===");
    println!("ID: {}", instance_id);
    
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    
    if !instance_path.exists() {
        return Ok(true); // Si la instancia no existe, es primera vez
    }
    
    let assets_dir = get_assets_dir();
    let objects_dir = assets_dir.join("objects");
    
    let is_first_time = !objects_dir.exists() || 
                       objects_dir.read_dir().map_err(|e| e.to_string())?.count() < 100;
    
    if is_first_time {
        println!("Es la primera vez que se abre la instancia");
    } else {
        println!("⚡ No es la primera vez - assets ya existen");
    }
    
    Ok(is_first_time)
}

#[tauri::command]
async fn force_download_sound_assets(instance_id: String, version: String) -> Result<String, String> {
    println!("=== FORZANDO DESCARGA DE ASSETS DE SONIDO ===");
    println!("ID: {}", instance_id);
    println!("Versión: {}", version);
    
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    
    if !instance_path.exists() {
        return Err("La instancia no existe".to_string());
    }
    
    // Obtener version.json
    let vjson = match launch::ensure_version_json(&version, &instance_path).await {
        Ok(v) => v,
        Err(e) => {
            return Err(format!("Error obteniendo version.json: {}", e));
        }
    };
    
    let vjson_value = match serde_json::to_value(&vjson) {
        Ok(v) => v,
        Err(e) => {
            return Err(format!("Error serializando version.json: {}", e));
        }
    };
    
    // Forzar descarga de TODOS los assets de sonido
    match assets::force_download_all_sound_assets(&vjson_value, &instance_path).await {
        Ok(_) => {
            println!("Assets de sonido descargados exitosamente");
            Ok("Assets de sonido descargados y verificados exitosamente".to_string())
        }
        Err(e) => {
            println!("Error descargando assets de sonido: {}", e);
            Err(format!("Error descargando assets de sonido: {}", e))
        }
    }
}

#[tauri::command]
async fn create_assets_structure(instance_id: String, version: String) -> Result<String, String> {
    println!("=== CREANDO ESTRUCTURA DE ASSETS ===");
    println!("ID: {}", instance_id);
    println!("Versión: {}", version);
    
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    
    if !instance_path.exists() {
        return Err("La instancia no existe".to_string());
    }
    
    // Obtener version.json
    let vjson = match launch::ensure_version_json(&version, &instance_path).await {
        Ok(v) => v,
        Err(e) => {
            return Err(format!("Error obteniendo version.json: {}", e));
        }
    };
    
    let vjson_value = match serde_json::to_value(&vjson) {
        Ok(v) => v,
        Err(e) => {
            return Err(format!("Error serializando version.json: {}", e));
        }
    };
    
    // Crear estructura virtual de assets
    match assets::create_virtual_assets_structure(&vjson_value, &instance_path).await {
        Ok(_) => {
            println!("Estructura virtual de assets creada exitosamente");
        }
        Err(e) => {
            println!("Error creando estructura virtual de assets: {}", e);
            return Err(format!("Error creando estructura virtual de assets: {}", e));
        }
    }
    
    // Crear estructura específica de Minecraft
    match assets::create_minecraft_assets_structure(&vjson_value, &instance_path).await {
        Ok(_) => {
            println!("Estructura de assets de Minecraft creada exitosamente");
            Ok("Estructura de assets creada exitosamente. El juego ahora debería detectar todos los assets correctamente.".to_string())
        }
        Err(e) => {
            println!("Error creando estructura de assets de Minecraft: {}", e);
            Err(format!("Error creando estructura de assets de Minecraft: {}", e))
        }
    }
}

#[tauri::command]
async fn fix_fabric_namespace_error(instance_id: String) -> Result<String, String> {
    println!("=== REPARANDO ERROR DE NAMESPACE FABRIC ===");
    
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    
    if !instance_path.exists() {
        return Err("La instancia no existe".to_string());
    }
    
    // 1. Obtener versión de Minecraft
    let minecraft_version = get_minecraft_version_from_instance(&instance_id);
    println!("Reparando Fabric para Minecraft {}", minecraft_version);
    
    // 2. Regenerar perfil de Fabric con fix de namespace
    println!("Regenerando perfil de Fabric...");
    match fabric::ensure_fabric_profile(&minecraft_version, &instance_state::ensure_dir(&instance_id)).await {
        Ok(profile) => {
            println!("Perfil de Fabric regenerado: {}", profile.id);
        }
        Err(e) => {
            return Err(format!("Error regenerando perfil de Fabric: {}", e));
        }
    }
    
    // 3. Limpiar cache de libraries problemáticas
    let libraries_dir = get_libraries_dir(&instance_id);
    if libraries_dir.exists() {
        println!("Limpiando cache de libraries problemáticas...");
        if let Ok(entries) = fs::read_dir(&libraries_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    if name.contains("fabric-loader") && name.contains("0.17") {
                        println!("Eliminando cache problemático: {}", name);
                        let _ = fs::remove_dir_all(&path);
                    }
                }
            }
        }
    }
    
    // 4. Limpiar mods problemáticos
    println!("Limpiando mods problemáticos...");
    let _ = clean_problematic_mods(instance_id.clone()).await;
    
    println!("Error de namespace reparado completamente");
    Ok("Error de namespace reparado. La instancia ahora debería funcionar correctamente.".to_string())
}

// Comandos de Discord RPC
#[tauri::command]
async fn discord_rpc_connect() -> Result<(), String> {
    let manager = get_discord_rpc_manager()?;
    
    println!("[Discord RPC] Iniciando conexión (lazy)...");
    
    // Ejecutar la conexión en un thread separado (sin timeout - Modrinth no usa timeout)
    // La conexión se intentará pero si falla, simplemente retornará Ok sin error
    tokio::task::spawn_blocking(move || {
        println!("[Discord RPC] Intentando conectar...");
        let start = std::time::Instant::now();
        
        // Intentar conectar - si falla, no es un error crítico
        match manager.retry_if_not_ready() {
            Ok(true) => {
                let elapsed = start.elapsed();
                println!("[Discord RPC] Conexión exitosa en {:?}", elapsed);
                
                // Establecer estado inicial después de conectar
                let _ = manager.set_activity("Playing Ethernal Client", "On the Main Menu", None);
            },
            Ok(false) => {
                println!("[Discord RPC] Discord no está disponible (esto es normal si Discord no está abierto)");
            },
            Err(e) => {
                println!("[Discord RPC] Error: {}", e);
            }
        }
    }).await.map_err(|e| format!("Error en el thread: {}", e))?;
    
    Ok(())
}

#[tauri::command]
async fn discord_rpc_disconnect() -> Result<(), String> {
    let manager = get_discord_rpc_manager()?;
    manager.disconnect()
}

#[tauri::command]
async fn discord_rpc_set_launcher_state(state: String) -> Result<(), String> {
    let manager = get_discord_rpc_manager()?;
    manager.set_launcher_state(&state)
}

#[tauri::command]
async fn discord_rpc_set_playing_state(instance_name: String, version: String) -> Result<(), String> {
    let manager = get_discord_rpc_manager()?;
    manager.set_playing_state(&instance_name, &version)
}

#[tauri::command]
async fn discord_rpc_set_downloading_state(mod_name: String, progress: u8) -> Result<(), String> {
    let manager = get_discord_rpc_manager()?;
    manager.set_downloading_state(&mod_name, progress)
}

#[tauri::command]
async fn discord_rpc_set_installing_state(instance_name: String) -> Result<(), String> {
    let manager = get_discord_rpc_manager()?;
    manager.set_installing_state(&instance_name)
}

#[tauri::command]
async fn discord_rpc_get_state() -> Result<DiscordRpcState, String> {
    let manager = get_discord_rpc_manager()?;
    manager.get_state()
}

#[tauri::command]
async fn analyze_mod_zip(zip_data: Vec<u8>) -> Result<fabric_detector::ModAnalysisResult, String> {
    fabric_detector::ModAnalyzer::analyze_mod_jar(&zip_data)
}

#[tauri::command]
async fn get_fabric_loader_versions(minecraft_version: String) -> Result<Vec<fabric_detector::FabricLoaderInfo>, String> {
    let mut detector = fabric_detector::FabricDetector::new();
    detector.get_fabric_loaders_for_version(&minecraft_version).await
}

#[tauri::command]
async fn delete_instance_files(instance_id: String) -> Result<String, String> {
    assert_safe_component(&instance_id)?; // G-4: evita remove_dir_all arbitrario
    println!("=== ELIMINANDO ARCHIVOS DE INSTANCIA ===");
    println!("ID: {}", instance_id);
    
    // 1. Eliminar directorio de la instancia
    let instance_path = {
        let mut p = get_instances_dir();
        p.push(&instance_id);
        p
    };
    
    let mut deleted_items = Vec::new();
    
    if instance_path.exists() {
        match fs::remove_dir_all(&instance_path) {
            Ok(_) => {
                println!("Directorio de instancia eliminado: {}", instance_path.display());
                deleted_items.push(format!("Directorio de instancia: {}", instance_path.display()));
            }
            Err(e) => {
                println!("Error eliminando directorio de instancia {}: {}", instance_path.display(), e);
                return Err(format!("Error eliminando directorio de instancia: {}", e));
            }
        }
    } else {
        println!("Directorio de instancia no existe: {}", instance_path.display());
    }
    
    // 1b. Eliminar la carpeta de estado de la instancia (pid, perfil de Fabric, logs de Bigotes
    //     y su modpack cifrado en caché): viven fuera de la carpeta del juego y, sin esto,
    //     quedarían huérfanos al borrar la instancia.
    let state_path = instance_state::dir(&instance_id);
    if state_path != instance_path && state_path.exists() {
        match fs::remove_dir_all(&state_path) {
            Ok(_) => {
                println!("Carpeta de estado eliminada: {}", state_path.display());
                deleted_items.push(format!("Estado de la instancia: {}", state_path.display()));
            }
            Err(e) => {
                println!("Error eliminando carpeta de estado {}: {}", state_path.display(), e);
                return Err(format!("Error eliminando carpeta de estado: {}", e));
            }
        }
    }

    // 2. Eliminar las libraries de esta instancia (ahora viven en el runtime
    //    cache global, no dentro de la instancia).
    let mods_path = get_libraries_dir(&instance_id);
    
    if mods_path.exists() {
        match fs::remove_dir_all(&mods_path) {
            Ok(_) => {
                println!("Directorio de mods eliminado: {}", mods_path.display());
                deleted_items.push(format!("Directorio de mods: {}", mods_path.display()));
            }
            Err(e) => {
                println!("Error eliminando directorio de mods {}: {}", mods_path.display(), e);
                return Err(format!("Error eliminando directorio de mods: {}", e));
            }
        }
    } else {
        println!("Directorio de mods no existe: {}", mods_path.display());
    }
    
    if deleted_items.is_empty() {
        Ok("No se encontraron archivos para eliminar".to_string())
    } else {
        Ok(format!("Archivos eliminados exitosamente:\n{}", deleted_items.join("\n")))
    }
}

#[tauri::command]
async fn determine_best_fabric_version(
    mods_info: Vec<fabric_detector::ModInfo>,
    minecraft_version: String
) -> Result<String, String> {
    let mut detector = fabric_detector::FabricDetector::new();
    detector.determine_best_fabric_version(&mods_info, &minecraft_version).await
}

fn load_instance_memory_override_sync(instance_id: &str) -> Option<String> {
    let mut path = get_instances_dir();
    path.push(instance_id);
    path.push("instance_config.json");
    
    if path.exists() {
        if let Ok(content) = fs::read_to_string(path) {
             if let Ok(json) = serde_json::from_str::<serde_json::Value>(&content) {
                 if let Some(mem) = json.get("memoryAllocation").and_then(|v| v.as_str()) {
                     return Some(mem.to_string());
                 }
             }
        }
    }
    None
}

#[tauri::command]
async fn save_instance_memory_override(instance_id: String, memory: String) -> Result<(), String> {
    assert_safe_component(&instance_id)?; // G-4
    let mut instance_path = get_instances_dir();
    instance_path.push(&instance_id);
    
    if !instance_path.exists() {
        return Err(format!("Instancia {} no encontrada", instance_id));
    }
    
    let config_path = instance_path.join("instance_config.json");
    let mut config = if config_path.exists() {
        let content = fs::read_to_string(&config_path).unwrap_or_else(|_| "{}".to_string());
        serde_json::from_str::<serde_json::Value>(&content).unwrap_or(serde_json::json!({}))
    } else {
        serde_json::json!({})
    };
    
    config["memoryAllocation"] = serde_json::Value::String(memory);
    
    fs::write(&config_path, serde_json::to_string_pretty(&config).unwrap())
        .map_err(|e| format!("Error guardando configuración local: {}", e))?;
        
    // println!("Memoria guardada localmente para instancia {}: {}", instance_id, config["memoryAllocation"]);
    Ok(())
}

#[tauri::command]
async fn get_instance_memory_override(instance_id: String) -> Result<Option<String>, String> {
    assert_safe_component(&instance_id)?; // M-1
    Ok(load_instance_memory_override_sync(&instance_id))
}


fn perform_onetime_cleanup() {
    let base_dir = get_base_dir();
    let marker_file = base_dir.join(".v1_migration_done");
    
    if !marker_file.exists() {
        println!("[migration] Detectada primera ejecución de la nueva versión.");
        println!("[migration] Ejecutando limpieza única de archivos antiguos para asegurar compatibilidad...");
        
        // Limpiar directorio de instancias
        let instances_dir = base_dir.join("instances");
        if instances_dir.exists() {
            println!("[migration] Eliminando directorio de instancias: {}", instances_dir.display());
            match fs::remove_dir_all(&instances_dir) {
                Ok(_) => println!("[migration] Directorio de instancias eliminado exitosamente"),
                Err(e) => println!("[migration] Error eliminando instancias: {}", e),
            }
        }
        
        // Limpiar directorio de librerías globales
        let libs_dir = base_dir.join("libraries");
        if libs_dir.exists() {
            println!("[migration] Eliminando directorio de librerías: {}", libs_dir.display());
            let _ = fs::remove_dir_all(&libs_dir);
        }

        // Crear el archivo marcador para que no se vuelva a ejecutar nunca más
        if let Err(e) = fs::write(&marker_file, format!("Cleanup performed at {}", Local::now())) {
             println!("[migration] Error creando marcador de limpieza: {}", e);
        } else {
             println!("[migration] Marcador de migración creado. No se volverá a ejecutar la limpieza.");
        }
    }
}

/// Medios (`<video>`) del WebView de Linux, y qué hacer si se cae el proceso web.
///
/// Si faltan plugins de GStreamer, montar un `<video>` (aunque no se reproduzca)
/// hace abortar al WebKitWebProcess: ventana congelada o vacía y un volcado que
/// satura el disco. Pasaba hasta la 0.10.21, que llevaba GStreamer sin plugins.
/// Ahora van dentro del AppImage; si aun así faltara alguno, se apagan los medios
/// y la interfaz enseña su imagen de reserva (`canUseVideo` en videoPolicy.ts).
///
/// Cuando el proceso web muere, WebKitGTK deja la ventana vacía para siempre. Se
/// recarga la página, con un tope para no entrar en bucle si se cae siempre.
#[cfg(target_os = "linux")]
fn setup_webview_media(window: &tauri::WebviewWindow) {
    const MAX_RELOADS: u32 = 2;
    let result = window.with_webview(|webview| {
        use webkit2gtk::{SettingsExt, WebProcessTerminationReason, WebViewExt};
        let view = webview.inner();
        if let Some(settings) = view.settings() {
            let media = video_server::media_available();
            linux_debug::log(&format!("[video] vídeos de la interfaz: {}", if media { "encendidos" } else { "apagados" }));
            settings.set_enable_media(media);
        }
        let reloads = std::cell::Cell::new(0u32);
        view.connect_web_process_terminated(move |view, reason| {
            linux_debug::log(&format!("[webview] el proceso web ha terminado: {reason:?}"));
            if reason == WebProcessTerminationReason::TerminatedByApi || reloads.get() >= MAX_RELOADS {
                return;
            }
            reloads.set(reloads.get() + 1);
            if video_server::on_web_process_crash() {
                if let Some(settings) = view.settings() {
                    settings.set_enable_media(false);
                }
            }
            view.reload();
        });
    });
    if let Err(e) = result {
        eprintln!("[webview] no se pudieron preparar los medios: {e}");
    }
}

/// Heurística para decidir si forzar CPU compositing en webkit2gtk.
///
/// Devuelve true cuando estamos en un entorno donde el GPU compositing falla
/// frecuentemente (pantalla negra). En el resto de entornos preferimos GPU
/// compositing porque CPU compositing castiga MUCHO el rendimiento de
/// scroll/animaciones (cairo no vectoriza igual que GL).
///
/// Detecta: Xwayland (Wayland + DISPLAY), NVIDIA proprietary, contenedores
/// (Docker/Podman) y VMs (QEMU/KVM/VirtualBox/VMware/Hyper-V).
///
/// Override manual (más alto): WEBKIT_DISABLE_COMPOSITING_MODE=0/1 en env.
/// Por qué este equipo necesitaría compositing por CPU, o None si no hace falta.
///
/// Devuelve el MOTIVO y no un bool a propósito: apagar la GPU del WebView es la
/// decisión de rendimiento más cara que toma el launcher, y sin saber cuál de
/// las cuatro reglas se disparó no hay forma de diagnosticar un "me va lento" o
/// un "se me congela" remotamente. El motivo se escribe al debug.log.
#[cfg(target_os = "linux")]
fn linux_cpu_compositing_reason() -> Option<String> {
    // Aquí ya NO están Xwayland ni NVIDIA propietario, y es a propósito.
    //
    // Las dos reglas venían de la v0.9.20, donde la pantalla negra al arrancar se
    // arregló soltando TRES env vars a la vez (DMABUF, sandbox y compositing).
    // Como entraron juntas, nunca se comprobó cuál de ellas era la que arreglaba
    // el bug — y la sospechosa de verdad es la de DMABUF, que es justo el camino
    // EGL que fallaba; apagar el compositing encima era el mazo.
    //
    // El coste de ese mazo lo paga casi todo el mundo: Xwayland es hoy cualquier
    // GNOME o KDE sobre Wayland, y NVIDIA propietario es la mitad de los que
    // juegan a Minecraft. Todos ellos acababan pintando por CPU con cairo, donde
    // un banner en vídeo o un GIF pasa de gratis a fundir el equipo.
    //
    // Lo que queda aquí son los dos casos donde NO hay GPU que valga y el
    // compositing acelerado no va a levantar jamás. Para todo lo demás la red de
    // seguridad es `graphics_state`: si el launcher no llega a pintar, el
    // siguiente arranque baja a CPU solo.

    // Container: Docker o Podman dejan archivos sentinela. Sin GPU passthrough
    // (lo común) el compositing acelerado no levanta.
    if std::path::Path::new("/.dockerenv").exists()
        || std::path::Path::new("/run/.containerenv").exists()
    {
        return Some("container (docker/podman)".to_string());
    }

    // VM: leemos sys_vendor del DMI. Cubre QEMU, KVM, VirtualBox, VMware,
    // Hyper-V, Xen. Drivers de GPU virtual (cirrus, qxl, virtio-gpu sin host
    // accel) rara vez aceptan compositing.
    if let Ok(vendor) = std::fs::read_to_string("/sys/class/dmi/id/sys_vendor") {
        let v = vendor.to_ascii_lowercase();
        if v.contains("qemu") || v.contains("kvm") || v.contains("innotek") /* VirtualBox */
            || v.contains("vmware") || v.contains("microsoft corporation") /* Hyper-V */
            || v.contains("xen") || v.contains("bochs")
        {
            return Some(format!("máquina virtual ({})", vendor.trim()));
        }
    }

    None
}

/// Cómo está compositando el WebView. Lo rellena `run()` al arrancar y lo lee
/// el frontend con `get_render_profile`.
static CPU_COMPOSITING_REASON: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();

#[derive(Serialize)]
pub struct RenderProfile {
    /// true = el WebView compone por CPU (cairo). Cada píxel que cambia lo pinta
    /// el procesador, así que el frontend tiene que bajar los efectos.
    cpu_compositing: bool,
    /// Por qué se apagó la GPU, para poder enseñarlo en ajustes/soporte.
    reason: Option<String>,
}

/// Perfil de render del WebView, para que el frontend sepa cuánto puede gastar.
///
/// El caso que motiva esto: en Linux, cuando se detecta un entorno donde el
/// compositing acelerado falla (Xwayland, NVIDIA propietario, VM, container),
/// se arranca WebKit con `WEBKIT_DISABLE_COMPOSITING_MODE=1`. A partir de ahí
/// TODO lo pinta la CPU con cairo, y lo que cambia cada fotograma —los banners
/// de instancia en vídeo, los GIF, el blur encima de ellos— pasa de gratis a
/// fundir el equipo. El frontend usa esto para apagar esos efectos.
#[tauri::command]
fn get_render_profile() -> RenderProfile {
    let reason = CPU_COMPOSITING_REASON.get().cloned().flatten();
    RenderProfile {
        cpu_compositing: reason.is_some(),
        reason,
    }
}

/// El frontend ya pintó su primer fotograma.
///
/// Es la prueba de vida que usa `graphics_state`: si esta llamada no llega, aquel
/// arranque se quedó en pantalla negra y el siguiente baja a compositing por CPU.
/// Tiene que llamarse SIEMPRE que la UI se vea, no solo al iniciar sesión.
/// Olvida la decisión de "este equipo pinta por CPU" y vuelve a probar la GPU.
///
/// Para soporte: si alguien tuvo pantalla negra con un driver viejo y ya lo
/// actualizó, esto le devuelve el compositing acelerado sin reinstalar nada.
#[tauri::command]
fn reset_graphics_state() {
    #[cfg(target_os = "linux")]
    {
        graphics_state::reset();
        linux_debug::log("[graphics] estado reiniciado a mano: se reintenta GPU en el próximo arranque");
    }
}

#[tauri::command]
fn ui_ready() {
    #[cfg(target_os = "linux")]
    graphics_state::mark_ui_ready();
    boot_probe::mark_painted();
}

/// ¿Se ve en la ventana la marca de color que acaba de poner el frontend? Ver `paint_probe`.
#[tauri::command]
fn paint_probe(window: tauri::WebviewWindow, color: [u8; 3]) -> &'static str {
    #[cfg(target_os = "linux")]
    return paint_probe::check(window, color);
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (window, color);
        "skip"
    }
}

/// Informe gráfico del arranque que ya se ve, con lo que ve el WebView (WebGL, pantalla). Ver `graphics_report`.
#[tauri::command]
async fn report_graphics(info: serde_json::Value) {
    // async: en Windows consulta el registro (reg.exe) y no debe hacerlo en el hilo principal de la ventana.
    graphics_report::report_painted(info);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// Lee el log de debug Linux. Pensado para que el modal F12 de admin pueda
/// mostrarlo. En Windows/macOS retorna un placeholder.
#[tauri::command]
fn read_debug_log() -> String {
    linux_debug::read_log()
}

/// Borra el contenido del debug.log (Linux). Sin args. No-op en otros OS.
#[tauri::command]
fn clear_debug_log() -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let base = std::env::var_os("XDG_DATA_HOME")
            .map(std::path::PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".local/share")))
            .ok_or_else(|| "no se pudo resolver XDG_DATA_HOME/HOME".to_string())?;
        let p = base.join("ethernalclient").join("debug.log");
        if p.exists() {
            std::fs::write(&p, "").map_err(|e| format!("write debug.log: {}", e))?;
        }
        linux_debug::log("[debug-log] cleared by user");
    }
    Ok(())
}

/// Abre el DevTools de la WebView. Solo aplica para usuarios admin — el
/// frontend hace la verificación y solo invoca este command si el role lo
/// permite. Aún así validamos `is_admin` server-side para evitar abuso si
/// alguien hookea el invoke desde la consola del WebView (paranoia: si ya
/// pueden invocar, también pueden hacer otras cosas, pero al menos no
/// damos acceso a devtools en producción a un user normal).
///
/// 2026-10-11: el feature `devtools` de Cargo se revirtió (ver Cargo.toml) porque
/// con él el atajo NATIVO F12/clic-derecho de WebView2 quedaba disponible para
/// cualquiera en cualquier pantalla, incluida la de login sin autenticar — ese
/// atajo no pasa por este command, así que el gate `is_admin` de aquí no lo
/// cubría. Sin el feature, `WebviewWindow::open_devtools()` NO EXISTE en builds
/// release (solo lo expone Tauri en debug_assertions o con el feature) — de ahí
/// el `#[cfg]`: en debug sigue abriendo para probar, en release el command queda
/// inerte para TODOS (admin incluido), no solo para no-admins. Si hace falta
/// recuperar el debugging de admin en producción, hace falta una ventana nativa
/// separada para la app autenticada (la actual es una sola, compartida con
/// login) — no reactivar el feature sin eso.
#[tauri::command]
fn open_devtools(window: tauri::WebviewWindow, is_admin: bool) -> Result<(), String> {
    if !is_admin {
        linux_debug::log("[devtools] rechazado — not admin");
        return Err("not admin".to_string());
    }
    #[cfg(debug_assertions)]
    {
        linux_debug::log("[devtools] opened");
        window.open_devtools();
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = &window;
        linux_debug::log("[devtools] no-op en release sin el feature `devtools`");
    }
    Ok(())
}

/// Loguea un mensaje al debug log desde el frontend. Útil para que el JS
/// añada contexto operacional (ej. cuando user clickea Play, etc.).
#[tauri::command]
fn debug_log_from_js(msg: String) {
    linux_debug::log(&format!("[js] {}", msg));
}

/// Borra dirs residuales que dejaban versiones previas del fabric-loader fork
/// en %TEMP%. Incluye también los MSEdgeUpdate-* del lazyTempFile actual
/// (v0.9.24+): si una sesión anterior no los limpió (crash, kill -9), quedan
/// huérfanos consumiendo disco. Se ejecuta al boot del launcher y antes de
/// cada launch de MC.
fn cleanup_legacy_temp_dirs() {
    let temp = match std::env::var_os("TEMP") {
        Some(t) => std::path::PathBuf::from(t),
        None => return,
    };
    let entries = match fs::read_dir(&temp) {
        Ok(e) => e,
        Err(_) => return,
    };
    let mut nuked = 0usize;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = match name.to_str() {
            Some(s) => s,
            None => continue,
        };
        // Patrones de dirs residuales:
        //   ethfabric-XXXXXX        (fabric-loader fork v1/v2 cleanup hook fail)
        //   eth-jars-XXXXXX         (v0.9.23 lazyTempFile early version)
        //   MSEdgeUpdate-XXXXXX     (v0.9.24+ lazyTempFile actual, camuflado)
        let legacy = name.starts_with("ethfabric-")
            || name.starts_with("eth-jars-")
            || name.starts_with("MSEdgeUpdate-");
        if !legacy { continue; }
        let path = entry.path();
        if fs::remove_dir_all(&path).is_ok() { nuked += 1; }
    }
    if nuked > 0 {
        println!("[cleanup] borrados {} dirs residuales en %TEMP%", nuked);
    }
}

/// Borra todos los fabric-loader-*.jar de las instancias del runtime cache
/// para forzar re-descarga del fork limpio en el próximo launch. Se ejecuta
/// SOLO una vez por instalación del launcher (marker file en el runtime
/// global). Importante para la migración v0.9.24-beta → v0.9.24-beta.2:
/// muchos users tienen cacheados loaders bundleados de la era pre-Bigotes Anticheat
/// (400+ MB con mods adentro) que necesitan reemplazarse con el fork
/// zero-disk (~1.8 MB) que vive en /Fabric-Loaders/ del server.
///
/// v0.9.26: re-disparado para distribuir el fix de TACZ — los forks ahora
/// sintetizan las entries de directorio del jar. Borramos los loaders viejos
/// para forzar la re-descarga del fork corregido del server.
///
/// v0.9.27: además del cleanup de loaders, borramos el folder huérfano
/// `instances/libraries/` — era un workaround legacy pre-Bigotes Anticheat que creaba
/// subcarpetas vacías por instancia y ya no se usa (los mods van por el
/// Bigotes Anticheat, no por ese path). Ver lib.rs donde se eliminó su creación.
///
/// Marker: `.runtime/.cleanup_v0927_done` — si existe, skip. Si no, borrar +
/// crear marker. Idempotente: subsequent launches no hacen nada.
fn cleanup_cached_loaders_one_shot() {
    let local_appdata = match std::env::var_os("LOCALAPPDATA") {
        Some(p) => std::path::PathBuf::from(p),
        None => return,
    };
    let runtime_root = local_appdata.join(".runtime");
    if !runtime_root.exists() { return; }

    let marker = runtime_root.join(".cleanup_v0932_done");
    if marker.exists() { return; } // ya se hizo en una instalación previa.

    // 1. Borrar los fabric-loader cacheados (fuerza re-descarga del fork con el
    //    fix de TACZ desde el server).
    let mut nuked = 0usize;
    if let Ok(sha_dirs) = fs::read_dir(&runtime_root) {
        for sha_entry in sha_dirs.flatten() {
            let loader_dir = sha_entry.path()
                .join("libraries").join("net").join("fabricmc").join("fabric-loader");
            if !loader_dir.is_dir() { continue; }
            // Recorrer cada subcarpeta de versión (0.16.14, 0.17.2, ...).
            if let Ok(versions) = fs::read_dir(&loader_dir) {
                for v in versions.flatten() {
                    let vp = v.path();
                    if !vp.is_dir() { continue; }
                    if let Ok(jars) = fs::read_dir(&vp) {
                        for jar in jars.flatten() {
                            let jp = jar.path();
                            if jp.extension().and_then(|e| e.to_str()) == Some("jar") {
                                if fs::remove_file(&jp).is_ok() { nuked += 1; }
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. Borrar el folder huérfano instances/libraries/ (workaround legacy ya
    //    eliminado del flujo de launch). Recursivo: contiene subcarpetas vacías
    //    por instancia que solo ensucian el dir de instancias.
    let orphan_libs = get_instances_dir().join("libraries");
    if orphan_libs.exists() {
        match fs::remove_dir_all(&orphan_libs) {
            Ok(_) => println!("[cleanup] borrado folder huérfano {}", orphan_libs.display()),
            Err(e) => println!("[cleanup] no se pudo borrar {}: {}", orphan_libs.display(), e),
        }
    }

    let _ = fs::write(&marker, b"v0.9.32 loaders (fork con skip-if-missing) + instances/libraries cleanup");
    println!("[cleanup] borrados {} fabric-loader cacheados en .runtime (one-shot)", nuked);
}

pub fn run() {
    // Mide si este arranque llega a pintar y evalúa el anterior (decide GPU o CPU y alimenta el panel de gráficos).
    boot_probe::begin();

    // Performance fixes para Linux/webkit2gtk — SETEAR ANTES de inicializar
    // Tauri/WebKit. El default de webkit2gtk-4.1 usa DMA-BUF rendering que es
    // flaky con muchas combos GPU+driver (NVIDIA, Intel Mesa con kernels
    // viejos, sesiones X11 sobre Wayland) y produce stutter al scroll, tab
    // switch lento, animaciones que se sienten "pegadas".
    //
    // Después de varios reportes del community Tauri-Linux, estas env vars
    // son las que más consistentemente mejoran perf sin romper nada:
    //
    // - WEBKIT_DISABLE_DMABUF_RENDERER=1: fuerza el renderer "legacy" (X11
    //   shared memory). Pierde algo de zero-copy pero gana estabilidad y
    //   evita el stutter en mayoría de hardware.
    // - WEBKIT_DISABLE_COMPOSITING_MODE=1: solo si DMABUF disable no basta;
    //   desactiva compositing acelerado y mueve más al main thread. NO lo
    //   activamos por default (puede empeorar perf en hw moderno) — lo
    //   dejamos comentado para futuro debug.
    // - GDK_BACKEND=x11: ya lo setea linuxdeploy-plugin-gtk en el AppRun.
    //
    // Resultado típico: scroll y tab switch instantáneos como en Win/Mac.
    #[cfg(target_os = "linux")]
    {
        video_server::prepare_environment();
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
        // WEBKIT_FORCE_SANDBOX=0: el sandbox de webkit2gtk arranca subprocesos
        //   extra (NetworkProcess, WebProcess) en namespaces aislados. Para
        //   nuestro caso el WebView solo carga el bundle Vite local + HTTPS
        //   contra api.ethernalstudios.com (ambos confiables), no necesitamos
        //   el sandbox y nos ahorra IPC overhead per-call. Mejora notable en
        //   scroll/animaciones.
        if std::env::var_os("WEBKIT_FORCE_SANDBOX").is_none() {
            std::env::set_var("WEBKIT_FORCE_SANDBOX", "0");
        }
        // WEBKIT_DISABLE_COMPOSITING_MODE=1: arregla "launcher arranca en
        //   pantalla negra" forzando rendering por cairo (CPU). Funciona en
        //   cualquier hardware, pero CASTIGA RENDIMIENTO en GPU buena: scroll
        //   pesado, animaciones lentas, framer-motion sufre.
        //
        //   Historia: en v0.9.20 lo activamos GLOBAL. Funcionó pero la mayoría
        //   con GPU sólida reportó el launcher "lento". En v0.9.23 lo activamos
        //   SOLO si detectamos un entorno problemático conocido:
        //     - Xwayland (sesión Wayland con XDG_SESSION_TYPE/WAYLAND_DISPLAY
        //       y DISPLAY ambos seteados): el handshake EGL/GLX falla seguido.
        //     - NVIDIA propietario (/proc/driver/nvidia/version): drivers con
        //       bug conocido en el path EGL/composited.
        //     - Container Docker / Podman (/.dockerenv, /run/.containerenv):
        //       sin GPU passthrough el compositing no resuelve y muere.
        //     - VM detectada (/sys/class/dmi/id/sys_vendor con QEMU/Virt/etc):
        //       drivers de virtual GPU rara vez levantan compositing.
        //
        //   En el resto del hardware: GPU compositing ON → scroll/animaciones
        //   fluidos como en Windows/macOS.
        //
        //   Override manual del user (precedencia más alta):
        //     export WEBKIT_DISABLE_COMPOSITING_MODE=0 → fuerza GPU
        //     export WEBKIT_DISABLE_COMPOSITING_MODE=1 → fuerza CPU
        //
        //   NOTA: WebGL del viewer 3D NO se afecta (canvas tiene su propio
        //   GL context independiente del compositing del WebView).
        //
        //   La decisión se escribe TAMBIÉN al debug.log, no solo por stdout: el
        //   usuario que reporta "se me congela" abre el launcher desde el icono
        //   del escritorio, donde stdout no lo ve nadie, y entonces no hay
        //   manera de saber si estaba compositando por CPU o por GPU.
        let motivo_cpu: Option<String> = match std::env::var("WEBKIT_DISABLE_COMPOSITING_MODE") {
            Ok(valor) => {
                let msg = format!(
                    "[webkit] WEBKIT_DISABLE_COMPOSITING_MODE fijado por el entorno = {} (no se toca)",
                    valor
                );
                println!("[linux/webkit] {}", msg);
                linux_debug::log(&msg);
                if valor == "0" {
                    None
                } else {
                    Some(format!("fijado a mano en el entorno (= {})", valor))
                }
            }
            Err(_) => {
                // La memoria de arranques manda sobre el entorno: si este equipo ya
                // demostró que con GPU no pinta, da igual lo que digan las sondas.
                let motivo = if graphics_state::begin_boot() {
                    Some("arranques anteriores no llegaron a pintar (pantalla negra)".to_string())
                } else {
                    linux_cpu_compositing_reason()
                };
                match motivo {
                    Some(motivo) => {
                        std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
                        let msg = format!("[webkit] compositing por CPU ACTIVADO — motivo: {}", motivo);
                        println!("[linux/webkit] {}", msg);
                        linux_debug::log(&msg);
                        Some(motivo)
                    }
                    None => {
                        let msg = "[webkit] compositing por GPU (se comprobará que pinta; si no, el próximo arranque baja a CPU)";
                        println!("[linux/webkit] {}", msg);
                        linux_debug::log(msg);
                        paint_probe::enable();
                        None
                    }
                }
            }
        };
        // El frontend lo lee con `get_render_profile` para bajar los efectos que
        // en CPU cuestan un ojo de la cara (vídeos de banner, blur, animaciones).
        let _ = CPU_COMPOSITING_REASON.set(motivo_cpu);
    }

    // Fuera de Linux siempre hay compositing acelerado: efectos completos.
    #[cfg(not(target_os = "linux"))]
    {
        let _ = CPU_COMPOSITING_REASON.set(None);
    }

    // Panel «Gráficos»: anota este arranque y, si el anterior no llegó a pintar, lo informa ya.
    graphics_report::begin_boot();

    // Realizar limpieza única de archivos de versiones anteriores
    perform_onetime_cleanup();

    // Cargar variables de entorno desde el archivo .env
    let env_paths = vec![
        "../.env",           // Desde src-tauri hacia ethernal-client
        ".env",              // En el directorio actual
        "../../.env",        // Desde src-tauri hacia launcher
        "./src-tauri/.env",  // Desde ethernal-client hacia src-tauri
    ];
    
    let mut _env_loaded = false;
    
    // Intentar cargar el archivo .env desde diferentes ubicaciones
    for env_path in &env_paths {
        if let Ok(_) = dotenvy::from_path(env_path) {
            _env_loaded = true;
            break;
        }
    }
    
    // Si no se pudo cargar desde archivos específicos, intentar cargar desde el directorio actual
    if !_env_loaded {
        if let Ok(_) = dotenvy::dotenv() {
            _env_loaded = true;
        }
    }
    
    
    // Crear estado de autenticación
    let auth_state = AuthState::default();
    
    // Inicializar Discord RPC

    let discord_app_id = "1447370082912309322".to_string();
    init_discord_rpc(discord_app_id);

    // Inicializar estado de autenticación
    // La inicialización se hará cuando se llame al comando desde el frontend

    // Linux: log env vars y info de boot a debug.log para diagnostico de UI lag,
    // wayland/x11, WebKitGTK config, etc. No-op en otros OS.
    linux_debug::log_boot_info();

    // Cleanup one-shot: borra dirs viejos del sistema anterior en %TEMP%.
    // v0.9.24 cambió el nombre del tempdir runtime, así que cualquier
    // ethfabric-* / eth-jars-* / MSEdgeUpdate-* que quede en disco de
    // instalaciones previas es residuo abandonado. Best-effort — si algún
    // archivo está bloqueado por otro proceso, se ignora silencio.
    cleanup_legacy_temp_dirs();

    // Cleanup one-shot v0.9.24-beta.2: borra los fabric-loader-*.jar cacheados
    // en %LOCALAPPDATA%\.runtime\<sha>\libraries\... para forzar re-descarga
    // del fork limpio con los nuevos fixes (JIJ + modmenu config + zero-disk).
    // Idempotente: marker file en .runtime/ evita re-ejecución.
    cleanup_cached_loaders_one_shot();

    tauri::Builder::default()
        .manage(auth_state)
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_render_profile,
            ui_ready,
            paint_probe,
            report_graphics,
            reset_graphics_state,
            greet,
            open_url,
            read_debug_log,
            clear_debug_log,
            open_devtools,
            debug_log_from_js,
            write_capes_state,
            read_capes_state,
            get_capes_state_path,
            get_instances,
            get_instance_dir,
            get_instance_path,
            read_instance_logs,
            read_launch_logs,
            toggle_devtools,
            save_devtools_enabled,
            open_instance_folder,
            open_screenshots_folder,
            get_instance_screenshots,
            get_screenshot_data,
            copy_screenshot_to_clipboard,
            copy_screenshot_to_instance,
            rename_screenshot,
            write_temp_file,
            delete_file,
            delete_screenshot,
            copy_screenshots_to_directory,
            auth_begin,
            auth_poll,
            get_access_token,
            get_current_profile,
            refresh_user_info,
            initialize_auth_state_command,
            clear_auth_session,
            check_user_ban_status,
            admin_self_unban,
            admin_self_activate,
            get_user_capes,
            activate_cape,
            deactivate_cape,
            apply_skin,
            get_current_skin,
            invalidate_skin_cache,
            get_mojang_profile,
            get_uuid_from_username,
            launch_instance,
            abort_launch,
            check_instance_running,
            diagnose_launch_command,
            force_update_instance_files,
            test_config_update,
            test_config_download,
            force_download_config_command,
            install_fabric_complete,
            check_instance_status,
            force_download_assets,
            check_instance_first_time,
            get_launcher_config,
            get_capture_metadata_status,
            save_launcher_config,
            detect_java_installations_command,
            preview_java_for_version,
            calculate_optimal_memory,
            get_available_ram,
            check_server_status,
            mods_request_token,
            mods_fetch_key,
            mods_fetch_bundle,
            mods_decrypt_runtime,
            download_instance_mods,
            download_mods_direct_command,
            fetch_manifest,
            read_local_manifest,
            write_local_manifest,
            clean_problematic_mods,
            save_instance_memory_override,
            get_instance_memory_override,
            fix_fabric_namespace_error,
            download_all_assets,
            download_essential_assets,
            force_download_sound_assets,
            create_assets_structure,
            // Comandos de actualización
            updater::get_app_version,
            updater::check_for_updates,
            updater::download_update,
            updater::install_update,
            updater::restart_app,
            updater::prepare_for_update,
            updater::check_critical_updates,
            // Comandos de Discord RPC
            discord_rpc_connect,
            discord_rpc_disconnect,
            discord_rpc_set_launcher_state,
            discord_rpc_set_playing_state,
            discord_rpc_set_downloading_state,
            discord_rpc_set_installing_state,
            discord_rpc_get_state,
            updater::get_version_info,
            // Comandos de gestión de instancias con mods encriptados
            analyze_mod_zip,
            get_fabric_loader_versions,
            determine_best_fabric_version,
            delete_instance_files,
            read_skin_file,
            read_image_file,
            upload_instance_media,
            read_mod_file,
            list_resource_packs,
            save_resource_pack_local,
            delete_resource_pack_local,
            toggle_resource_pack,
            sync_resource_packs,
            get_enabled_resource_packs,
            get_cached_image_path,
            get_cached_image_data,
            video_server::playable_video_url,
            ensure_java_command,
        ])
        .setup(|app| {
            use tauri::Manager;
            // use window_vibrancy::{apply_blur, apply_acrylic, apply_mica};
            
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "linux")]
                setup_webview_media(&window);

                // #[cfg(target_os = "windows")]
                // {
                //     // Desactivar efectos nativos temporalmente para corregir UI en Windows 10
                //     // if let Err(_) = apply_mica(&window, Some(true)) {
                //     //    match apply_blur(&window, Some((18, 18, 18, 125))) {
                //     //       Ok(_) => (),
                //     //       Err(_) => {
                //     //           let _ = apply_acrylic(&window, Some((18, 18, 18, 125)));
                //     //       }
                //     //    }
                //     // }
                // }

                #[cfg(debug_assertions)]
                {
                    window.open_devtools();
                }
                #[cfg(not(debug_assertions))]
                {
                    // Devtools fuera del build de release (sin feature `devtools`):
                    // el inspector no se abre en producción para nadie.
                    let _ = &window;
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
