#![allow(dead_code)]
use serde::Deserialize;
use std::{fs, path::{Path, PathBuf}, io::{BufReader, Read}};
use reqwest;
use sha1::{Sha1, Digest as Sha1Digest};
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::Emitter;

/// Marca un directorio como oculto a nivel de SO sin afectar la JVM.
///
/// Windows: aplica los atributos +S (System) y +H (Hidden). La combinación
/// "Super Hidden" hace que Explorer NO muestre el directorio aunque el usuario
/// tenga "Mostrar archivos ocultos" activado — sólo se ve si además desmarca
/// "Ocultar archivos protegidos del sistema operativo" (off por default).
/// Solo se marca la carpeta indicada, no su contenido (ver el comentario en el código
/// sobre por qué no se usa /S /D).
///
/// macOS: equivalente con `chflags hidden`. -R no aplica a directorios igual
/// que en Windows, pero el toplevel oculto basta porque Finder no entra a un
/// dir oculto sin ⌘⇧. para revelarlo.
///
/// Linux: convención es prefijo "." que rompería el classpath; no-op aquí.
///
/// El JVM ignora estos flags y sigue leyendo los JARs sin problema — esto es
/// puramente cosmético contra usuarios fisgones en Explorer/Finder.
pub fn mark_hidden(path: &Path) {
    if !path.exists() { return; }
    let p = path.to_string_lossy().into_owned();

    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use std::os::windows::process::CommandExt;
        // Si ya está oculta no se lanza ningún proceso (esto se llama en cada lanzamiento).
        if let Ok(meta) = fs::metadata(path) {
            if !needs_hidden_flag(meta.file_attributes()) { return; }
        }
        let mut cmd = std::process::Command::new("attrib");
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW — sin ventana de consola
        // SIN /S /D: con /S, attrib toma el último componente como PATRÓN y lo busca en la carpeta padre y TODAS sus
        // subcarpetas. Para %LOCALAPPDATA%\.runtime eso era recorrer todo AppData\Local en cada lanzamiento (9-12 s en
        // un equipo rápido, minutos con disco lento o un %TEMP% enorme), con el launcher parado en «Asegurando
        // librerías Fabric». Ocultar la carpeta de arriba basta: Explorer no entra en una carpeta oculta de sistema.
        cmd.args(["+S", "+H", &p]);
        let _ = cmd.output();
    }

    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("chflags").args(["-R", "hidden", &p]).output();
    }

    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        let _ = path; // Linux: noop (renombrar a . rompería el classpath)
    }
}

/// ¿Le falta a la carpeta alguno de los dos atributos (oculto 0x2, sistema 0x4)? Lógica pura para poder probarla.
#[cfg(any(windows, test))]
fn needs_hidden_flag(attrs: u32) -> bool {
    const HIDDEN: u32 = 0x2;
    const SYSTEM: u32 = 0x4;
    attrs & (HIDDEN | SYSTEM) != (HIDDEN | SYSTEM)
}

#[cfg(test)]
mod hidden_tests {
    use super::needs_hidden_flag;

    #[test]
    fn una_carpeta_ya_oculta_de_sistema_no_relanza_attrib() {
        assert!(!needs_hidden_flag(0x2 | 0x4 | 0x10)); // oculta + sistema + directorio
    }

    #[test]
    fn si_falta_cualquiera_de_los_dos_atributos_se_marca() {
        assert!(needs_hidden_flag(0x10)); // directorio normal
        assert!(needs_hidden_flag(0x2 | 0x10)); // solo oculta
        assert!(needs_hidden_flag(0x4 | 0x10)); // solo sistema
    }
}

/// Verifica el checksum SHA1 de un archivo usando lectura en chunks para optimizar memoria
fn verify_asset_checksum(file_path: &Path, expected_hash: &str) -> bool {
    if !file_path.exists() {
        return false;
    }
    
    match fs::File::open(file_path) {
        Ok(file) => {
            let mut reader = BufReader::new(file);
            let mut hasher = Sha1::new();
            let mut buffer = vec![0u8; 8192];
            
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(n) => hasher.update(&buffer[..n]),
                    Err(_) => return false
                }
            }
            
            let computed_hash = format!("{:x}", hasher.finalize());
            computed_hash == expected_hash
        }
        Err(_) => false
    }
}

/// Cuenta recursivamente todos los archivos en un directorio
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

#[derive(Debug, Deserialize)]
pub struct Library {
    #[allow(dead_code)]
    pub name: String,
    #[serde(default)]
    #[allow(dead_code)]
    pub downloads: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
pub struct AssetIndexInfo {
    #[allow(dead_code)]
    pub id: String,
    #[allow(dead_code)]
    pub url: String,
}

#[derive(Debug, Deserialize)]
pub struct VersionLike {
    #[allow(dead_code)]
    pub libraries: Option<Vec<Library>>, // si viene expandido
    #[allow(dead_code)]
    pub asset_index: Option<AssetIndexInfo>,
}

pub fn get_base_dir() -> PathBuf {
    let mut base = if cfg!(target_os = "windows") {
        let mut appdata = std::env::var("APPDATA").unwrap_or_else(|_| String::from(""));
        if appdata.contains("Roamingg") {
            appdata = appdata.replace("Roamingg", "Roaming");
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

fn get_assets_dir() -> PathBuf {
    let mut assets_dir = get_base_dir();
    assets_dir.push("assets");
    assets_dir
}

fn ensure_dir(path: &Path) -> Result<(), String> {
    if !path.exists() { fs::create_dir_all(path).map_err(|e| e.to_string())?; }
    Ok(())
}

pub async fn prepare_libraries<R: tauri::Runtime>(version_json: &serde_json::Value, instance_dir: &Path, window: Option<&tauri::Window<R>>) -> Result<(), String> {
    println!("[assets] Preparando librerías (Optimizado/Paralelo)...");

    if let Some(w) = window {
        let _ = w.emit("download-progress", "Initializing parallel library synchronization...");
    }

    // Las libraries ya no viven dentro de la carpeta de la instancia — se
    // movieron a un runtime cache global por usuario (ver lib.rs::
    // get_libraries_dir). Esto deja la carpeta de la instancia limpia
    // (config/, mods/, saves/) y la cache fuera, en una ruta hashed.
    let instance_id = instance_dir.file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("unknown");
    let libs_dir = crate::get_libraries_dir(instance_id);
    ensure_dir(&libs_dir)?;
    // Marca la base del runtime cache como hidden (defense in depth — el
    // helper ya lo hace la primera vez pero por si algún antivirus o
    // user cleaner le quitó el flag, lo restablecemos).
    if let Some(runtime_base) = libs_dir.parent().and_then(|p| p.parent()) {
        mark_hidden(runtime_base);
    }

    // El schema de Mojang tiene dos formas. Leemos la clave "libraries" si existe.
    let libs = version_json.get("libraries").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    
    // Estructura para tareas de descarga
    struct LibraryTask {
        path: PathBuf,
        url: String,
        expected_size: Option<u64>,
        // G-3: SHA1 que publica Mojang para la librería (downloads.artifact.sha1).
        // Las librerías son parte del classpath de la JVM; sin verificar, una
        // librería manipulada en tránsito ejecuta código. None = sin hash de
        // referencia (formato maven legacy) → se acepta sin verificar.
        expected_sha1: Option<String>,
        name: String,
    }
    
    let mut tasks = Vec::new();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;

    for lib in libs {
        // Formato Mojang: downloads.artifact.url y downloads.artifact.path
        if let Some(downloads) = lib.get("downloads") {
            if let Some(artifact) = downloads.get("artifact") {
                if let (Some(url), Some(path)) = (artifact.get("url").and_then(|u| u.as_str()), artifact.get("path").and_then(|p| p.as_str())) {
                    let target = libs_dir.join(path);
                    let expected_size = artifact.get("size").and_then(|s| s.as_u64());
                    let expected_sha1 = artifact.get("sha1").and_then(|s| s.as_str()).map(|s| s.to_string());

                    tasks.push(LibraryTask {
                        path: target,
                        url: url.to_string(),
                        expected_size,
                        expected_sha1,
                        name: path.to_string(),
                    });
                }
            }
        }
        else if let (Some(name), Some(url)) = (lib.get("name").and_then(|n| n.as_str()), lib.get("url").and_then(|u| u.as_str())) {
            let parts: Vec<&str> = name.split(':').collect();
            if parts.len() >= 3 {
                let group = parts[0].replace('.', "/");
                let artifact = parts[1];
                let version = parts[2];
                let filename = format!("{}-{}.jar", artifact, version);
                let maven_path = format!("{}/{}/{}/{}", group, artifact, version, filename);
                let target = libs_dir.join(&maven_path);
                
                if artifact == "fabric-loader" {
                    println!("[assets]  Procesando fabric-loader versión {} (Síncrono)", version);
                    
                    let target_dir = if let Some(parent) = target.parent() {
                        parent
                    } else {
                        println!("[assets]  No se pudo obtener directorio padre para fabric-loader, continuando...");
                        continue;
                    };
                    
                    // Asegurar directorio
                    if !target_dir.exists() { let _ = fs::create_dir_all(target_dir); }
                    
                    let mut loader_found = false;
                    
                    // Buscar loader existente
                    if target_dir.exists() {
                        if let Ok(entries) = fs::read_dir(target_dir) {
                            for entry in entries.flatten() {
                                let entry_path = entry.path();
                                if let Some(file_name) = entry_path.file_name().and_then(|n| n.to_str()) {
                                    if file_name.contains("fabric-loader") && file_name.contains(&version) && file_name.ends_with(".jar") {
                                        if let Ok(metadata) = fs::metadata(&entry_path) {
                                            if metadata.len() > 0 {
                                                println!("[assets]  Loader custom encontrado: {}", entry_path.display());
                                                loader_found = true;
                                                break;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    
                    if !loader_found && target.exists() {
                         if let Ok(metadata) = fs::metadata(&target) {
                            if metadata.len() > 0 {
                                println!("[assets]  Loader encontrado en ruta esperada");
                                loader_found = true;
                            }
                        }
                    }
                    
                    if !loader_found {
                        let local_target = target_dir.join(format!("fabric-loader-{}+local.jar", version));
                        if local_target.exists() && fs::metadata(&local_target).map(|m| m.len() > 0).unwrap_or(false) {
                             println!("[assets]  Loader custom +local encontrado");
                             loader_found = true;
                        }
                    }
                    
                    if !loader_found {
                        println!("[assets]  Loader {} no encontrado. Intentando descargarlo del servidor...", version);
                        let instance_id = instance_dir.file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or("unknown");
                        
                         let server_url = crate::get_server_url(); // G-1/M4: release siempre oficial
                         let ensure_url = format!("{}/api/instances/{}/ensure-loader", server_url, instance_id);
                         
                         if let Ok(response) = client.post(&ensure_url)
                            .json(&serde_json::json!({ "loaderVersion": version }))
                            .header("x-staff", "TauriClient")
                            .send()
                            .await 
                        {
                            if response.status().is_success() {
                                if let Ok(result) = response.json::<serde_json::Value>().await {
                                     if let Some(download_url) = result.get("downloadUrl").and_then(|u| u.as_str()) {
                                         println!("[assets]  Descargando loader custom...");
                                         let full_download_url = if download_url.starts_with("http") { download_url.to_string() } else { format!("{}{}", server_url, download_url) };
                                         
                                         if let Ok(dl_resp) = client.get(&full_download_url).send().await {
                                             if dl_resp.status().is_success() {
                                                 if let Ok(bytes) = dl_resp.bytes().await {
                                                     let file_name = result.get("fileName").and_then(|n| n.as_str()).map(|s| s.to_string()).unwrap_or_else(|| format!("fabric-loader-{}.jar", version));
                                                     let loader_path = target_dir.join(&file_name);
                                                     if fs::write(&loader_path, &bytes).is_ok() {
                                                          println!("[assets]  Loader custom descargado: {}", file_name);
                                                          loader_found = true;
                                                     }
                                                 }
                                             }
                                         }
                                     }
                                }
                            }
                        }
                    }
                    
                    if !loader_found {
                         println!("[assets]  Falló descarga de loader custom. Intentando Maven...");
                         // Add to tasks to try maven download as fallback
                         let download_url = format!("{}{}", url, maven_path);
                         tasks.push(LibraryTask {
                             path: target,
                             url: download_url,
                             expected_size: None,
                             expected_sha1: None,
                             name: maven_path,
                        });
                    }
                } else {
                    let download_url = format!("{}{}", url, maven_path);
                    tasks.push(LibraryTask {
                         path: target,
                         url: download_url,
                         expected_size: None,
                         expected_sha1: None,
                         name: maven_path,
                    });
                }
            }
        }
    }
    
    // Ejecutar descargas en paralelo
    let total_libs = tasks.len();
    println!("[assets]  Iniciando descarga paralela para {} librerías...", total_libs);
    
    let queue = Arc::new(Mutex::new(tasks));
    let downloaded = Arc::new(AtomicUsize::new(0));
    let skipped = Arc::new(AtomicUsize::new(0));
    let failed = Arc::new(AtomicUsize::new(0));
    let processed = Arc::new(AtomicUsize::new(0));
    
    let num_workers = 50; // Aumentado para mayor velocidad
    let mut handles = Vec::new();
    
    // Canal para reportar progreso
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let tx = Arc::new(tx);
    
    // UI updater
    if let Some(w) = window {
        let w_clone = w.clone();
        tokio::spawn(async move {
            while let Some(msg) = rx.recv().await {
                let _ = w_clone.emit("download-progress", msg);
            }
        });
    }
    
    for _ in 0..num_workers {
        let queue = queue.clone();
        let downloaded = downloaded.clone();
        let skipped = skipped.clone();
        let failed = failed.clone();
        let processed = processed.clone();
        let client = client.clone();
        let tx_clone = tx.clone();
        
        handles.push(tokio::spawn(async move {
            'lib_worker_loop: loop {
                if crate::ABORT_FLAG.load(Ordering::SeqCst) {
                    break 'lib_worker_loop;
                }
                let task = {
                    let mut lock = queue.lock().unwrap();
                    lock.pop()
                };
                
                match task {
                    Some(task) => {
                        if crate::ABORT_FLAG.load(Ordering::SeqCst) {
                            break 'lib_worker_loop;
                        }
                         let parent = task.path.parent().unwrap();
                         if !parent.exists() { let _ = tokio::fs::create_dir_all(parent).await; }
                         
                         // Verificar existencia y tamaño (si existe validación)
                         let mut needs_download = true;
                         if task.path.exists() {
                             if let Ok(meta) = fs::metadata(&task.path) {
                                 if meta.len() > 0 {
                                     // G-3: si Mojang dio SHA1, verificar el
                                     // archivo existente; si no coincide (cache
                                     // envenenado / corrupción) re-descargar.
                                     match &task.expected_sha1 {
                                         Some(exp) if !verify_asset_checksum(&task.path, exp) => {
                                             println!("[assets] Librería {} no verifica SHA1, re-descargando", task.name);
                                             let _ = fs::remove_file(&task.path);
                                         }
                                         _ => { needs_download = false; }
                                     }
                                 } else {
                                     let _ = fs::remove_file(&task.path);
                                 }
                             }
                         }

                         if !needs_download {
                             skipped.fetch_add(1, Ordering::Relaxed);
                         } else {
                             let mut success = false;
                             let mut retries = 3;
                             while retries > 0 && !success {
                                 if crate::ABORT_FLAG.load(Ordering::SeqCst) {
                                     break 'lib_worker_loop;
                                 }

                                 let mut download_url = task.url.clone();
                                 if retries < 3 {
                                     if download_url.contains("maven.fabricmc.net") && download_url.contains("org/ow2/asm") {
                                         download_url = download_url.replace("https://maven.fabricmc.net/", "https://repo1.maven.org/maven2/");
                                         println!("[assets] Retrying with Maven Central fallback for ASM: {}", download_url);
                                     }
                                 }

                                 match client.get(&download_url).send().await {
                                     Ok(resp) if resp.status().is_success() => {
                                         if let Ok(bytes) = resp.bytes().await {
                                             if !bytes.is_empty() {
                                                 if let Some(expected) = task.expected_size {
                                                     if bytes.len() as u64 != expected {
                                                         // Log warning but accept file usually
                                                     }
                                                 }
                                                 // G-3: verificar SHA1 de Mojang ANTES de aceptar
                                                 // la librería en el classpath. Si no coincide, no
                                                 // marcar success → reintenta / falla (no se usa).
                                                 let sha1_ok = match &task.expected_sha1 {
                                                     Some(exp) => {
                                                         use sha1::{Sha1, Digest as _};
                                                         let mut h = Sha1::new();
                                                         h.update(&bytes);
                                                         let got = format!("{:x}", h.finalize());
                                                         if got.eq_ignore_ascii_case(exp) { true }
                                                         else {
                                                             eprintln!("[G-3] Librería {} SHA1 no coincide (esp {} got {}) — rechazada", task.name, exp, got);
                                                             false
                                                         }
                                                     }
                                                     None => true,
                                                 };
                                                 if sha1_ok && tokio::fs::write(&task.path, &bytes).await.is_ok() {
                                                     success = true;
                                                     downloaded.fetch_add(1, Ordering::Relaxed);
                                                 }
                                             }
                                         }
                                     }
                                     _ => {}
                                 }
                                 if !success {
                                     retries -= 1;
                                     if retries > 0 { tokio::time::sleep(std::time::Duration::from_millis(500)).await; }
                                 }
                             }
                             if !success {
                                 println!("[assets]  Falló descarga de librería: {}", task.name);
                                 failed.fetch_add(1, Ordering::Relaxed);
                             }
                         }
                        
                        // Reporte de progreso
                        let current = processed.fetch_add(1, Ordering::Relaxed) + 1;
                         if current % 10 == 0 || current == total_libs {
                             let percent = (current as f64 / total_libs as f64 * 100.0) as u32;
                             let file_name = task.path.file_name().and_then(|n| n.to_str()).unwrap_or(&task.name);
                             let msg = format!("Downloading libraries: {}/{} ({}%) - Processing: {}", current, total_libs, percent, file_name);
                             let _ = tx_clone.send(msg);
                         }
                    }
                    None => break 'lib_worker_loop,
                }
            }
        }));
    }
    
    for handle in handles { let _ = handle.await; }
    
    if crate::ABORT_FLAG.load(Ordering::SeqCst) {
        return Err("Operación cancelada por el usuario".to_string());
    }
    
    println!("[assets]  Librerías completadas. Descargadas: {}, Saltadas: {}, Fallidas: {}", 
        downloaded.load(Ordering::Relaxed), skipped.load(Ordering::Relaxed), failed.load(Ordering::Relaxed));
    
    Ok(())
}

/// Descarga robusta de assets siguiendo el patrón de minecraft-java-core
pub async fn download_assets_robust<R: tauri::Runtime>(version_json: &serde_json::Value, _instance_dir: &Path, window: Option<&tauri::Window<R>>) -> Result<(), String> {
    println!("[assets] Iniciando descarga robusta de assets (Paralelizada)...");
    
    if let Some(w) = window {
        let _ = w.emit("download-progress", "Analyzing asset index and mapping resources...");
    }
    
    if let Some(asset_index) = version_json.get("assetIndex") {
        if let (Some(url), Some(id)) = (asset_index.get("url").and_then(|u| u.as_str()), asset_index.get("id").and_then(|i| i.as_str())) {
            let assets_dir = get_assets_dir();
            ensure_dir(&assets_dir)?;
            let indexes = assets_dir.join("indexes");
            ensure_dir(&indexes)?;
            let index_path = indexes.join(format!("{}.json", id));
            
            // 1. Descargar el índice de assets (siempre verificar/descargar)
            println!("[assets] Verificando índice de assets: {}", id);
            let client = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(30))
                .build()
                .map_err(|e| e.to_string())?;
            
            if !index_path.exists() {
                println!("[assets] Descargando índice de assets desde: {}", url);
                let bytes = client.get(url).send().await.map_err(|e| e.to_string())?.bytes().await.map_err(|e| e.to_string())?;
                fs::write(&index_path, &bytes).map_err(|e| e.to_string())?;
                println!("[assets]  Índice de assets guardado: {} ({} bytes)", index_path.display(), bytes.len());
            } else {
                println!("[assets]  Índice de assets ya existe: {}", index_path.display());
            }
            
            // 2. Leer el índice y descargar TODOS los assets
            println!("[assets] Leyendo índice de assets...");
            let index_content = fs::read_to_string(&index_path).map_err(|e| e.to_string())?;
            let asset_index_json: serde_json::Value = serde_json::from_str(&index_content)
                .map_err(|e| format!("Error parseando índice de assets: {}", e))?;
            
            if let Some(objects) = asset_index_json.get("objects").and_then(|o| o.as_object()) {
                println!("[assets]  Índice de assets parseado correctamente: {} objetos encontrados", objects.len());
                
                // Contar métricas previas
                let mut textures_count = 0;
                let mut sounds_count = 0;
                
                for asset_path in objects.keys() {
                    let path_str = asset_path.as_str();
                    if path_str.contains("textures/") { textures_count += 1; }
                    else if path_str.contains("sounds/") { sounds_count += 1; }
                }
                println!("[assets]  Texturas: {}, Sonidos: {}", textures_count, sounds_count);

                let objects_dir = assets_dir.join("objects");
                ensure_dir(&objects_dir)?;
                
                // Estructura para la tarea
                struct AssetTask {
                    path: PathBuf,
                    hash: String,
                    url: String,
                    name: String,
                }

                let mut tasks = Vec::with_capacity(objects.len());
                
                for (asset_path, asset_info) in objects {
                    if let Some(hash) = asset_info.get("hash").and_then(|h| h.as_str()) {
                        let hash_prefix = &hash[..2];
                        let asset_file_path = objects_dir.join(hash_prefix).join(hash);
                        let asset_url = format!("https://resources.download.minecraft.net/{}/{}", hash_prefix, hash);
                        
                        tasks.push(AssetTask {
                            path: asset_file_path,
                            hash: hash.to_string(),
                            url: asset_url,
                            name: asset_path.clone(),
                        });
                    }
                }

                let total_assets = tasks.len();
                println!("[assets]  Preparando descarga paralela para {} assets...", total_assets);
                
                let queue = Arc::new(Mutex::new(tasks));
                // Contadores atómicos
                let downloaded = Arc::new(AtomicUsize::new(0));
                let skipped = Arc::new(AtomicUsize::new(0));
                let failed = Arc::new(AtomicUsize::new(0));
                let processed = Arc::new(AtomicUsize::new(0));
                
                let num_workers = 64; // Número de descargas simultáneas (Aumentado para mejor rendimiento)
                let mut handles = Vec::new();
                
                // Cliente HTTP compartido (Reqwest Client es clone-friendly y usa pool interno)
                let client = reqwest::Client::builder()
                    .timeout(std::time::Duration::from_secs(60))
                    .build()
                    .map_err(|e| e.to_string())?;

                // Copia del window para el closure (no podemos pasar &Window directamente a 'static threads)
                // Solución: Usar un canal o emitir desde el main thread.
                // Como tauri::Window es Clone. Pero recibimos Option<&Window>. 
                // Mejor estrategia: Pasar msg por channel mpsc y emitir en el loop principal.
                
                let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
                let tx = Arc::new(tx);

                // Spawnear tarea de reporte de progreso
                if let Some(w) = window {
                    let w_clone = w.clone();
                    tokio::spawn(async move {
                        while let Some(msg) = rx.recv().await {
                            let _ = w_clone.emit("download-progress", msg);
                        }
                    });
                }
                
                for _i in 0..num_workers {
                    let queue = queue.clone();
                    let downloaded = downloaded.clone();
                    let skipped = skipped.clone();
                    let failed = failed.clone();
                    let processed = processed.clone();
                    let client = client.clone();
                    let tx_clone = tx.clone(); // Clone ARC
                    
                    handles.push(tokio::spawn(async move {
                        'worker_loop: loop {
                            // Check abort before picking task
                            if crate::ABORT_FLAG.load(Ordering::SeqCst) {
                                break 'worker_loop;
                            }

                            // Extraer tarea de la cola
                            let task = {
                                let mut lock = queue.lock().unwrap();
                                lock.pop()
                            };
                            
                            match task {
                                Some(task) => {
                                    if crate::ABORT_FLAG.load(Ordering::SeqCst) {
                                        break 'worker_loop;
                                    }
                                    // 1. Verificar si existe y es válido
                                    let path_clone = task.path.clone();
                                    let hash_clone = task.hash.clone();
                                    
                                    // Usar spawn_blocking para operaciones de disco pesadas (checksum)
                                    let needs_download = tokio::task::spawn_blocking(move || {
                                        if path_clone.exists() {
                                            if !verify_asset_checksum(&path_clone, &hash_clone) {
                                                let _ = fs::remove_file(&path_clone);
                                                true
                                            } else {
                                                false
                                            }
                                        } else {
                                            true
                                        }
                                    }).await.unwrap_or(true); // Si falla spawn, asumir que necesita descargar
                                    
                                    // Check abort after blocking task
                                    if crate::ABORT_FLAG.load(Ordering::SeqCst) {
                                        break 'worker_loop;
                                    }
                                    
                                    if !needs_download {
                                        skipped.fetch_add(1, Ordering::Relaxed);
                                    } else {
                                        // 2. Descargar
                                        if let Some(parent) = task.path.parent() {
                                            let _ = tokio::fs::create_dir_all(parent).await;
                                        }
                                        
                                        let mut success = false;
                                        let mut retries = 3;
                                        while retries > 0 && !success {
                                            if crate::ABORT_FLAG.load(Ordering::SeqCst) {
                                                break 'worker_loop;
                                            }

                                            match client.get(&task.url).send().await {
                                                Ok(resp) if resp.status().is_success() => {
                                                    match resp.bytes().await {
                                                        Ok(bytes) => {
                                                            if let Ok(_) = tokio::fs::write(&task.path, &bytes).await {
                                                                downloaded.fetch_add(1, Ordering::Relaxed);
                                                                success = true;
                                                            }
                                                        }
                                                        Err(_) => {}
                                                    }
                                                }
                                                _ => {}
                                            }
                                            
                                            if !success {
                                                retries -= 1;
                                                if retries > 0 {
                                                    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                                                }
                                            }
                                        }
                                        
                                        if !success {
                                            println!("[assets]  Falló descarga de asset: {}", task.name);
                                            failed.fetch_add(1, Ordering::Relaxed);
                                        }
                                    }
                                    
                                     // Reporte de progreso periódico
                                     let current_processed = processed.fetch_add(1, Ordering::Relaxed) + 1;
                                     if current_processed % 10 == 0 || current_processed == total_assets { 
                                         let percent = (current_processed as f64 / total_assets as f64 * 100.0) as u32;
                                         let file_name = task.path.file_name().and_then(|n| n.to_str()).unwrap_or(&task.name);
                                         let msg = format!("Downloading assets: {}/{} ({}%) - Fetching: {}", current_processed, total_assets, percent, file_name);
                                         let _ = tx_clone.send(msg);
                                     }
                                }
                                None => break 'worker_loop, // Cola vacía
                            }
                        }
                    }));

                }
                
                // Esperar a que terminen todos los workers
                for handle in handles {
                    let _ = handle.await;
                }
                
                if crate::ABORT_FLAG.load(Ordering::SeqCst) {
                    return Err("Operación cancelada por el usuario".to_string());
                }
                
                println!("[assets]  Descarga paralela completada:");
                println!("[assets]   - Descargados: {}", downloaded.load(Ordering::Relaxed));
                println!("[assets]   - Teniamos: {}", skipped.load(Ordering::Relaxed));
                println!("[assets]   - Fallidos: {}", failed.load(Ordering::Relaxed));
                
                let final_objects_count = count_files_recursive(&objects_dir);
                if final_objects_count < 1000 {
                     println!("[assets]  ADVERTENCIA: Pocos assets en objects/ ({}).", final_objects_count);
                }
                
            } else {
                println!("[assets] No se encontraron objetos en el índice de assets");
            }
        }
    } else {
        println!("[assets] No se encontró assetIndex en el version.json");
    }
    
    Ok(())
}

/// Fuerza la descarga de todos los assets de sonido
pub async fn force_download_all_sound_assets(version_json: &serde_json::Value, _instance_dir: &Path) -> Result<(), String> {
    println!("[assets] Forzando descarga de todos los assets de sonido...");
    
    if let Some(asset_index) = version_json.get("assetIndex") {
        if let (Some(url), Some(id)) = (asset_index.get("url").and_then(|u| u.as_str()), asset_index.get("id").and_then(|i| i.as_str())) {
            let assets_dir = get_assets_dir();
            ensure_dir(&assets_dir)?;
            let indexes = assets_dir.join("indexes");
            ensure_dir(&indexes)?;
            let index_path = indexes.join(format!("{}.json", id));
            
            // Descargar el índice si no existe
            if !index_path.exists() {
                println!("[assets] Descargando índice de assets para sonidos...");
                let client = reqwest::Client::new();
                let bytes = client.get(url).send().await.map_err(|e| e.to_string())?.bytes().await.map_err(|e| e.to_string())?;
                fs::write(&index_path, &bytes).map_err(|e| e.to_string())?;
            }
            
            // Leer el índice y descargar solo sonidos
            let index_content = fs::read_to_string(&index_path).map_err(|e| e.to_string())?;
            let asset_index_json: serde_json::Value = serde_json::from_str(&index_content)
                .map_err(|e| format!("Error parseando índice de assets: {}", e))?;
            
            if let Some(objects) = asset_index_json.get("objects").and_then(|o| o.as_object()) {
                let client = reqwest::Client::new();
                let objects_dir = assets_dir.join("objects");
                ensure_dir(&objects_dir)?;
                
                let mut downloaded_count = 0;
                let mut skipped_count = 0;
                
                for (asset_path, asset_info) in objects {
                    if crate::ABORT_FLAG.load(Ordering::SeqCst) { return Err("Descarga de sonidos cancelada".to_string()); }
                    // Solo descargar archivos de sonido
                    if asset_path.starts_with("sounds/") {
                        if let Some(hash) = asset_info.get("hash").and_then(|h| h.as_str()) {
                            let hash_prefix = &hash[..2];
                            let asset_file_path = objects_dir.join(hash_prefix).join(hash);
                            
                            let needs_download = if asset_file_path.exists() {
                                if !verify_asset_checksum(&asset_file_path, hash) {
                                    println!("[assets]  Sonido {} tiene checksum inválido, re-descargando...", asset_path);
                                    if let Err(e) = fs::remove_file(&asset_file_path) {
                                        println!("[assets]  Error eliminando sonido corrupto: {}", e);
                                    }
                                    true
                                } else {
                                    false
                                }
                            } else {
                                true
                            };
                            
                            if needs_download {
                                if let Some(parent) = asset_file_path.parent() {
                                    ensure_dir(parent)?;
                                }
                                
                                let asset_url = format!("https://resources.download.minecraft.net/{}/{}", hash_prefix, hash);
                                
                                match client.get(&asset_url).send().await {
                                    Ok(response) => {
                                        if response.status().is_success() {
                                            match response.bytes().await {
                                                Ok(bytes) => {
                                                    if let Err(e) = fs::write(&asset_file_path, &bytes) {
                                                        println!("[assets] Error guardando sonido {}: {}", asset_path, e);
                                                    } else {
                                                        downloaded_count += 1;
                                                        if downloaded_count % 50 == 0 {
                                                            println!("[assets] Descargados {} archivos de sonido...", downloaded_count);
                                                        }
                                                    }
                                                }
                                                Err(e) => {
                                                    println!("[assets] Error leyendo respuesta para sonido {}: {}", asset_path, e);
                                                }
                                            }
                                        } else {
                                            println!("[assets] Error HTTP {} para sonido: {}", response.status(), asset_path);
                                        }
                                    }
                                    Err(e) => {
                                        println!("[assets] Error descargando sonido {}: {}", asset_path, e);
                                    }
                                }
                            } else {
                                skipped_count += 1;
                            }
                        }
                    }
                }
                
                println!("[assets] Descarga de sonidos completada:");
                println!("[assets] - Sonidos descargados: {}", downloaded_count);
                println!("[assets] - Sonidos ya existentes: {}", skipped_count);
            }
        }
    }
    
    Ok(())
}

/// Asegura que los assets críticos estén disponibles
pub async fn ensure_critical_assets(version_json: &serde_json::Value, _instance_dir: &Path) -> Result<(), String> {
    println!("[assets] Asegurando assets críticos...");
    
    // Verificar que la carpeta de assets existe
    let assets_dir = get_assets_dir();
    if !assets_dir.exists() {
        println!("[assets] Carpeta de assets no existe, creando...");
        ensure_dir(&assets_dir)?;
    }
    
    // Verificar que el índice de assets existe
    if let Some(asset_index) = version_json.get("assetIndex") {
        if let Some(id) = asset_index.get("id").and_then(|i| i.as_str()) {
            let indexes = assets_dir.join("indexes");
            let index_path = indexes.join(format!("{}.json", id));
            
            if !index_path.exists() {
                println!("[assets] Índice de assets crítico faltante, descargando...");
                if let Some(url) = asset_index.get("url").and_then(|u| u.as_str()) {
        let client = reqwest::Client::new();
        let bytes = client.get(url).send().await.map_err(|e| e.to_string())?.bytes().await.map_err(|e| e.to_string())?;
                    ensure_dir(&indexes)?;
                    fs::write(&index_path, &bytes).map_err(|e| e.to_string())?;
                    println!("[assets] Índice de assets crítico descargado");
                }
            }
        }
    }
    
    // Verificar que la carpeta de objetos existe
    let objects_dir = assets_dir.join("objects");
    if !objects_dir.exists() {
        println!("[assets] Carpeta de objetos no existe, creando...");
        ensure_dir(&objects_dir)?;
    }
    
    println!("[assets] Assets críticos verificados");
    Ok(())
}




pub async fn prepare_assets(version_json: &serde_json::Value, _instance_dir: &Path) -> Result<(), String> {
    println!("[assets] Iniciando descarga de assets esenciales...");
    
    if let Some(asset_index) = version_json.get("assetIndex") {
        if let (Some(url), Some(id)) = (asset_index.get("url").and_then(|u| u.as_str()), asset_index.get("id").and_then(|i| i.as_str())) {
            let assets_dir = get_assets_dir();
            ensure_dir(&assets_dir)?;
            let indexes = assets_dir.join("indexes");
            ensure_dir(&indexes)?;
            let index_path = indexes.join(format!("{}.json", id));
            
            // 1. Descargar el índice de assets si no existe
            if !index_path.exists() {
                println!("[assets] Descargando índice de assets: {}", url);
                let client = reqwest::Client::new();
                let bytes = client.get(url).send().await.map_err(|e| e.to_string())?.bytes().await.map_err(|e| e.to_string())?;
                fs::write(&index_path, &bytes).map_err(|e| e.to_string())?;
                println!("[assets] Índice de assets guardado: {}", index_path.display());
            } else {
                println!("[assets] Índice de assets ya existe: {}", index_path.display());
            }
            
            // 2. Leer el índice y descargar solo assets esenciales
            let index_content = fs::read_to_string(&index_path).map_err(|e| e.to_string())?;
            let asset_index_json: serde_json::Value = serde_json::from_str(&index_content)
                .map_err(|e| format!("Error parseando índice de assets: {}", e))?;
            
            // 3. Definir patrones de assets esenciales
            let essential_patterns = [
                "sounds/",           // Todos los sonidos
                "textures/gui/",     // Interfaz de usuario
                "textures/gui/title/", // Pantalla de título
                "textures/gui/panorama/", // Panoramas del menú
                "textures/gui/background/", // Fondos
                "textures/entity/",  // Entidades básicas
                "textures/block/",   // Bloques básicos
                "textures/item/",    // Items básicos
                "textures/particle/", // Partículas
                "textures/environment/", // Entorno
                "textures/misc/",    // Misceláneos
                "textures/font/",    // Fuentes
                "lang/",             // Archivos de idioma
                "pack.mcmeta",       // Metadatos del pack
                "pack.png",          // Icono del pack
                "icons/",            // Iconos del juego (incluyendo icon_16x16.png)
            ];
            
            if let Some(objects) = asset_index_json.get("objects").and_then(|o| o.as_object()) {
                let client = reqwest::Client::new();
                let objects_dir = assets_dir.join("objects");
                ensure_dir(&objects_dir)?;
                
                let mut downloaded_count = 0;
                let mut skipped_count = 0;
                let mut total_essential = 0;
                
                // Contar assets esenciales primero
                for asset_path in objects.keys() {
                    if essential_patterns.iter().any(|pattern| asset_path.starts_with(pattern)) {
                        total_essential += 1;
                    }
                }
                
                println!("[assets] Encontrados {} assets esenciales de {} totales", total_essential, objects.len());
                
                for (asset_path, asset_info) in objects {
                    // Solo descargar assets esenciales
                    if essential_patterns.iter().any(|pattern| asset_path.starts_with(pattern)) {
                        if let Some(hash) = asset_info.get("hash").and_then(|h| h.as_str()) {
                            let hash_prefix = &hash[..2];
                            let asset_file_path = objects_dir.join(hash_prefix).join(hash);
                            
                            if !asset_file_path.exists() {
                                if let Some(parent) = asset_file_path.parent() {
                                    ensure_dir(parent)?;
                                }
                                
                                let asset_url = format!("https://resources.download.minecraft.net/{}/{}", hash_prefix, hash);
                                
                                match client.get(&asset_url).send().await {
                                    Ok(response) => {
                                        if response.status().is_success() {
                                            match response.bytes().await {
                                                Ok(bytes) => {
                                                    if let Err(e) = fs::write(&asset_file_path, &bytes) {
                                                        println!("[assets] Error guardando asset esencial {}: {}", asset_path, e);
                                                    } else {
                                                        downloaded_count += 1;
                                                        if downloaded_count % 50 == 0 {
                                                            println!("[assets] Descargados {} assets esenciales...", downloaded_count);
                                                        }
                                                    }
                                                }
                                                Err(e) => {
                                                    println!("[assets] Error leyendo respuesta para {}: {}", asset_path, e);
                                                }
                                            }
                                        } else {
                                            println!("[assets] Error HTTP {} para asset esencial: {}", response.status(), asset_path);
                                        }
                                    }
                                    Err(e) => {
                                        println!("[assets] Error descargando asset esencial {}: {}", asset_path, e);
                                    }
                                }
                            } else {
                                skipped_count += 1;
                            }
                        }
                    }
                }
                
                println!("[assets] Descarga de assets esenciales completada:");
                println!("[assets] - Assets esenciales descargados: {}", downloaded_count);
                println!("[assets] - Assets esenciales ya existentes: {}", skipped_count);
                println!("[assets] - Total esenciales procesados: {}", downloaded_count + skipped_count);
            } else {
                println!("[assets] No se encontraron objetos en el índice de assets");
            }
        }
    } else {
        println!("[assets] No se encontró assetIndex en el version.json");
    }
    
    Ok(())
}

/// Descarga solo los assets esenciales para el inicio del juego (sonidos, panorámicas, etc.)
pub async fn prepare_essential_assets(version_json: &serde_json::Value, _instance_dir: &Path) -> Result<(), String> {
    println!("[assets] Descargando assets esenciales para el inicio...");
    
    if let Some(asset_index) = version_json.get("assetIndex") {
        if let (Some(url), Some(id)) = (asset_index.get("url").and_then(|u| u.as_str()), asset_index.get("id").and_then(|i| i.as_str())) {
            let assets_dir = get_assets_dir();
            ensure_dir(&assets_dir)?;
            let indexes = assets_dir.join("indexes");
            ensure_dir(&indexes)?;
            let index_path = indexes.join(format!("{}.json", id));
            
            // 1. Descargar el índice de assets si no existe
            if !index_path.exists() {
                println!("[assets] Descargando índice de assets: {}", url);
                let client = reqwest::Client::new();
                let bytes = client.get(url).send().await.map_err(|e| e.to_string())?.bytes().await.map_err(|e| e.to_string())?;
                fs::write(&index_path, &bytes).map_err(|e| e.to_string())?;
            }
            
            // 2. Leer el índice y descargar solo assets esenciales
            let index_content = fs::read_to_string(&index_path).map_err(|e| e.to_string())?;
            let asset_index_json: serde_json::Value = serde_json::from_str(&index_content)
                .map_err(|e| format!("Error parseando índice de assets: {}", e))?;
            
            // 3. Definir patrones de assets esenciales
            let essential_patterns = [
                "sounds/",           // Todos los sonidos
                "textures/gui/",     // Interfaz de usuario
                "textures/gui/title/", // Pantalla de título
                "textures/gui/panorama/", // Panoramas del menú
                "textures/gui/background/", // Fondos
                "textures/entity/",  // Entidades básicas
                "textures/block/",   // Bloques básicos
                "textures/item/",    // Items básicos
                "textures/particle/", // Partículas
                "textures/environment/", // Entorno
                "textures/misc/",    // Misceláneos
                "textures/font/",    // Fuentes
                "lang/",             // Archivos de idioma
                "pack.mcmeta",       // Metadatos del pack
                "pack.png",          // Icono del pack
                "icons/",            // Iconos del juego (incluyendo icon_16x16.png)
            ];
            
            if let Some(objects) = asset_index_json.get("objects").and_then(|o| o.as_object()) {
                let client = reqwest::Client::new();
                let objects_dir = assets_dir.join("objects");
                ensure_dir(&objects_dir)?;
                
                let mut downloaded_count = 0;
                let mut skipped_count = 0;
                let mut total_essential = 0;
                
                // Contar assets esenciales primero
                for asset_path in objects.keys() {
                    if essential_patterns.iter().any(|pattern| asset_path.starts_with(pattern)) {
                        total_essential += 1;
                    }
                }
                
                println!("[assets] Encontrados {} assets esenciales de {} totales", total_essential, objects.len());
                
                for (asset_path, asset_info) in objects {
                    // Solo descargar assets esenciales
                    if essential_patterns.iter().any(|pattern| asset_path.starts_with(pattern)) {
                        if let Some(hash) = asset_info.get("hash").and_then(|h| h.as_str()) {
                            let hash_prefix = &hash[..2];
                            let asset_file_path = objects_dir.join(hash_prefix).join(hash);
                            
                            let needs_download = if asset_file_path.exists() {
                                if !verify_asset_checksum(&asset_file_path, hash) {
                                    println!("[assets]  Asset esencial {} tiene checksum inválido, re-descargando...", asset_path);
                                    if let Err(e) = fs::remove_file(&asset_file_path) {
                                        println!("[assets]  Error eliminando asset corrupto: {}", e);
                                    }
                                    true
                                } else {
                                    false
                                }
                            } else {
                                true
                            };
                            
                            if needs_download {
                                if let Some(parent) = asset_file_path.parent() {
                                    ensure_dir(parent)?;
                                }
                                
                                let asset_url = format!("https://resources.download.minecraft.net/{}/{}", hash_prefix, hash);
                                
                                    match client.get(&asset_url).send().await {
                                        Ok(response) => {
                                            if response.status().is_success() {
                                                match response.bytes().await {
                                                    Ok(bytes) => {
                                                            if let Err(e) = fs::write(&asset_file_path, &bytes) {
                                                        println!("[assets] Error guardando asset esencial {}: {}", asset_path, e);
                                                            } else {
                                                                downloaded_count += 1;
                                                        if downloaded_count % 50 == 0 {
                                                            println!("[assets] Descargados {} assets esenciales...", downloaded_count);
                                                                }
                                                        }
                                                    }
                                                    Err(e) => {
                                                    println!("[assets] Error leyendo respuesta para {}: {}", asset_path, e);
                                                    }
                                                }
                                            } else {
                                            println!("[assets] Error HTTP {} para asset esencial: {}", response.status(), asset_path);
                                            }
                                        }
                                        Err(e) => {
                                        println!("[assets] Error descargando asset esencial {}: {}", asset_path, e);
                                    }
                                }
                            } else {
                                skipped_count += 1;
                            }
                        }
                    }
                }
                
                println!("[assets] Descarga de assets esenciales completada:");
                println!("[assets] - Assets esenciales descargados: {}", downloaded_count);
                println!("[assets] - Assets esenciales ya existentes: {}", skipped_count);
                println!("[assets] - Total esenciales procesados: {}", downloaded_count + skipped_count);
            }
        }
    }
    
    Ok(())
}

/// Crea la estructura virtual de assets que Minecraft espera
/// Esta función crea enlaces simbólicos desde la estructura objects/ a la estructura que Minecraft espera
pub async fn create_virtual_assets_structure(version_json: &serde_json::Value, _instance_dir: &Path) -> Result<(), String> {
    println!("[assets] Creando estructura virtual de assets...");
    
    if let Some(asset_index) = version_json.get("assetIndex") {
        if let Some(id) = asset_index.get("id").and_then(|i| i.as_str()) {
            let assets_dir = get_assets_dir();
            let virtual_dir = assets_dir.join("virtual").join(id);
            let objects_dir = assets_dir.join("objects");
            let indexes_dir = assets_dir.join("indexes");
            
            // Crear directorios necesarios
            ensure_dir(&virtual_dir)?;
            
            // Leer el índice de assets
            let index_path = indexes_dir.join(format!("{}.json", id));
            if !index_path.exists() {
                return Err("Índice de assets no encontrado. Ejecuta la descarga de assets primero.".to_string());
            }
            
            let index_content = fs::read_to_string(&index_path).map_err(|e| e.to_string())?;
            let asset_index_json: serde_json::Value = serde_json::from_str(&index_content)
                .map_err(|e| format!("Error parseando índice de assets: {}", e))?;
            
            if let Some(objects) = asset_index_json.get("objects").and_then(|o| o.as_object()) {
                let mut created_count = 0;
                let mut skipped_count = 0;
                
                for (asset_path, asset_info) in objects {
                    if let Some(hash) = asset_info.get("hash").and_then(|h| h.as_str()) {
                        let hash_prefix = &hash[..2];
                        let source_file = objects_dir.join(hash_prefix).join(hash);
                        let virtual_file = virtual_dir.join(asset_path);
                        
                        if source_file.exists() {
                            // Crear directorio padre si no existe
                            if let Some(parent) = virtual_file.parent() {
                                ensure_dir(parent)?;
                            }
                            
                            // Crear enlace simbólico o copia del archivo
                            #[cfg(target_os = "windows")]
                            let symlink_result = std::os::windows::fs::symlink_file(&source_file, &virtual_file);
                            
                            #[cfg(not(target_os = "windows"))]
                            let symlink_result = std::os::unix::fs::symlink(&source_file, &virtual_file);
                            
                            if let Err(_) = symlink_result {
                                // Si falla el enlace simbólico, copiar el archivo
                                if let Err(e) = fs::copy(&source_file, &virtual_file) {
                                    println!("[assets] Error copiando asset {}: {}", asset_path, e);
                                } else {
                                    created_count += 1;
                                }
                            } else {
                                created_count += 1;
                            }
                        } else {
                            skipped_count += 1;
                        }
                    }
                }
                
                println!("[assets] Estructura virtual creada:");
                println!("[assets] - Archivos enlazados/copiados: {}", created_count);
                println!("[assets] - Archivos omitidos (no encontrados): {}", skipped_count);
            }
        }
    }
    
    Ok(())
}

/// Verifica que la estructura de assets esté lista
/// Minecraft crea la estructura virtual automáticamente, solo verificamos que objects/ e indexes/ existan
pub async fn ensure_assets_structure(version_json: &serde_json::Value, _instance_dir: &Path) -> Result<(), String> {
    println!("[assets] Verificando estructura de assets...");
    
    let assets_dir = get_assets_dir();
    let objects_dir = assets_dir.join("objects");
    let indexes_dir = assets_dir.join("indexes");
    
    // Verificar que los directorios base existen
    if !objects_dir.exists() {
        println!("[assets]  Directorio objects/ no existe, creando...");
        ensure_dir(&objects_dir)?;
    }
    
    if !indexes_dir.exists() {
        println!("[assets]  Directorio indexes/ no existe, creando...");
        ensure_dir(&indexes_dir)?;
    }
    
    // Verificar que hay assets descargados
    let objects_count = if objects_dir.exists() {
        if let Ok(entries) = std::fs::read_dir(&objects_dir) {
            entries.count()
        } else {
            0
        }
    } else {
        0
    };
    
    if objects_count < 100 {
        println!("[assets]  Pocos assets descargados ({}), puede que necesites descargar assets", objects_count);
    } else {
        println!("[assets]  Assets verificados: {} archivos en objects/", objects_count);
    }
    
    // Verificar que el índice existe
    if let Some(asset_index) = version_json.get("assetIndex") {
        if let Some(id) = asset_index.get("id").and_then(|i| i.as_str()) {
            let index_path = indexes_dir.join(format!("{}.json", id));
            if !index_path.exists() {
                println!("[assets]  Índice de assets no encontrado: {}", index_path.display());
                println!("[assets]  El índice se descargará automáticamente cuando se descarguen los assets");
            } else {
                println!("[assets]  Índice de assets encontrado: {}", id);
            }
        }
    }
    
    println!("[assets]  Minecraft creará la estructura virtual automáticamente desde objects/ e indexes/");
    
    Ok(())
}

/// Crea la estructura de assets específica para Minecraft (minecraft/ subdirectorio)
pub async fn create_minecraft_assets_structure(version_json: &serde_json::Value, _instance_dir: &Path) -> Result<(), String> {
    println!("[assets] Creando estructura de assets específica de Minecraft...");
    
    if let Some(asset_index) = version_json.get("assetIndex") {
        if let Some(id) = asset_index.get("id").and_then(|i| i.as_str()) {
            let assets_dir = get_assets_dir();
            let minecraft_dir = assets_dir.join("minecraft");
            let objects_dir = assets_dir.join("objects");
            let indexes_dir = assets_dir.join("indexes");
            
            // Crear directorio minecraft
            ensure_dir(&minecraft_dir)?;
            
            // Leer el índice de assets
            let index_path = indexes_dir.join(format!("{}.json", id));
            if !index_path.exists() {
                return Err("Índice de assets no encontrado. Ejecuta la descarga de assets primero.".to_string());
            }
            
            let index_content = fs::read_to_string(&index_path).map_err(|e| e.to_string())?;
            let asset_index_json: serde_json::Value = serde_json::from_str(&index_content)
                .map_err(|e| format!("Error parseando índice de assets: {}", e))?;
            
            if let Some(objects) = asset_index_json.get("objects").and_then(|o| o.as_object()) {
                let mut created_count = 0;
                let mut skipped_count = 0;
                
                for (asset_path, asset_info) in objects {
                    if let Some(hash) = asset_info.get("hash").and_then(|h| h.as_str()) {
                        let hash_prefix = &hash[..2];
                        let source_file = objects_dir.join(hash_prefix).join(hash);
                        let minecraft_file = minecraft_dir.join(asset_path);
                        
                        if source_file.exists() {
                            // Crear directorio padre si no existe
                            if let Some(parent) = minecraft_file.parent() {
                                ensure_dir(parent)?;
                            }
                            
                            // Crear enlace simbólico o copia del archivo
                            #[cfg(target_os = "windows")]
                            let symlink_result = std::os::windows::fs::symlink_file(&source_file, &minecraft_file);
                            
                            #[cfg(not(target_os = "windows"))]
                            let symlink_result = std::os::unix::fs::symlink(&source_file, &minecraft_file);
                            
                            if let Err(_) = symlink_result {
                                // Si falla el enlace simbólico, copiar el archivo
                                if let Err(e) = fs::copy(&source_file, &minecraft_file) {
                                    println!("[assets] Error copiando asset a minecraft/ {}: {}", asset_path, e);
                                } else {
                                    created_count += 1;
                                }
                            } else {
                                created_count += 1;
                            }
                        } else {
                            skipped_count += 1;
                        }
                    }
                }
                
                println!("[assets] Estructura de Minecraft creada:");
                println!("[assets] - Archivos enlazados/copiados: {}", created_count);
                println!("[assets] - Archivos omitidos (no encontrados): {}", skipped_count);
            }
        }
    }
    
    Ok(())
}

pub async fn prepare_client_jar(version_json: &serde_json::Value, instance_dir: &Path) -> Result<PathBuf, String> {
    println!("[assets] Iniciando descarga de client.jar...");
    
    let downloads = version_json.get("downloads")
        .ok_or_else(|| {
            let available_keys: Vec<String> = version_json.as_object()
                .map(|obj| obj.keys().cloned().collect())
                .unwrap_or_default();
            format!("missing downloads. Claves disponibles: {:?}", available_keys)
        })?;
    
    let client_obj = downloads.get("client")
        .ok_or_else(|| {
            let available_keys: Vec<String> = downloads.as_object()
                .map(|obj| obj.keys().cloned().collect())
                .unwrap_or_default();
            format!("missing client download. Claves disponibles en downloads: {:?}", available_keys)
        })?;
    
    let url = client_obj.get("url").and_then(|u| u.as_str())
        .ok_or_else(|| {
            let available_keys: Vec<String> = client_obj.as_object()
                .map(|obj| obj.keys().cloned().collect())
                .unwrap_or_default();
            format!("missing client url. Claves disponibles en client: {:?}", available_keys)
        })?;
    
    println!("[assets] URL del client.jar: {}", url);

    // G-3: Mojang publica el SHA1 del client.jar en el version JSON. Verificarlo
    // antes de usar el .jar evita que un client.jar manipulado (MITM del CDN /
    // cache local envenenado) entre al classpath y se ejecute en la JVM.
    let expected_sha1 = client_obj.get("sha1").and_then(|s| s.as_str()).map(|s| s.to_string());

    let jars_dir = instance_dir.join("jars");
    ensure_dir(&jars_dir)?;
    let file_name = version_json.get("id").and_then(|v| v.as_str()).unwrap_or("client").to_owned() + ".jar";
    let target = jars_dir.join(&file_name);

    println!("[assets] Ruta objetivo del client.jar: {}", target.display());

    let needs_download = !target.exists()
        || match &expected_sha1 {
            Some(exp) => !verify_asset_checksum(&target, exp),
            None => false,
        };

    if needs_download {
        if target.exists() {
            println!("[assets] client.jar existente no verifica SHA1, re-descargando...");
        } else {
            println!("[assets] Client.jar no existe, descargando desde: {}", url);
        }
        let client = reqwest::Client::new();
        let bytes = client.get(url).send().await.map_err(|e| e.to_string())?.bytes().await.map_err(|e| e.to_string())?;
        fs::write(&target, &bytes).map_err(|e| e.to_string())?;
        println!("[assets] Client.jar descargado: {} bytes", bytes.len());
        if let Some(exp) = &expected_sha1 {
            if !verify_asset_checksum(&target, exp) {
                let _ = fs::remove_file(&target);
                return Err(format!(
                    "client.jar SHA1 no coincide con el que publica Mojang (esperado {}). \
                     Descarga abortada por seguridad.", exp
                ));
            }
            println!("[assets] client.jar SHA1 verificado OK");
        } else {
            println!("[assets] AVISO: version JSON sin sha1 de client.jar — no verificado");
        }
    } else {
        println!("[assets] Client.jar ya existe y verifica SHA1: {}", target.display());
    }

    Ok(target)
}


