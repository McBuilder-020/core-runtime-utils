use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use std::fs;
use std::path::PathBuf;
use base64::Engine;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UserProfile {
    pub gamertag: String,
    pub uuid: String,
    pub role: Option<String>,
    pub permissions: Option<UserPermissions>,
    #[serde(rename = "isActive")]
    pub is_active: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BanInfo {
    pub ban_reason: Option<String>,
    pub banned_at: Option<String>,
    pub banned_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UserPermissions {
    pub can_create_instances: bool,
    pub can_manage_users: bool,
}

#[derive(Default)]
pub struct AuthState {
    pub profile: Mutex<Option<UserProfile>>,
    pub access_token: Mutex<Option<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AuthTokens {
    pub access_token: String,
    pub expires_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthSession {
    pub profile: UserProfile,
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceCodeBegin {
    pub user_code: String,
    pub verification_uri: String,
    pub message: String,
    pub interval_secs: u64,
    pub device_code: String,
}

#[derive(Debug, Deserialize)]
struct McTextures {
    #[serde(rename = "SKIN")]
    skin: Option<McTexture>,
    #[serde(rename = "CAPE")]
    cape: Option<McTexture>,
}

#[derive(Debug, Deserialize)]
struct McTexture {
    url: String,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct MinecraftProfileResponse {
    id: String,
    name: String,
    skins: Option<Vec<MinecraftSkinResponse>>,
    capes: Option<Vec<MinecraftCapeResponse>>,
    #[serde(rename = "textures")]
    textures_base64: Option<String>,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct MinecraftSkinResponse {
    id: String,
    state: String,
    url: String,
    #[serde(rename = "variant")]
    variant: Option<String>,
    #[serde(rename = "alias")]
    alias: Option<String>,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct MinecraftCapeResponse {
    id: String,
    state: String,
    url: String,
    #[serde(rename = "alias")]
    alias: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct UserCape {
    pub id: String,
    pub name: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_equipped: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct DeviceCodeResp {
    user_code: String,
    device_code: String,
    verification_uri: String,
    message: Option<String>,
    interval: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct TokenResp {
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<u64>,
    token_type: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

fn msa_client_id() -> Result<String, String> {
    const PLACEHOLDER_CLIENT_ID: &str = "tu-client-id-de-microsoft";
    
    // C-4: el override por env SOLO en builds de desarrollo. En release un
    // atacante con control del env (atajo .lnk, proceso padre, malware) podía
    // apuntar el device-code login a SU app/tenant de Azure y robar la cuenta
    // Microsoft. Mismo criterio que get_server_url (G-1/M4).
    if cfg!(debug_assertions) {
        if let Ok(client_id) = std::env::var("MSA_CLIENT_ID") {
            if !client_id.is_empty() && client_id != PLACEHOLDER_CLIENT_ID {
                return Ok(client_id);
            }
        }
    }
            
    let compiled_client_id = env!("MSA_CLIENT_ID");
    if !compiled_client_id.is_empty() && compiled_client_id != PLACEHOLDER_CLIENT_ID {
        Ok(compiled_client_id.to_string())
    } else {
        Err("MSA_CLIENT_ID no definida en .env o tiene valor por defecto".to_string())
    }
}

fn msa_tenant() -> String {
    // C-4: override por env solo en debug (igual que msa_client_id).
    if cfg!(debug_assertions) {
        if let Ok(tenant) = std::env::var("MSA_TENANT") {
            if !tenant.is_empty() {
                return tenant;
            }
        }
    }
    
    // Si no está disponible en tiempo de ejecución, usar la variable de compilación
    let compiled_tenant = env!("MSA_TENANT");
    if !compiled_tenant.is_empty() {
        compiled_tenant.to_string()
    } else {
        "consumers".to_string()
    }
}

fn get_session_path() -> PathBuf {
    let mut config_dir = if cfg!(target_os = "windows") {
        let appdata = std::env::var("APPDATA").unwrap_or_else(|_| String::from(""));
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
    config_dir.push(".ethernalclient");
    config_dir.push("session.json");
    config_dir
}

// ============================================================================
// M5: cifrado de session.json con DPAPI
// ----------------------------------------------------------------------------
// session.json guarda el access_token de Minecraft y, peor, el refresh_token
// de Microsoft (credencial de larga vida que permite re-emitir tokens). Antes
// se escribía en TEXTO PLANO en %USERPROFILE%\.ethernalclient\session.json:
// cualquier malware sin privilegios, un backup, OneDrive o un compañero con
// acceso al disco se llevaba la cuenta Microsoft entera.
//
// DPAPI (CryptProtectData) cifra con una clave que deriva el SO de las
// credenciales del usuario de Windows: no hay clave que guardar y solo ESE
// usuario en ESA máquina puede descifrar. Sin dependencias nuevas: FFI directo
// a crypt32.dll. En SO no-Windows se mantiene el comportamiento anterior
// (texto plano) — el launcher es Windows-only en la práctica.
// ============================================================================

/// Prefijo que marca un session.json cifrado con DPAPI. Si el archivo NO
/// empieza con esto, es un session.json legacy en texto plano (se migra al
/// vuelo en load_session para no desloguear a quien ya tenía sesión).
const SESSION_ENC_MAGIC: &[u8] = b"EDPAPI1\n";

#[cfg(target_os = "windows")]
mod dpapi {
    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            data_in: *const DataBlob,
            data_descr: *const u16,
            entropy: *const DataBlob,
            reserved: *mut core::ffi::c_void,
            prompt: *mut core::ffi::c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
        fn CryptUnprotectData(
            data_in: *const DataBlob,
            data_descr: *mut *mut u16,
            entropy: *const DataBlob,
            reserved: *mut core::ffi::c_void,
            prompt: *mut core::ffi::c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(h: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
    }

    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

    // M5: entropía secundaria específica de la app. No es un secreto perfecto
    // (está en el binario), pero sube el listón: un malware genérico que solo
    // llama CryptUnprotectData sobre session.json SIN esta entropía no
    // descifra. protect y unprotect DEBEN usar exactamente la misma.
    const APP_ENTROPY: &[u8] = b"ethernal-client::session::v1::dpapi-entropy";

    pub fn protect(plain: &[u8]) -> Result<Vec<u8>, String> {
        unsafe {
            let in_blob = DataBlob { cb_data: plain.len() as u32, pb_data: plain.as_ptr() as *mut u8 };
            let ent = DataBlob { cb_data: APP_ENTROPY.len() as u32, pb_data: APP_ENTROPY.as_ptr() as *mut u8 };
            let mut out_blob = DataBlob { cb_data: 0, pb_data: core::ptr::null_mut() };
            let ok = CryptProtectData(
                &in_blob,
                core::ptr::null(),
                &ent,
                core::ptr::null_mut(),
                core::ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            );
            if ok == 0 || out_blob.pb_data.is_null() {
                return Err("CryptProtectData falló".into());
            }
            let v = std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_data as usize).to_vec();
            LocalFree(out_blob.pb_data as *mut _);
            Ok(v)
        }
    }

    unsafe fn unprotect_raw(enc: &[u8], entropy: Option<&[u8]>) -> Result<Vec<u8>, String> {
        let in_blob = DataBlob { cb_data: enc.len() as u32, pb_data: enc.as_ptr() as *mut u8 };
        let ent = entropy.map(|e| DataBlob { cb_data: e.len() as u32, pb_data: e.as_ptr() as *mut u8 });
        let ent_ptr: *const DataBlob = match &ent { Some(b) => b as *const DataBlob, None => core::ptr::null() };
        let mut out_blob = DataBlob { cb_data: 0, pb_data: core::ptr::null_mut() };
        let ok = CryptUnprotectData(
            &in_blob,
            core::ptr::null_mut(),
            ent_ptr,
            core::ptr::null_mut(),
            core::ptr::null_mut(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        );
        if ok == 0 || out_blob.pb_data.is_null() {
            return Err("CryptUnprotectData falló".into());
        }
        let v = std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_data as usize).to_vec();
        LocalFree(out_blob.pb_data as *mut _);
        Ok(v)
    }

    pub fn unprotect(enc: &[u8]) -> Result<Vec<u8>, String> {
        unsafe {
            // M5: primero con la entropía nueva; si falla, fallback SIN entropía
            // (session.json de 0.9.2/0.9.3) para NO desloguear al actualizar —
            // se re-cifrará con entropía en el próximo save_session.
            match unprotect_raw(enc, Some(APP_ENTROPY)) {
                Ok(v) => Ok(v),
                Err(_) => unprotect_raw(enc, None),
            }
        }
    }
}

/// Cifra los bytes de la sesión. En Windows: DPAPI + prefijo mágico. En otros
/// SO: passthrough (sin regresión respecto al comportamiento anterior).
// M5 macOS: session.json se cifraba con DPAPI solo en Windows; en macOS quedaba
// en TEXTO PLANO (refresh_token de larga vida expuesto). Aquí: AES-256-GCM con
// una clave aleatoria por instalación guardada en el Keychain del usuario
// (protegida por el login de macOS) — equivalente al modelo de DPAPI. El
// código AES es multiplataforma (compila/valida en Windows); solo el origen
// de la clave (CLI `security`) es específico de macOS.
const SESSION_ENC_MAGIC_MAC: &[u8] = b"EMACGCM1";

#[allow(dead_code)]
mod mac_crypt {
    use aes_gcm::{Aes256Gcm, Nonce, aead::{Aead, KeyInit}};
    use aes_gcm::aead::generic_array::GenericArray;
    use rand::RngCore;

    const KC_SERVICE: &str = "com.ethernalstudios.client";
    const KC_ACCOUNT: &str = "session-key";

    #[cfg(target_os = "macos")]
    fn keychain_key() -> Result<[u8; 32], String> {
        use std::process::Command;
        // 1) Intentar leer la clave existente.
        if let Ok(out) = Command::new("/usr/bin/security")
            .args(["find-generic-password", "-w", "-s", KC_SERVICE, "-a", KC_ACCOUNT])
            .output()
        {
            if out.status.success() {
                let hex = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if hex.len() == 64 {
                    let mut k = [0u8; 32];
                    for i in 0..32 {
                        k[i] = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16)
                            .map_err(|_| "clave de keychain corrupta".to_string())?;
                    }
                    return Ok(k);
                }
            }
        }
        // 2) No existe → generar y guardar (account-ACL: solo esta app/usuario).
        let mut k = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut k);
        let hex: String = k.iter().map(|b| format!("{:02x}", b)).collect();
        let st = Command::new("/usr/bin/security")
            .args(["add-generic-password", "-U", "-s", KC_SERVICE, "-a", KC_ACCOUNT, "-w", &hex])
            .status()
            .map_err(|e| format!("no se pudo invocar 'security': {}", e))?;
        if !st.success() {
            return Err("no se pudo guardar la clave en el Keychain".into());
        }
        Ok(k)
    }

    #[cfg(not(target_os = "macos"))]
    fn keychain_key() -> Result<[u8; 32], String> {
        Err("Keychain solo disponible en macOS".into())
    }

    pub fn encrypt(plain: &[u8]) -> Result<Vec<u8>, String> {
        let key = keychain_key()?;
        let cipher = Aes256Gcm::new(GenericArray::from_slice(&key));
        let mut nonce = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut nonce);
        let ct = cipher
            .encrypt(Nonce::from_slice(&nonce), plain)
            .map_err(|_| "fallo cifrando sesión".to_string())?;
        let mut out = Vec::with_capacity(12 + ct.len());
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&ct);
        Ok(out)
    }

    pub fn decrypt(blob: &[u8]) -> Result<Vec<u8>, String> {
        if blob.len() < 12 + 16 {
            return Err("blob de sesión demasiado corto".into());
        }
        let key = keychain_key()?;
        let cipher = Aes256Gcm::new(GenericArray::from_slice(&key));
        let (nonce, ct) = blob.split_at(12);
        cipher
            .decrypt(Nonce::from_slice(nonce), ct)
            .map_err(|_| "fallo descifrando sesión (clave/keychain)".to_string())
    }
}

fn encrypt_session_bytes(plain: &[u8]) -> Result<Vec<u8>, String> {
    #[cfg(target_os = "windows")]
    {
        let enc = dpapi::protect(plain)?;
        let mut out = Vec::with_capacity(SESSION_ENC_MAGIC.len() + enc.len());
        out.extend_from_slice(SESSION_ENC_MAGIC);
        out.extend_from_slice(&enc);
        Ok(out)
    }
    #[cfg(target_os = "macos")]
    {
        let enc = mac_crypt::encrypt(plain)?;
        let mut out = Vec::with_capacity(SESSION_ENC_MAGIC_MAC.len() + enc.len());
        out.extend_from_slice(SESSION_ENC_MAGIC_MAC);
        out.extend_from_slice(&enc);
        Ok(out)
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        // Linux: sin un keystore estándar fiable; se mantiene texto plano con
        // aviso explícito (documentado). El launcher es Windows/macOS en la
        // práctica.
        eprintln!("[auth] AVISO: en este SO la sesión se guarda SIN cifrar (sin keystore)");
        Ok(plain.to_vec())
    }
}

/// Descifra. Detecta automáticamente formato legacy (texto plano JSON sin
/// prefijo) y lo devuelve tal cual para que load_session lo migre.
fn decrypt_session_bytes(raw: &[u8]) -> Result<Vec<u8>, String> {
    if raw.starts_with(SESSION_ENC_MAGIC) {
        #[cfg(target_os = "windows")]
        { return dpapi::unprotect(&raw[SESSION_ENC_MAGIC.len()..]); }
        #[cfg(not(target_os = "windows"))]
        { return Err("session.json cifrado con DPAPI (Windows) en otro SO".into()); }
    }
    if raw.starts_with(SESSION_ENC_MAGIC_MAC) {
        #[cfg(target_os = "macos")]
        { return mac_crypt::decrypt(&raw[SESSION_ENC_MAGIC_MAC.len()..]); }
        #[cfg(not(target_os = "macos"))]
        { return Err("session.json cifrado con Keychain (macOS) en otro SO".into()); }
    }
    // Legacy: texto plano JSON (se migra al cifrado en load_session).
    Ok(raw.to_vec())
}

fn save_session(session: &AuthSession) -> Result<(), String> {
    let path = get_session_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let data = serde_json::to_string_pretty(session).map_err(|e| e.to_string())?;
    let blob = encrypt_session_bytes(data.as_bytes())?;
    fs::write(&path, blob).map_err(|e| e.to_string())?;

    // PERMISOS 0600 EN UNIX. En Windows la sesión va cifrada con DPAPI y en
    // macOS con el Keychain, pero en Linux se guarda EN TEXTO PLANO (ver
    // encrypt_session_bytes: no hay keystore estándar fiable). Sin esto el
    // fichero se creaba con el umask por defecto —0644— y en una máquina Linux
    // multiusuario CUALQUIER usuario local podía leer el refresh_token de
    // Microsoft de otro. No arregla la falta de cifrado, pero cierra el vector
    // real con dos líneas y sin depender de ningún keystore.
    //
    // Se aplica DESPUÉS de escribir: hacerlo antes no sirve, fs::write crea el
    // fichero con el modo por defecto si no existía.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Err(e) = fs::set_permissions(&path, fs::Permissions::from_mode(0o600)) {
            eprintln!("[auth] AVISO: no se pudieron restringir los permisos de la sesión: {e}");
        }
    }

    println!("[auth] Sesión guardada exitosamente (cifrada)");
    Ok(())
}

pub fn load_session() -> Result<Option<AuthSession>, String> {
    let path = get_session_path();
    if !path.exists() {
        return Ok(None);
    }

    let raw = fs::read(&path).map_err(|e| e.to_string())?;
    let was_legacy_plaintext = !raw.starts_with(SESSION_ENC_MAGIC);
    let plain = decrypt_session_bytes(&raw).map_err(|e| {
        // Si el descifrado falla (p.ej. el archivo se copió de otra máquina/
        // usuario) la sesión es inutilizable: borrarla y forzar re-login.
        let _ = fs::remove_file(get_session_path());
        format!("No se pudo descifrar la sesión ({}). Re-inicia sesión.", e)
    })?;
    let data = String::from_utf8(plain).map_err(|e| e.to_string())?;
    let session: AuthSession = serde_json::from_str(&data).map_err(|e| e.to_string())?;
    
    // Rechazar sesiones offline (expires_at = 0) - solo se permiten usuarios de Microsoft
    if session.expires_at == 0 {
        println!("[auth]  Sesión offline detectada y rechazada. Solo se permiten usuarios de Microsoft.");
        fs::remove_file(get_session_path()).ok();
        return Ok(None);
    }
    
    // M5: migración transparente. Si el archivo estaba en texto plano (legacy)
    // y la sesión es válida, re-guardarla cifrada AHORA. Así el token sensible
    // deja de estar en claro sin desloguear al usuario ni pedirle nada.
    if was_legacy_plaintext {
        match save_session(&session) {
            Ok(_) => println!("[auth] session.json migrado a cifrado DPAPI"),
            Err(e) => println!("[auth] No se pudo migrar session.json a cifrado: {}", e),
        }
    }

    // Verificar si la sesión no ha expirado
    // Devolvemos la sesión incluso si está expirada, para permitir el refresh token
    Ok(Some(session))
}

// Device Code real contra Microsoft (tenant configurable)
#[tauri::command]
pub async fn auth_begin() -> Result<DeviceCodeBegin, String> {
    let client_id = msa_client_id()?;
    let tenant = msa_tenant();
    let endpoint = format!("https://login.microsoftonline.com/{}/oauth2/v2.0/devicecode", tenant);
    let scope = "openid offline_access XboxLive.signin";

    let client = reqwest::Client::new();
    let resp = client
        .post(&endpoint)
        .form(&[("client_id", client_id.as_str()), ("scope", scope)])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("msa devicecode error: {} - {}", status, body));
    }
    let body: DeviceCodeResp = resp.json().await.map_err(|e| e.to_string())?;

    Ok(DeviceCodeBegin {
        user_code: body.user_code,
        verification_uri: body.verification_uri,
        message: body.message.unwrap_or_else(|| "Abre la URL y pega el código".into()),
        interval_secs: body.interval.unwrap_or(5),
        device_code: body.device_code,
    })
}

#[derive(Debug, Deserialize)]
#[allow(non_snake_case)]
struct XblUserAuthResp { Token: String, DisplayClaims: XuiClaims }
#[derive(Debug, Deserialize)]
struct XuiClaims { xui: Vec<XuiEntry> }
#[derive(Debug, Deserialize)]
struct XuiEntry { uhs: String }
#[derive(Debug, Deserialize)]
#[allow(non_snake_case, dead_code)]
struct XstsAuthResp { Token: String, DisplayClaims: XuiClaims }
#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct McAuthResp { access_token: String }
#[derive(Debug, Deserialize)]
struct McProfile { id: String, name: String }

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct EntitlementItem { name: Option<String>, signature: Option<String> }
#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct Entitlements { items: Vec<EntitlementItem> }

// Función auxiliar para refrescar el token MSA
async fn refresh_msa_token(refresh_token: &str) -> Result<(String, Option<String>), String> {
    let client_id = msa_client_id()?;
    let tenant = msa_tenant();
    let token_endpoint = format!("https://login.microsoftonline.com/{}/oauth2/v2.0/token", tenant);
    
    let client = reqwest::Client::new();
    let resp = client
        .post(&token_endpoint)
        .form(&[
            ("grant_type", "refresh_token"),
            ("client_id", client_id.as_str()),
            ("refresh_token", refresh_token),
            ("scope", "openid offline_access XboxLive.signin")
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Error refrescando token: {} - {}", status, body));
    }

    let body: TokenResp = resp.json().await.map_err(|e| e.to_string())?;
    let access = body.access_token.ok_or("No access_token in refresh response")?;
    
    Ok((access, body.refresh_token))
}

// Lógica central de login: MSA -> XBL -> XSTS -> MC -> Session
async fn complete_login_flow(msa_access_token: String, refresh_token: Option<String>, state: &AuthState) -> Result<UserProfile, String> {
    let client = reqwest::Client::new();
    
    // 2) Microsoft -> XBL user token
    println!("[auth] requesting XBL user token...");
    let xbl_resp = client
        .post("https://user.auth.xboxlive.com/user/authenticate")
        .header("Content-Type", "application/json")
        .json(&serde_json::json!({
            "Properties": {
                "AuthMethod": "RPS",
                "SiteName": "user.auth.xboxlive.com",
                "RpsTicket": format!("d={}", msa_access_token)
            },
            "RelyingParty": "http://auth.xboxlive.com",
            "TokenType": "JWT"
        }))
        .send().await.map_err(|e| e.to_string())?;
    if !xbl_resp.status().is_success() {
        let status = xbl_resp.status();
        let body = xbl_resp.text().await.unwrap_or_default();
        return Err(format!("xbl auth error: {} - {}", status, body));
    }
    let xbl: XblUserAuthResp = xbl_resp.json().await.map_err(|e| e.to_string())?;
    let uhs = xbl.DisplayClaims.xui.get(0).ok_or("sin uhs")?.uhs.clone();
    println!("[auth] XBL ok, uhs present");

    // 3) XBL -> XSTS
    println!("[auth] requesting XSTS...");
    let xsts_resp = client
        .post("https://xsts.auth.xboxlive.com/xsts/authorize")
        .header("Content-Type", "application/json")
        .json(&serde_json::json!({
            "Properties": { "SandboxId": "RETAIL", "UserTokens": [xbl.Token] },
            "RelyingParty": "rp://api.minecraftservices.com/",
            "TokenType": "JWT"
        }))
        .send().await.map_err(|e| e.to_string())?;
    if !xsts_resp.status().is_success() {
        let status = xsts_resp.status();
        let body = xsts_resp.text().await.unwrap_or_default();
        return Err(format!("xsts error: {} - {}", status, body));
    }
    let xsts: XstsAuthResp = xsts_resp.json().await.map_err(|e| e.to_string())?;
    println!("[auth] XSTS ok");

    // 4) XSTS -> Minecraft access token
    let identity_token = format!("XBL3.0 x={};{}", uhs, xsts.Token);
    println!("[auth] calling login_with_xbox...");
    let mc_resp = client
        .post("https://api.minecraftservices.com/authentication/login_with_xbox")
        .header("Content-Type", "application/json")
        .json(&serde_json::json!({ "identityToken": identity_token }))
        .send().await.map_err(|e| e.to_string())?;
    if !mc_resp.status().is_success() {
        let status = mc_resp.status();
        let body = mc_resp.text().await.unwrap_or_default();
        return Err(format!("mc login error: {} - {}", status, body));
    }
    let mc_token_json = mc_resp.json::<serde_json::Value>().await.map_err(|e| e.to_string())?;
    let mc_access_token = mc_token_json.get("access_token").and_then(|v| v.as_str()).ok_or("no mc access token")?.to_string();
    println!("[auth] mc token obtained");
    
    // Almacenar el token de acceso en el estado
    if let Ok(mut token_guard) = state.access_token.lock() {
        *token_guard = Some(mc_access_token.clone());
    }
    // Y también en el global para que las llamadas al API del launcher lo usen
    crate::set_mc_access_token(Some(mc_access_token.clone()));

    // Verificar entitlements
    println!("[auth] checking entitlements...");
    let ent_resp = client
        .get("https://api.minecraftservices.com/entitlements/mcstore")
        .bearer_auth(&mc_access_token)
        .send().await.map_err(|e| e.to_string())?;
    if !ent_resp.status().is_success() {
        let status = ent_resp.status();
        let body = ent_resp.text().await.unwrap_or_default();
        return Err(format!("mc entitlements error: {} - {}", status, body));
    }
    let ents: Entitlements = ent_resp.json().await.map_err(|e| e.to_string())?;
    let has_game = ents.items.iter().any(|i| i.name.as_deref() == Some("game_minecraft"));
    if !has_game {
        return Err("La cuenta no tiene licencia de Minecraft Java/Bedrock vinculada".into());
    }

    // Perfil de Minecraft
    println!("[auth] fetching mc profile...");
    let prof_resp = client
        .get("https://api.minecraftservices.com/minecraft/profile")
        .bearer_auth(&mc_access_token)
        .send().await.map_err(|e| e.to_string())?;
    if !prof_resp.status().is_success() { 
        let status = prof_resp.status(); 
        let body = prof_resp.text().await.unwrap_or_default(); 
        println!("[auth]  Error obteniendo perfil de Minecraft: {} - {}", status, body);
        return Err(format!("mc profile error: {} - {}", status, body)); 
    }
    
    let prof_json: serde_json::Value = prof_resp.json().await.map_err(|e| e.to_string())?;
    
    let prof: McProfile = serde_json::from_value(prof_json.clone())
        .map_err(|e| format!("Error parseando perfil: {} - JSON: {}", e, prof_json))?;
    
    // Validar que el nombre del perfil sea válido
    if prof.name.is_empty() || prof.name == "authenticated_user" || prof.name.starts_with("Player") {
        return Err(format!("Nombre de perfil inválido: '{}'", prof.name));
    }
    
    let mut profile = UserProfile { 
        gamertag: prof.name.clone(), 
        uuid: prof.id.clone(),
        role: None,
        permissions: None,
        is_active: None,
    };
    
    // Obtener info del usuario desde la BD. NO llamamos /api/auth/register
    // separado: getAuthenticatedUser del server (que /api/auth/me también
    // invoca) ya hace upsert auto del row en DB con role='user' la primera vez
    // que ve un (gamertag, uuid) nuevo. /register era redundante y además
    // estaba roto — register_user_in_database no mandaba el bearer del MC
    // access_token y el server respondía 401 "Token de Microsoft inválido o
    // ausente", lo que SILENCIOSAMENTE skipeaba este else y dejaba
    // profile.role/permissions/is_active en None (el launcher aparentaba
    // funcionar solo porque el frontend hacía SU PROPIA llamada a /auth/me).
    match get_user_info_from_database(&profile.gamertag).await {
        Ok(user_info) => {
            profile.role = Some(user_info.role);
            profile.permissions = Some(UserPermissions {
                can_create_instances: user_info.permissions.can_create_instances,
                can_manage_users: user_info.permissions.can_manage_users,
            });
            profile.is_active = user_info.is_active;
        }
        Err(e) => println!("[auth] No se pudo cargar info de usuario desde la BD: {}", e),
    }
    
    // Calcular tiempo de expiración (24 horas desde ahora)
    let expires_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64 + (24 * 60 * 60);
    
    // Crear sesión completa
    let session = AuthSession {
        profile: profile.clone(),
        access_token: mc_access_token.clone(),
        refresh_token: refresh_token,
        expires_at,
    };
    
    // Guardar sesión en disco
    if let Err(e) = save_session(&session) {
        println!("[auth] Error guardando sesión: {}", e);
    }
    
    // Actualizar estado en memoria
    {
        let mut profile_guard = state.profile.lock().map_err(|_| "lock")?;
        let mut token_guard = state.access_token.lock().map_err(|_| "lock")?;
        *profile_guard = Some(profile.clone());
        *token_guard = Some(mc_access_token.clone());
    }
    // Mantener el global sincronizado
    crate::set_mc_access_token(Some(mc_access_token));

    Ok(profile)
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
pub struct AuthPollArgs {
    #[serde(alias = "deviceCode", alias = "device_code")]
    device_code: String,
}

// Canje completo con polling: MSA -> XBL -> XSTS -> Minecraft -> Perfil
#[tauri::command]
pub async fn auth_poll(payload: serde_json::Value, state: tauri::State<'_, AuthState>) -> Result<UserProfile, String> {
    let dc_opt = payload.get("device_code").and_then(|v| v.as_str())
        .or_else(|| payload.get("deviceCode").and_then(|v| v.as_str()));
    let dc = dc_opt.ok_or_else(|| "Falta device_code/deviceCode".to_string())?.to_string();
    println!("[auth] auth_poll start, tenant={}, has_device_code={}", msa_tenant(), !dc.is_empty());

    let client_id = msa_client_id()?;
    let tenant = msa_tenant();
    let token_endpoint = format!("https://login.microsoftonline.com/{}/oauth2/v2.0/token", tenant);

    let client = reqwest::Client::new();

    // 1) Poll Microsoft hasta obtener access_token o error definitivo
    let mut interval = 5u64; // segundos
    let max_wait = 600u64; // 10 minutos
    let mut waited = 0u64;
    let (msa_access, refresh_token) = loop {
        println!("[auth] polling token... waited={}s interval={}s", waited, interval);
        let resp = client
            .post(&token_endpoint)
            .form(&[
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                ("client_id", client_id.as_str()),
                ("device_code", dc.as_str()),
            ])
            .send()
            .await
            .map_err(|e| e.to_string())?;
        let status = resp.status();
        let text = resp.text().await.map_err(|e| e.to_string())?;
        if status.is_success() {
            let body: TokenResp = serde_json::from_str(&text).map_err(|e| e.to_string())?;
            if let Some(tok) = body.access_token { 
                println!("[auth] got msa access token"); 
                break (tok, body.refresh_token); 
            }
        }
        let err: TokenResp = serde_json::from_str(&text).unwrap_or(TokenResp{ access_token: None, refresh_token: None, expires_in: None, token_type: None, error: Some("unknown".into()), error_description: Some(text.clone()) });
        match err.error.as_deref() {
            Some("authorization_pending") => {
                tokio::time::sleep(Duration::from_secs(interval)).await;
                waited += interval; if waited >= max_wait { return Err(format!("Tiempo de espera agotado: {}", text)); }
                continue;
            }
            Some("slow_down") => {
                interval += 5;
                tokio::time::sleep(Duration::from_secs(interval)).await;
                waited += interval; if waited >= max_wait { return Err(format!("Tiempo de espera agotado: {}", text)); }
                continue;
            }
            Some("expired_token") | Some("invalid_grant") => {
                return Err(format!("El código expiró o fue canjeado. {}", err.error_description.unwrap_or_default()));
            }
            _ => return Err(format!("MSA error {} - {}", status, err.error_description.unwrap_or(text)))
        }
    };

    // 2) Microsoft -> XBL -> XSTS -> MC -> Session
    println!("[auth] msa token obtained. proceeding to msa->mc flow...");
    match complete_login_flow(msa_access, refresh_token, &state).await {
        Ok(profile) => {
            println!("[auth] success: {}", profile.gamertag);
            Ok(profile)
        },
        Err(e) => Err(e)
    }
}

// Obtener el token de acceso actual
#[tauri::command]
pub async fn get_access_token(state: tauri::State<'_, AuthState>) -> Result<Option<String>, String> {
    let token_guard = state.access_token.lock().map_err(|e| e.to_string())?;
    Ok(token_guard.clone())
}

// Obtener el perfil de usuario actual
#[tauri::command]
pub async fn get_current_profile(state: tauri::State<'_, AuthState>) -> Result<Option<UserProfile>, String> {
    let profile_guard = state.profile.lock().map_err(|e| e.to_string())?;
    Ok(profile_guard.clone())
}

// Obtener información actualizada del usuario desde la base de datos
#[tauri::command]
pub async fn refresh_user_info(state: tauri::State<'_, AuthState>) -> Result<Option<UserProfile>, String> {
    // Sincronizar el token global desde el state
    {
        let token_guard = state.access_token.lock().map_err(|e| e.to_string())?;
        if let Some(t) = token_guard.clone() {
            crate::set_mc_access_token(Some(t));
        }
    }
    // Obtener el gamertag del perfil actual
    let gamertag = {
        let profile_guard = state.profile.lock().map_err(|e| e.to_string())?;
        profile_guard.as_ref().map(|p| p.gamertag.clone())
    };

    if let Some(gamertag) = gamertag {
        // Obtener información actualizada desde la base de datos
        match get_user_info_from_database(&gamertag).await {
            Ok(user_info) => {
                let updated_profile = UserProfile {
                    gamertag: gamertag.clone(),
                    uuid: {
                        let profile_guard = state.profile.lock().map_err(|e| e.to_string())?;
                        profile_guard.as_ref().map(|p| p.uuid.clone()).unwrap_or_default()
                    },
                    role: Some(user_info.role),
                    permissions: Some(UserPermissions {
                        can_create_instances: user_info.permissions.can_create_instances,
                        can_manage_users: user_info.permissions.can_manage_users,
                    }),
                    is_active: user_info.is_active,
                };
                
                // Actualizar el perfil en el estado
                {
                    let mut profile_guard = state.profile.lock().map_err(|e| e.to_string())?;
                    *profile_guard = Some(updated_profile.clone());
                }

                // Guardar la sesión actualizada en disco
                if let Ok(Some(mut session)) = load_session() {
                    if session.profile.gamertag == updated_profile.gamertag {
                        session.profile = updated_profile.clone();
                        let _ = save_session(&session);
                        println!("[auth]  Sesión persistida en disco con nuevo rol: {:?}", updated_profile.role);
                    }
                }
                
                Ok(Some(updated_profile))
            }
            Err(e) => {
                println!("[auth] Error obteniendo información del usuario: {}", e);
                // Devolver el perfil actual si hay error
                let profile_guard = state.profile.lock().map_err(|e| e.to_string())?;
                Ok(profile_guard.clone())
            }
        }
    } else {
        Ok(None)
    }
}


// Inicializar el estado de autenticación al iniciar la aplicación
#[allow(dead_code)]
pub fn initialize_auth_state(state: &AuthState) -> Result<(), String> {
    match load_session() {
        Ok(Some(session)) => {
            // Verificar expiración (Sync no puede refrescar)
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_secs() as i64;
            
            if session.expires_at <= now {
                return Ok(());
            }

            // Verificar si el gamertag es inválido
            if session.profile.gamertag.is_empty() || 
               session.profile.gamertag == "authenticated_user" || 
               session.profile.gamertag.starts_with("Player") {
                println!("[auth]  Gamertag inválido detectado en sesión guardada: '{}'", session.profile.gamertag);
                println!("[auth]  La sesión será ignorada. El usuario deberá iniciar sesión nuevamente.");
                // Eliminar sesión inválida
                fs::remove_file(get_session_path()).ok();
                return Ok(());
            }
            
            let mut profile_guard = state.profile.lock().map_err(|e| e.to_string())?;
            let mut token_guard = state.access_token.lock().map_err(|e| e.to_string())?;
            *profile_guard = Some(session.profile);
            *token_guard = Some(session.access_token.clone());
            // Sincronizar el global para que las llamadas al API lleven el token
            crate::set_mc_access_token(Some(session.access_token));
            Ok(())
        }
        Ok(None) => {
            Ok(())
        }
        Err(e) => {
            Err(e)
        }
    }
}

/// Refresca el bearer MSA si está expirado o por expirar. Reutilizable desde
/// cualquier código Rust (no es #[tauri::command]); úsalo antes de
/// operaciones que necesitan el bearer válido (p.ej. launch_instance →
/// /api/mods/token).
///
/// Bug que esto arregla: el bearer de MSA dura ~1h. El launcher solo lo
/// refrescaba al arrancar (initialize_auth_state_command). Si el usuario
/// tenía el launcher abierto >1h y lanzaba una instancia, todas las
/// requests con bearer devolvían 401 → no se podía descargar mods. Ahora
/// se refresca on-demand antes del launch usando el refresh_token (válido
/// ~14 días).
///
/// Devuelve Ok(true) si refrescó, Ok(false) si seguía vigente, Err si no
/// se pudo refrescar (refresh_token expirado o inválido — usuario debe
/// re-loguear).
pub async fn refresh_session_if_needed(state: &AuthState) -> Result<bool, String> {
    let session = match load_session()? {
        Some(s) => s,
        None => return Ok(false), // no hay sesión que refrescar
    };

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;

    // Margen de 5 min: si expira en menos de eso, refrescar preventivamente
    // para no caer en 401 mitad-de-operación.
    if session.expires_at > now + 300 {
        // Aún válido. Por si acaso, asegurar que el bearer global está sincronizado
        // (puede haberse perdido si MC_ACCESS_TOKEN quedó None por algún restart parcial).
        if crate::get_mc_access_token().is_none() {
            crate::set_mc_access_token(Some(session.access_token));
        }
        return Ok(false);
    }

    let refresh_token = match session.refresh_token {
        Some(rt) => rt,
        None => return Err("Sesión expirada y sin refresh_token — re-login necesario".to_string()),
    };

    println!("[auth] Bearer MSA expirado (o por expirar), refrescando...");
    let (new_access, new_refresh_opt) = refresh_msa_token(&refresh_token).await?;
    let final_refresh = new_refresh_opt.or(Some(refresh_token));

    // complete_login_flow actualiza session.json + state + MC_ACCESS_TOKEN.
    complete_login_flow(new_access, final_refresh, state).await?;
    println!("[auth] Bearer MSA refrescado exitosamente");
    Ok(true)
}

// Inicializar estado de autenticación (llamado desde el frontend)
#[tauri::command]
pub async fn initialize_auth_state_command(state: tauri::State<'_, AuthState>) -> Result<(), String> {
    // 1. Load stored session (returns expired sessions too now)
    let session_opt = load_session()?;
    
    if let Some(session) = session_opt {
        // Check expiry
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
            
        if session.expires_at > now {
            // Valid session, load it directly
            println!("[auth]  Sesión válida encontrada: {}", session.profile.gamertag);
            
            // Validate gamertag
             if session.profile.gamertag.is_empty() || 
               session.profile.gamertag == "authenticated_user" || 
               session.profile.gamertag.starts_with("Player") {
                 fs::remove_file(get_session_path()).ok();
                 return Ok(());
            }

            let mut profile_guard = state.profile.lock().map_err(|e| e.to_string())?;
            let mut token_guard = state.access_token.lock().map_err(|e| e.to_string())?;
            *profile_guard = Some(session.profile);
            *token_guard = Some(session.access_token.clone());
            // Sincronizar el global para que las llamadas API lleven el bearer
            crate::set_mc_access_token(Some(session.access_token));
        } else {
            // Expired session
            println!("[auth]  Sesión expirada para: {}", session.profile.gamertag);
            
            if let Some(refresh_token) = session.refresh_token {
                 println!("[auth]  Intentando refrescar sesión...");
                 match refresh_msa_token(&refresh_token).await {
                     Ok((new_access, new_refresh_opt)) => {
                         // Decide which refresh token to keep (new one or old one if not rotated)
                         let final_refresh = new_refresh_opt.or(Some(refresh_token));
                         
                         match complete_login_flow(new_access, final_refresh, &state).await {
                             Ok(prof) => {
                                 println!("[auth]  Sesión refrescada exitosamente: {}", prof.gamertag);
                             },
                             Err(e) => {
                                 println!("[auth]  Error completando flow con token refrescado: {}", e);
                                 // Clear invalid session
                                 fs::remove_file(get_session_path()).ok();
                             }
                         }
                     },
                     Err(e) => {
                         println!("[auth]  Error refrescando token MSA: {}", e);
                         // Clear invalid session
                         fs::remove_file(get_session_path()).ok();
                     }
                 }
            } else {
                println!("[auth]  No hay refresh token disponible. Sesión invalidada.");
                fs::remove_file(get_session_path()).ok();
            }
        }
    }
    
    Ok(())
}

// Verificar si el usuario actual está baneado
#[tauri::command]
pub async fn check_user_ban_status(state: tauri::State<'_, AuthState>) -> Result<Option<BanInfo>, String> {
    // Sincronizar el token global desde el state (en caso de que se haya perdido)
    {
        let token_guard = state.access_token.lock().map_err(|e| e.to_string())?;
        if let Some(t) = token_guard.clone() {
            crate::set_mc_access_token(Some(t));
        }
    }
    let gamertag = {
        let profile_guard = state.profile.lock().map_err(|e| e.to_string())?;
        profile_guard.as_ref().map(|p| p.gamertag.clone())
    };

    if let Some(gamertag) = gamertag {
        match get_user_info_from_database(&gamertag).await {
            Ok(user_info) => {
                if user_info.is_banned.unwrap_or(false) {
                    Ok(Some(BanInfo {
                        ban_reason: user_info.ban_reason,
                        banned_at: user_info.banned_at,
                        banned_by: user_info.banned_by,
                    }))
                } else if user_info.is_active == Some(false) {
                    // El "launcher cerrado" (is_active=false) muestra la
                    // DeactivatedPage a TODOS, incluidos los admin. Un admin que
                    // se desactiva a sí mismo (o desactiva-todos) también la ve
                    // —antes se exceptuaba el rol admin y el screen no aparecía—,
                    // pero puede salir con Ctrl+U: la DeactivatedPage invoca
                    // `admin_self_activate`, que re-activa la cuenta con un Bearer
                    // fresco. El server sigue exigiendo rol admin para activar, así
                    // que un no-admin desactivado queda bloqueado sin escape (ok).
                    Ok(Some(BanInfo {
                        ban_reason: Some("No hay eventos Disponibles".to_string()),
                        banned_at: None,
                        banned_by: None,
                    }))
                } else {
                    Ok(None)
                }
            }
            Err(e) => {
                println!("[auth]  Error verificando estado de baneo: {}", e);
                Ok(None)
            }
        }
    } else {
        println!("[auth]  No hay gamertag disponible para verificar baneo");
        Ok(None)
    }
}

/// Auto-desbaneo de admin (atajo Ctrl+U en la BannedPage).
///
/// El endpoint `DELETE /api/admin/users/:gamertag/unban` exige
/// `Authorization: Bearer <mc_token>` válido (verifyAuth) y rol admin.
///
/// Bug que arregla: un admin sentado en la BannedPage tiene el token MC posible-
/// mente EXPIRADO — nada lo refresca ahí (refresh_session_if_needed solo corría
/// antes de un launch, y un baneado nunca lanza). El viejo handler de la UI
/// mandaba ese token stale (o, peor, ni siquiera el Bearer) → 401 → "no pasaba
/// nada". Aquí refrescamos la sesión PRIMERO y mandamos el DELETE desde Rust con
/// el Bearer fresco. La autorización real (rol admin) la sigue validando el server.
#[tauri::command]
pub async fn admin_self_unban(state: tauri::State<'_, AuthState>) -> Result<(), String> {
    // 1) Refrescar el bearer MC si expiró/está por expirar (refresh_token ~14d).
    //    Best-effort: si falla (refresh_token muerto) seguimos con lo que haya;
    //    el server devolverá 401 y la UI pedirá re-login.
    if let Err(e) = refresh_session_if_needed(&state).await {
        println!("[auth] admin_self_unban: no se pudo refrescar sesión: {}", e);
    }
    // 2) Asegurar que el token global está sincronizado desde el state.
    {
        let token_guard = state.access_token.lock().map_err(|e| e.to_string())?;
        if let Some(t) = token_guard.clone() {
            crate::set_mc_access_token(Some(t));
        }
    }
    // 3) Gamertag del perfil actual.
    let gamertag = {
        let profile_guard = state.profile.lock().map_err(|e| e.to_string())?;
        profile_guard.as_ref().map(|p| p.gamertag.clone())
    };
    let gamertag = match gamertag {
        Some(g) if !g.is_empty() => g,
        _ => return Err("No hay sesión activa".to_string()),
    };

    // 4) DELETE /api/admin/users/:gamertag/unban con el Bearer fresco.
    let server_url = crate::get_server_url(); // G-1/M4: release siempre oficial
    let url = format!("{}/api/admin/users/{}/unban", server_url, gamertag);
    let client = reqwest::Client::new();
    let mut req = client.delete(&url).header("x-staff", &gamertag);
    if let Some(tok) = crate::get_mc_access_token() {
        req = req.bearer_auth(tok);
    }
    let response = req.send().await.map_err(|e| e.to_string())?;
    let status = response.status();
    if status.is_success() {
        println!("[auth] admin_self_unban: OK para {}", gamertag);
        Ok(())
    } else {
        let body = response.text().await.unwrap_or_default();
        println!("[auth] admin_self_unban: fallo {} - {}", status, body);
        Err(format!("HTTP {} {}", status.as_u16(), body))
    }
}

/// Auto-reactivación de admin (atajo Ctrl+U en la DeactivatedPage).
///
/// Gemelo de `admin_self_unban` pero para el estado is_active=false ("No hay
/// eventos Disponibles"). El endpoint `PUT /api/admin/users/:gamertag/activate`
/// pasa por `verifyAuth`, que exige `Authorization: Bearer <mc_token>` válido y
/// deja pasar a un admin INACTIVO (`!isActive && role !== 'admin'` → falso para
/// admin). Un admin inactivo no-admin queda bloqueado: el server corta por rol.
///
/// Bug que arregla: el handler viejo de la UI hacía `fetch` con headers
/// `x-staff`/`x-user-uuid` y SIN Bearer → el server lo rechazaba con 401 y el
/// Ctrl+U "no hacía nada", dejando al admin encerrado en la pantalla. Aquí
/// refrescamos la sesión primero y mandamos el PUT desde Rust con el Bearer
/// fresco; la autorización real (rol admin) la sigue validando el server.
#[tauri::command]
pub async fn admin_self_activate(state: tauri::State<'_, AuthState>) -> Result<(), String> {
    // 1) Refrescar el bearer MC si expiró/está por expirar (best-effort).
    if let Err(e) = refresh_session_if_needed(&state).await {
        println!("[auth] admin_self_activate: no se pudo refrescar sesión: {}", e);
    }
    // 2) Sincronizar el token global desde el state.
    {
        let token_guard = state.access_token.lock().map_err(|e| e.to_string())?;
        if let Some(t) = token_guard.clone() {
            crate::set_mc_access_token(Some(t));
        }
    }
    // 3) Gamertag del perfil actual.
    let gamertag = {
        let profile_guard = state.profile.lock().map_err(|e| e.to_string())?;
        profile_guard.as_ref().map(|p| p.gamertag.clone())
    };
    let gamertag = match gamertag {
        Some(g) if !g.is_empty() => g,
        _ => return Err("No hay sesión activa".to_string()),
    };

    // 4) PUT /api/admin/users/:gamertag/activate con el Bearer fresco.
    let server_url = crate::get_server_url();
    let url = format!("{}/api/admin/users/{}/activate", server_url, gamertag);
    let client = reqwest::Client::new();
    let mut req = client.put(&url).header("x-staff", &gamertag);
    if let Some(tok) = crate::get_mc_access_token() {
        req = req.bearer_auth(tok);
    }
    let response = req.send().await.map_err(|e| e.to_string())?;
    let status = response.status();
    if status.is_success() {
        println!("[auth] admin_self_activate: OK para {}", gamertag);
        Ok(())
    } else {
        let body = response.text().await.unwrap_or_default();
        println!("[auth] admin_self_activate: fallo {} - {}", status, body);
        Err(format!("HTTP {} {}", status.as_u16(), body))
    }
}

// Limpiar sesión (logout)
#[tauri::command]
pub async fn clear_auth_session(state: tauri::State<'_, AuthState>) -> Result<(), String> {
    println!("[auth] 🧹 Limpiando sesión de autenticación...");
    
    // Limpiar estado en memoria
    {
        let mut profile_guard = state.profile.lock().map_err(|e| e.to_string())?;
        let mut token_guard = state.access_token.lock().map_err(|e| e.to_string())?;
        *profile_guard = None;
        *token_guard = None;
    }
    // Limpiar el token global del API también
    crate::set_mc_access_token(None);
    
    // Limpiar cachés de capas y skins
    {
        let mut cached_capes = CACHED_CAPES.lock().unwrap();
        *cached_capes = None;
        println!("[auth]  Caché de capas limpiado");
    }
    {
        let mut cached_skin = CACHED_SKIN.lock().unwrap();
        *cached_skin = None;
        println!("[auth]  Caché de skin limpiado");
    }
    
    // Eliminar archivo de sesión
    let path = get_session_path();
    if path.exists() {
        fs::remove_file(path).map_err(|e| e.to_string())?;
        println!("[auth]  Archivo de sesión eliminado");
    }
    
    Ok(())
}

// Estructuras para la comunicación con la base de datos
#[derive(Debug, Deserialize)]
struct DatabaseUserInfo {
    role: String,
    permissions: DatabasePermissions,
    is_banned: Option<bool>,
    ban_reason: Option<String>,
    banned_at: Option<String>,
    banned_by: Option<String>,
    is_active: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct DatabasePermissions {
    can_create_instances: bool,
    can_manage_users: bool,
}

// Función para obtener información del usuario desde la base de datos
async fn get_user_info_from_database(gamertag: &str) -> Result<DatabaseUserInfo, String> {
    let server_url = crate::get_server_url(); // G-1/M4: release siempre oficial
    let url = format!("{}/api/auth/me", server_url);

    let client = reqwest::Client::new();
    let mut req = client.get(&url).header("x-staff", gamertag);
    if let Some(tok) = crate::get_mc_access_token() {
        req = req.bearer_auth(tok);
    }
    let response = req
        .send()
        .await
        .map_err(|e| e.to_string())?;
    
    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        println!("[auth]  Error del servidor en get_user_info_from_database: {} - {}", status, body);
        return Err(format!("Error obteniendo información del usuario: {} - {}", status, body));
    }
    
    let json_response: serde_json::Value = response.json().await.map_err(|e| e.to_string())?;
    println!("[auth]  Respuesta de /api/auth/me: {:?}", json_response);
    
    // Detectar si la respuesta es el usuario directamente o si está envuelto en "user"
    let user_data = if json_response.get("role").is_some() {
        &json_response
    } else {
        json_response.get("user").unwrap_or(&json_response)
    };

    // Validar que tenemos datos mínimos (si no hay role ni is_banned, probablemente falló el parsing o es otra respuesta)
    if user_data.get("role").is_none() && user_data.get("is_banned").is_none() && user_data.get("isBanned").is_none() {
         println!("[auth]  No se encontró información válida del usuario en la respuesta");
         return Err("Respuesta del servidor no contiene información del usuario".to_string());
    }

    let role = user_data.get("role")
        .and_then(|v| v.as_str())
        .unwrap_or("user")
        .to_string();
    
    let permissions = if let Some(perms) = user_data.get("permissions") {
        DatabasePermissions {
            can_create_instances: perms.get("can_create_instances")
                .or_else(|| perms.get("canCreateInstances"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
            can_manage_users: perms.get("can_manage_users")
                .or_else(|| perms.get("canManageUsers"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
        }
    } else {
        DatabasePermissions {
            can_create_instances: false,
            can_manage_users: false,
        }
    };
    
    let is_banned = user_data.get("is_banned").or_else(|| user_data.get("isBanned")).and_then(|v| v.as_bool());
    let ban_reason = user_data.get("ban_reason").or_else(|| user_data.get("banReason")).and_then(|v| v.as_str()).map(|s| s.to_string());
    let banned_at = user_data.get("banned_at").or_else(|| user_data.get("bannedAt")).and_then(|v| v.as_str()).map(|s| s.to_string());
    let banned_by = user_data.get("banned_by").or_else(|| user_data.get("bannedBy")).and_then(|v| v.as_str()).map(|s| s.to_string());
    let is_active = user_data.get("is_active").or_else(|| user_data.get("isActive")).and_then(|v| v.as_bool());
    
    println!("[auth]  info usuario ({}): is_banned={:?}, is_active={:?}", gamertag, is_banned, is_active);
    
    Ok(DatabaseUserInfo { 
        role, 
        permissions,
        is_banned,
        ban_reason,
        banned_at,
        banned_by,
        is_active,
    })
}

use std::sync::LazyLock;

static LAST_SKIN_CHANGE: LazyLock<Arc<Mutex<Option<Instant>>>> = LazyLock::new(|| Arc::new(Mutex::new(None)));
static LAST_CAPE_CHANGE: LazyLock<Arc<Mutex<Option<Instant>>>> = LazyLock::new(|| Arc::new(Mutex::new(None)));

const SKIN_CHANGE_COOLDOWN: Duration = Duration::from_secs(60);
const CAPE_CHANGE_COOLDOWN: Duration = Duration::from_secs(30);

#[derive(Clone)]
struct CachedSkin {
    skin_url: Option<String>,
    timestamp: Instant,
}

#[derive(Clone)]
struct CachedCapes {
    capes: Vec<UserCape>,
    timestamp: Instant,
}

static CACHED_SKIN: LazyLock<Arc<Mutex<Option<CachedSkin>>>> = LazyLock::new(|| Arc::new(Mutex::new(None)));
static CACHED_CAPES: LazyLock<Arc<Mutex<Option<CachedCapes>>>> = LazyLock::new(|| Arc::new(Mutex::new(None)));
static LAST_PROFILE_REQUEST: LazyLock<Arc<Mutex<Option<Instant>>>> = LazyLock::new(|| Arc::new(Mutex::new(None)));
static RATE_LIMIT_DETECTED: LazyLock<Arc<Mutex<bool>>> = LazyLock::new(|| Arc::new(Mutex::new(false)));

const CACHE_VALID_DURATION: Duration = Duration::from_secs(30);
const CACHE_STALE_DURATION: Duration = Duration::from_secs(300);
const MIN_REQUEST_INTERVAL: Duration = Duration::from_secs(2);
const MIN_REQUEST_INTERVAL_RATE_LIMITED: Duration = Duration::from_secs(10);

#[allow(dead_code)]
fn check_cooldown(last_change: &Arc<Mutex<Option<Instant>>>, cooldown: Duration) -> Result<(), String> {
    let mut last = last_change.lock().map_err(|e| format!("Error obteniendo lock: {}", e))?;
    if let Some(last_time) = *last {
        let elapsed = last_time.elapsed();
        if elapsed < cooldown {
            let remaining = cooldown - elapsed;
            return Err(format!("Espera {} segundos antes de cambiar de nuevo", remaining.as_secs() + 1));
        }
    }
    *last = Some(Instant::now());
    Ok(())
}

async fn ensure_valid_token(state: &tauri::State<'_, AuthState>) -> Result<String, String> {
    // First check if we have a token in memory
    let current_token = {
        let token_guard = state.access_token.lock().map_err(|e| e.to_string())?;
        token_guard.clone()
    };

    if current_token.is_none() {
        return Err("No hay token de acceso disponible".to_string());
    }

    // Check if the session is expired
    let session = load_session()?;
    if let Some(ref sess) = session {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;

        if sess.expires_at <= now {
            println!("[auth]  Token expirado, intentando refrescar...");

            if let Some(ref refresh_token) = sess.refresh_token {
                match refresh_msa_token(refresh_token).await {
                    Ok((new_msa_access, new_refresh_opt)) => {
                        let final_refresh = new_refresh_opt.or_else(|| Some(refresh_token.clone()));
                        match complete_login_flow(new_msa_access, final_refresh, state).await {
                            Ok(prof) => {
                                println!("[auth]  Token refrescado exitosamente para: {}", prof.gamertag);
                                let token_guard = state.access_token.lock().map_err(|e| e.to_string())?;
                                return token_guard.clone().ok_or_else(|| "Token no disponible después de refresh".to_string());
                            }
                            Err(e) => {
                                println!("[auth]  Error en complete_login_flow durante refresh: {}", e);
                                return Err(format!("Error refrescando sesión: {}", e));
                            }
                        }
                    }
                    Err(e) => {
                        println!("[auth]  Error refrescando token MSA: {}", e);
                        // Clear invalid session
                        fs::remove_file(get_session_path()).ok();
                        return Err(format!("Token expirado y no se pudo refrescar: {}", e));
                    }
                }
            } else {
                println!("[auth]  No hay refresh token disponible. Sesión invalidada.");
                fs::remove_file(get_session_path()).ok();
                return Err("Token expirado y no hay refresh token disponible".to_string());
            }
        }
    }

    // Token is valid, return it
    Ok(current_token.unwrap())
}

#[tauri::command]
pub async fn get_user_capes(state: tauri::State<'_, AuthState>, force_refresh: Option<bool>) -> Result<Vec<UserCape>, String> {
    let force = force_refresh.unwrap_or(false);
    
    if !force {
        let cached = CACHED_CAPES.lock().unwrap();
        if let Some(ref cache) = *cached {
            let age = cache.timestamp.elapsed();
            let rate_limited = *RATE_LIMIT_DETECTED.lock().unwrap();
            let cache_valid = age < CACHE_VALID_DURATION;
            let cache_stale_but_usable = age < CACHE_STALE_DURATION && rate_limited;
            
            if cache_valid || cache_stale_but_usable {
                if cache_stale_but_usable {
                    println!("[auth] Using stale capes cache due to rate limiting protection");
                }
                return Ok(cache.capes.clone());
            }
        }
    } else {
        println!("[auth] Force refresh requested, invalidating capes cache");
        let mut cached = CACHED_CAPES.lock().unwrap();
        *cached = None;
    }
    
    {
        let wait_time = {
            let last_request = LAST_PROFILE_REQUEST.lock().unwrap();
            if let Some(last) = *last_request {
                let rate_limited = *RATE_LIMIT_DETECTED.lock().unwrap();
                let min_interval = if rate_limited { MIN_REQUEST_INTERVAL_RATE_LIMITED } else { MIN_REQUEST_INTERVAL };
                let elapsed = last.elapsed();
                if elapsed < min_interval {
                    Some(min_interval - elapsed)
                } else {
                    None
                }
            } else {
                None
            }
        };
        
        if let Some(wait_time) = wait_time {
            println!("[auth] Throttling get_user_capes: waiting {:?}", wait_time);
            tokio::time::sleep(wait_time).await;
        }
    }
    
    *LAST_PROFILE_REQUEST.lock().unwrap() = Some(Instant::now());
    
    let access_token = ensure_valid_token(&state).await?;
    
    let client = reqwest::Client::new();
    let prof_resp = client
        .get("https://api.minecraftservices.com/minecraft/profile")
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    
    let status = prof_resp.status();
    
    if status == 429 {
        *RATE_LIMIT_DETECTED.lock().unwrap() = true;
        println!("[auth] Rate limit detected for capes, using cache if available");
        let cached = CACHED_CAPES.lock().unwrap();
        if let Some(ref cache) = *cached {
            return Ok(cache.capes.clone());
        }
        return Err("Rate limited and no cache available".to_string());
    }
    
    if !status.is_success() {
        let cached = CACHED_CAPES.lock().unwrap();
        if let Some(ref cache) = *cached {
            println!("[auth] API error, using cached capes");
            return Ok(cache.capes.clone());
        }
        return Err(format!("Failed to get profile: {}", status));
    }
    
    *RATE_LIMIT_DETECTED.lock().unwrap() = false;
    
    let prof_json: serde_json::Value = prof_resp.json().await.map_err(|e| e.to_string())?;
    
    let mut user_capes = Vec::new();
    
    let mut active_cape_id: Option<String> = None;
    
    if let Some(capes_array) = prof_json.get("capes").and_then(|c| c.as_array()) {
        for cape in capes_array.iter() {
            if let Some(id) = cape.get("id").and_then(|i| i.as_str()) {
                if let Some(state) = cape.get("state").and_then(|s| s.as_str()) {
                    if state == "ACTIVE" || state == "active" {
                        active_cape_id = Some(id.to_string());
                    }
                }
            }
        }
    }
    
    let mut active_cape_url: Option<String> = None;
    if let Some(textures_base64) = prof_json.get("textures").and_then(|t| t.as_str()) {
        if let Ok(textures_json) = base64::engine::general_purpose::STANDARD.decode(textures_base64) {
            if let Ok(textures_str) = String::from_utf8(textures_json) {
                if let Ok(textures) = serde_json::from_str::<McTextures>(&textures_str) {
                    if let Some(cape) = textures.cape {
                        active_cape_url = Some(cape.url.clone());
                        let is_equipped = active_cape_id.is_none();
                        if !user_capes.iter().any(|c: &UserCape| c.url == cape.url) {
                        user_capes.push(UserCape {
                            id: "user_cape".to_string(),
                            name: "Capa del usuario".to_string(),
                            url: cape.url,
                            is_equipped: Some(is_equipped),
                        });
                        }
                    }
                }
            }
        }
    }
    
    if let Some(capes_array) = prof_json.get("capes").and_then(|c| c.as_array()) {
        for cape in capes_array.iter() {
            if let Some(id) = cape.get("id").and_then(|i| i.as_str()) {
                if let Some(url) = cape.get("url").and_then(|u| u.as_str()) {
                    let name = cape.get("alias")
                        .and_then(|a| a.as_str())
                        .unwrap_or_else(|| id);
                    let is_equipped = active_cape_id.as_ref().map(|active_id| active_id == id).unwrap_or(false);
                    user_capes.push(UserCape {
                        id: id.to_string(),
                        name: name.to_string(),
                        url: url.to_string(),
                        is_equipped: Some(is_equipped),
                    });
                } else {
                    let name = cape.get("alias")
                        .and_then(|a| a.as_str())
                        .unwrap_or_else(|| id);
                    let is_equipped = active_cape_id.as_ref().map(|active_id| active_id == id).unwrap_or(false);
                    
                    if is_equipped && active_cape_url.is_some() {
                        let url = active_cape_url.as_ref().unwrap().clone();
                        if !user_capes.iter().any(|c| c.id == id) {
                            user_capes.push(UserCape {
                                id: id.to_string(),
                                name: name.to_string(),
                                url: url,
                                is_equipped: Some(true),
                            });
                        }
                    }
                }
            }
        }
    }
    
    {
        let mut cached = CACHED_CAPES.lock().unwrap();
        *cached = Some(CachedCapes {
            capes: user_capes.clone(),
            timestamp: Instant::now(),
        });
    }
    
    Ok(user_capes)
}

#[tauri::command]
pub async fn activate_cape(state: tauri::State<'_, AuthState>, cape_id: String) -> Result<(), String> {
    // Solo verificar cooldown si ya se ha aplicado una capa antes
    {
        let last = LAST_CAPE_CHANGE.lock().map_err(|e| format!("Error obteniendo lock: {}", e))?;
        if let Some(last_time) = *last {
            let elapsed = last_time.elapsed();
            if elapsed < CAPE_CHANGE_COOLDOWN {
                let remaining = CAPE_CHANGE_COOLDOWN - elapsed;
                return Err(format!("Espera {} segundos antes de cambiar de nuevo", remaining.as_secs() + 1));
            }
        }
    }
    
    let access_token = ensure_valid_token(&state).await?;
    
    let client = reqwest::Client::new();
    
    println!("[auth] Activando capa: {}", cape_id);
    
    let response = client
        .put("https://api.minecraftservices.com/minecraft/profile/capes/active")
        .bearer_auth(&access_token)
        .header("Content-Type", "application/json")
        .json(&serde_json::json!({ "capeId": cape_id }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    
    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        return Err(format!("Error activando capa: HTTP {} - {}", status, body));
    }
    
    // Solo actualizar el timestamp DESPUÉS de un request exitoso
    {
        let mut last = LAST_CAPE_CHANGE.lock().map_err(|e| format!("Error obteniendo lock: {}", e))?;
        *last = Some(Instant::now());
    }
    
    println!("[auth]  Capa activada exitosamente");
    Ok(())
}

#[tauri::command]
pub async fn deactivate_cape(state: tauri::State<'_, AuthState>) -> Result<(), String> {
    // Solo verificar cooldown si ya se ha aplicado una capa antes
    {
        let last = LAST_CAPE_CHANGE.lock().map_err(|e| format!("Error obteniendo lock: {}", e))?;
        if let Some(last_time) = *last {
            let elapsed = last_time.elapsed();
            if elapsed < CAPE_CHANGE_COOLDOWN {
                let remaining = CAPE_CHANGE_COOLDOWN - elapsed;
                return Err(format!("Espera {} segundos antes de cambiar de nuevo", remaining.as_secs() + 1));
            }
        }
    }
    
    let access_token = ensure_valid_token(&state).await?;
    
    let client = reqwest::Client::new();
    
    println!("[auth] Desactivando capa");
    
    let response = client
        .delete("https://api.minecraftservices.com/minecraft/profile/capes/active")
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    
    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        return Err(format!("Error desactivando capa: HTTP {} - {}", status, body));
    }
    
    // Solo actualizar el timestamp DESPUÉS de un request exitoso
    {
        let mut last = LAST_CAPE_CHANGE.lock().map_err(|e| format!("Error obteniendo lock: {}", e))?;
        *last = Some(Instant::now());
    }
    
    println!("[auth]  Capa desactivada exitosamente");
    Ok(())
}

#[tauri::command]
pub async fn apply_skin(
    state: tauri::State<'_, AuthState>,
    skin_url: String,
    variant: String,
) -> Result<(), String> {
    // Solo verificar cooldown si ya se ha aplicado una skin antes
    {
        let last = LAST_SKIN_CHANGE.lock().map_err(|e| format!("Error obteniendo lock: {}", e))?;
        if let Some(last_time) = *last {
            let elapsed = last_time.elapsed();
            if elapsed < SKIN_CHANGE_COOLDOWN {
                let remaining = SKIN_CHANGE_COOLDOWN - elapsed;
                return Err(format!("Espera {} segundos antes de cambiar de nuevo", remaining.as_secs() + 1));
            }
        }
    }
    
    let access_token = ensure_valid_token(&state).await?;
    
    let client = reqwest::Client::new();
    
    println!("[auth] Aplicando skin: {} (variant: {})", skin_url, variant);
    
    let skin_bytes: Vec<u8> = if skin_url.starts_with("data:") {
        let base64_data = skin_url
            .split(',')
            .nth(1)
            .ok_or("Invalid base64 data URL")?;
        base64::engine::general_purpose::STANDARD
            .decode(base64_data)
            .map_err(|e| format!("Error decodificando base64: {}", e))?
    } else {
        let response = client
            .get(&skin_url)
            .send()
            .await
            .map_err(|e| format!("Error descargando skin: {}", e))?;
        
        if !response.status().is_success() {
            return Err(format!("Error descargando skin: HTTP {}", response.status()));
        }
        
        response
            .bytes()
            .await
            .map_err(|e| format!("Error leyendo datos de skin: {}", e))?
            .to_vec()
    };
    
    let variant_str = if variant == "SLIM" || variant == "slim" {
        "slim"
    } else {
        "classic"
    };
    
    // Helper to build the multipart form (needed for retry since form is consumed)
    let build_form = |bytes: Vec<u8>, var: &str| -> Result<reqwest::multipart::Form, String> {
        Ok(reqwest::multipart::Form::new()
            .text("variant", var.to_string())
            .part(
                "file",
                reqwest::multipart::Part::bytes(bytes)
                    .file_name("skin.png")
                    .mime_str("image/png")
                    .map_err(|e| format!("Error creando part: {}", e))?,
            ))
    };
    
    let form = build_form(skin_bytes.clone(), variant_str)?;
    
    let response = client
        .post("https://api.minecraftservices.com/minecraft/profile/skins")
        .bearer_auth(&access_token)
        .header("Accept", "application/json")
        .multipart(form)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    
    if response.status() == reqwest::StatusCode::UNAUTHORIZED {
        // Token expired mid-request, force refresh and retry once
        println!("[auth]  401 al aplicar skin, intentando refrescar token y reintentar...");
        
        let session = load_session()?;
        if let Some(sess) = session {
            if let Some(refresh_token) = sess.refresh_token {
                match refresh_msa_token(&refresh_token).await {
                    Ok((new_msa_access, new_refresh_opt)) => {
                        let final_refresh = new_refresh_opt.or(Some(refresh_token));
                        match complete_login_flow(new_msa_access, final_refresh, &state).await {
                            Ok(prof) => {
                                println!("[auth]  Token refrescado, reintentando aplicar skin para: {}", prof.gamertag);
                                let new_token = {
                                    let tg = state.access_token.lock().map_err(|e| e.to_string())?;
                                    tg.clone().ok_or_else(|| "Token no disponible después de refresh".to_string())?
                                };
                                
                                let retry_form = build_form(skin_bytes, variant_str)?;
                                let retry_response = client
                                    .post("https://api.minecraftservices.com/minecraft/profile/skins")
                                    .bearer_auth(&new_token)
                                    .header("Accept", "application/json")
                                    .multipart(retry_form)
                                    .send()
                                    .await
                                    .map_err(|e| e.to_string())?;
                                
                                if !retry_response.status().is_success() {
                                    let status = retry_response.status();
                                    let body = retry_response.text().await.unwrap_or_default();
                                    return Err(format!("Error aplicando skin (reintento): HTTP {} - {}", status, body));
                                }
                            }
                            Err(e) => return Err(format!("Error refrescando sesión: {}", e)),
                        }
                    }
                    Err(e) => {
                        fs::remove_file(get_session_path()).ok();
                        return Err(format!("Token expirado y no se pudo refrescar: {}", e));
                    }
                }
            } else {
                return Err("Token expirado y no hay refresh token disponible. Inicia sesión de nuevo.".to_string());
            }
        } else {
            return Err("No hay sesión guardada. Inicia sesión de nuevo.".to_string());
        }
    } else if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        return Err(format!("Error aplicando skin: HTTP {} - {}", status, body));
    }
    
    // Solo actualizar el timestamp DESPUÉS de un request exitoso
    {
        let mut last = LAST_SKIN_CHANGE.lock().map_err(|e| format!("Error obteniendo lock: {}", e))?;
        *last = Some(Instant::now());
    }
    
    println!("[auth]  Skin aplicada exitosamente");
    Ok(())
}

#[tauri::command]
pub async fn get_current_skin(state: tauri::State<'_, AuthState>) -> Result<Option<String>, String> {
    {
        let cached = CACHED_SKIN.lock().unwrap();
        if let Some(ref cache) = *cached {
            let age = cache.timestamp.elapsed();
            let rate_limited = *RATE_LIMIT_DETECTED.lock().unwrap();
            let cache_valid = age < CACHE_VALID_DURATION;
            let cache_stale_but_usable = age < CACHE_STALE_DURATION && rate_limited;
            
            if cache_valid || cache_stale_but_usable {
                if cache_stale_but_usable {
                    println!("[auth] Using stale skin cache due to rate limiting protection");
                }
                return Ok(cache.skin_url.clone());
            }
        }
    }
    
    {
        let wait_time = {
            let last_request = LAST_PROFILE_REQUEST.lock().unwrap();
            if let Some(last) = *last_request {
                let rate_limited = *RATE_LIMIT_DETECTED.lock().unwrap();
                let min_interval = if rate_limited { MIN_REQUEST_INTERVAL_RATE_LIMITED } else { MIN_REQUEST_INTERVAL };
                let elapsed = last.elapsed();
                if elapsed < min_interval {
                    Some(min_interval - elapsed)
                } else {
                    None
                }
            } else {
                None
            }
        };
        
        if let Some(wait_time) = wait_time {
            println!("[auth] Throttling get_current_skin: waiting {:?}", wait_time);
            tokio::time::sleep(wait_time).await;
        }
    }
    
    *LAST_PROFILE_REQUEST.lock().unwrap() = Some(Instant::now());
    
    let access_token = ensure_valid_token(&state).await?;
    
    let client = reqwest::Client::new();
    let prof_resp = client
        .get("https://api.minecraftservices.com/minecraft/profile")
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| {
            println!("[auth] Error obteniendo perfil: {}", e);
            e.to_string()
        })?;
    
    let status = prof_resp.status();
    println!("[auth] Profile response status: {}", status);
    
    if status == 429 {
        *RATE_LIMIT_DETECTED.lock().unwrap() = true;
        println!("[auth] Rate limit detected for skin, using cache if available");
        let cached = CACHED_SKIN.lock().unwrap();
        if let Some(ref cache) = *cached {
            return Ok(cache.skin_url.clone());
        }
        return Ok(None);
    }
    
    if !status.is_success() {
        let error_body = prof_resp.text().await.unwrap_or_default();
        println!("[auth] Profile response error body: {}", error_body);
        let cached = CACHED_SKIN.lock().unwrap();
        if let Some(ref cache) = *cached {
            println!("[auth] API error, using cached skin");
            return Ok(cache.skin_url.clone());
        }
        return Ok(None);
    }
    
    *RATE_LIMIT_DETECTED.lock().unwrap() = false;
    
    let profile: MinecraftProfileResponse = prof_resp.json().await.map_err(|e| {
        println!("[auth] Error parseando JSON del perfil: {}", e);
        e.to_string()
    })?;
    
    println!("[auth] Profile parsed - name: {}, id: {}", profile.name, profile.id);
    
    let mut skin_url: Option<String> = None;
    
    if let Some(skins) = &profile.skins {
        println!("[auth] Skins encontradas: {}", skins.len());
        if let Some(active_skin) = skins.iter().find(|s| s.state == "ACTIVE" || s.state == "active") {
            println!("[auth] Skin activa encontrada - URL: {}", active_skin.url);
            skin_url = Some(active_skin.url.clone());
        } else if let Some(first_skin) = skins.first() {
            println!("[auth] Usando primera skin disponible - URL: {}", first_skin.url);
            skin_url = Some(first_skin.url.clone());
        }
    }
    
    if let Some(textures_base64) = &profile.textures_base64 {
        println!("[auth] Textures base64 encontrado, longitud: {}", textures_base64.len());
        
        if let Ok(textures_json) = base64::engine::general_purpose::STANDARD.decode(textures_base64) {
            if let Ok(textures_str) = String::from_utf8(textures_json) {
                println!("[auth] Textures JSON decodificado: {}", textures_str);
                
                if let Ok(textures) = serde_json::from_str::<McTextures>(&textures_str) {
                    println!("[auth] Textures parseado correctamente");
                    if let Some(skin) = textures.skin {
                        println!("[auth] Skin URL encontrada en textures: {}", skin.url);
                        skin_url = Some(skin.url);
                    } else {
                        println!("[auth] No se encontró skin en textures");
                    }
                } else {
                    println!("[auth] Error parseando textures JSON");
                }
            } else {
                println!("[auth] Error convirtiendo textures a UTF-8");
            }
        } else {
            println!("[auth] Error decodificando base64 de textures");
        }
    } else {
        println!("[auth] No se encontró campo 'textures' ni 'skins' en la respuesta del perfil");
    }
    
    {
        let mut cached = CACHED_SKIN.lock().unwrap();
        *cached = Some(CachedSkin {
            skin_url: skin_url.clone(),
            timestamp: Instant::now(),
        });
    }
    
    Ok(skin_url)
}

#[tauri::command]
pub async fn invalidate_skin_cache() -> Result<(), String> {
    {
        let mut cached = CACHED_SKIN.lock().unwrap();
        *cached = None;
    }
    {
        let mut cached = CACHED_CAPES.lock().unwrap();
        *cached = None;
    }
    println!("[auth] Cache de skin y capas invalidado");
    Ok(())
}
