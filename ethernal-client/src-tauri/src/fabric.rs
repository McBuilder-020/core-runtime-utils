#![allow(dead_code)]
use serde::Deserialize;
use std::{fs, path::{Path, PathBuf}};
use regex::Regex;

const FABRIC_META: &str = "https://meta.fabricmc.net";

#[derive(Debug, Deserialize)]
pub struct LoaderEntry {
    pub loader: LoaderVersion,
    #[allow(dead_code)]
    pub intermediary: IntermediaryVersion,
    #[allow(dead_code)]
    pub launcher_meta: Option<LauncherMeta>,
}

#[derive(Debug, Deserialize)]
pub struct LoaderVersion { 
    pub version: String,
    #[allow(dead_code)]
    pub build: i32,
    pub stable: bool,
    #[allow(dead_code)]
    pub maven: String,
    #[allow(dead_code)]
    pub separator: String,
}

#[derive(Debug, Deserialize)]
pub struct IntermediaryVersion { 
    #[allow(dead_code)]
    pub version: String,
    #[allow(dead_code)]
    pub stable: bool,
    #[allow(dead_code)]
    pub maven: String,
}

#[derive(Debug, Deserialize)]
pub struct LauncherMeta { 
    #[allow(dead_code)]
    pub version: i32,
    #[allow(dead_code)]
    pub libraries: serde_json::Value,
    #[allow(dead_code)]
    pub main_class: serde_json::Value,
    #[allow(dead_code)]
    pub arguments: Option<serde_json::Value>,
    #[allow(dead_code)]
    pub launchwrapper: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize, serde::Serialize)]
pub struct FabricProfileJson {
    pub id: String,
    #[serde(rename = "mainClass")]
    pub main_class: String,
    pub arguments: Option<serde_json::Value>,
    pub libraries: Option<serde_json::Value>,
    #[serde(rename = "inheritsFrom")]
    pub inherits_from: Option<String>,
}

#[derive(Debug, Deserialize, serde::Serialize)]
pub struct MinecraftProfileJson {
    pub id: String,
    #[serde(rename = "mainClass")]
    pub main_class: String,
    pub arguments: Option<serde_json::Value>,
    pub libraries: Option<serde_json::Value>,
    pub downloads: Option<serde_json::Value>,
    #[serde(rename = "assetIndex")]
    pub asset_index: Option<serde_json::Value>,
}

/// Obtener la versión más reciente ESTABLE del Fabric Loader (inspirado en Modrinth)
async fn get_latest_stable_loader(minecraft_version: &str) -> Result<String, String> {
    println!("[fabric] Obteniendo loader estable para versión {}", minecraft_version);
    
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Error creando cliente HTTP: {}", e))?;
    
    let url = format!("{FABRIC_META}/v2/versions/loader/{}", minecraft_version);
    println!("[fabric] URL de API: {}", url);
    
    let resp = client
        .get(&url)
        .header("User-Agent", "EthernalClient/1.0")
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("Error descargando loaders: {}", e))?;
    
    if !resp.status().is_success() {
        let status = resp.status();
        let error_text = resp.text().await.unwrap_or_else(|_| "Unknown error".to_string());
        
        // Manejo específico de errores HTTP (inspirado en Modrinth)
        return match status.as_u16() {
            404 => Err(format!("No hay loaders disponibles para la versión {}", minecraft_version)),
            429 => Err("Demasiadas solicitudes a la API de Fabric. Intenta nuevamente en unos minutos.".to_string()),
            code if code >= 500 => Err(format!("Error del servidor de Fabric ({}). Intenta nuevamente más tarde.", code)),
            _ => Err(format!("Error HTTP {} al obtener loaders: {}", status, error_text))
        };
    }
    
    let response_text = resp.text().await.map_err(|e| e.to_string())?;
    println!("[fabric] Respuesta recibida ({} caracteres)", response_text.len());
    
    // Validar que la respuesta no esté vacía
    if response_text.trim().is_empty() {
        return Err("Respuesta vacía del servidor".to_string());
    }
    
    // Parsear JSON con manejo de errores mejorado
    // La API puede devolver un array directo de loaders o un array de LoaderEntry
    let entries: Vec<LoaderEntry> = if response_text.trim().starts_with('[') {
        // Es un array directo de loaders
        let direct_loaders: Vec<LoaderVersion> = serde_json::from_str(&response_text)
            .map_err(|e| format!("Error decodificando JSON: {}. Respuesta: {}", e, &response_text[..response_text.len().min(200)]))?;
        
        // Convertir a LoaderEntry
        direct_loaders.into_iter().map(|loader| LoaderEntry {
            loader,
            intermediary: IntermediaryVersion {
                version: "unknown".to_string(),
                stable: false,
                maven: "unknown".to_string(),
            },
            launcher_meta: None,
        }).collect()
    } else {
        // Es un array de LoaderEntry
        serde_json::from_str(&response_text)
            .map_err(|e| format!("Error decodificando JSON: {}. Respuesta: {}", e, &response_text[..response_text.len().min(200)]))?
    };
    
    if entries.is_empty() {
        return Err(format!("No se encontraron loaders para la versión {}", minecraft_version));
    }
    
    println!("[fabric] {} loaders encontrados para {}", entries.len(), minecraft_version);
    
    // Buscar loader estable más reciente (evitar versiones problemáticas)
    for entry in entries.iter() {
        let version = &entry.loader.version;
        
        // Filtrar versiones problemáticas conocidas (0.17.0 y 0.17.1)
        // Permitir 0.17.2 y superiores
        if version.starts_with("0.17.") {
            // Verificar si es 0.17.2 o superior
            let is_problematic = if let Some(version_str) = version.strip_prefix("0.17.") {
                if let Ok(patch) = version_str.parse::<u32>() {
                    patch < 2 // Solo 0.17.0 y 0.17.1 son problemáticos
                } else {
                    true // Si no se puede parsear, asumir problemático
                }
            } else {
                true
            };
            
            if is_problematic {
                println!("[fabric] Saltando loader problemático: {}", version);
                continue;
            }
        }
        
        // Preferir 0.17.2 si está disponible
        if version == "0.17.2" && entry.loader.stable {
            println!("[fabric]  Usando loader 0.17.2 (requerido): {}", version);
            return Ok(version.clone());
        }
        
        // Usar solo versiones estables
        if entry.loader.stable {
            println!("[fabric]  Usando loader estable: {}", version);
            return Ok(version.clone());
        }
    }
    
    // Si no encontramos ningún estable, usar el primer no problemático
    for entry in entries.iter() {
        let version = &entry.loader.version;
        
        // Verificar si es problemático
        let is_problematic = if version.starts_with("0.17.") {
            if let Some(version_str) = version.strip_prefix("0.17.") {
                if let Ok(patch) = version_str.parse::<u32>() {
                    patch < 2
                } else {
                    true
                }
            } else {
                true
            }
        } else {
            false
        };
        
        if !is_problematic {
            println!("[fabric]  Usando loader no problemático: {}", version);
            return Ok(version.clone());
        }
    }
    
    Err("No se encontró un loader compatible".to_string())
}

pub async fn ensure_fabric_profile(minecraft_version: &str, instance_dir: &Path) -> Result<FabricProfileJson, String> {
    println!("[fabric] Iniciando descarga de perfil de Fabric usando API oficial...");
    
    let client = reqwest::Client::new();
    
    // 1) Obtener loader estable más reciente usando la API oficial
    let loader_version = get_latest_loader_version().await?;
    println!("[fabric] Loader seleccionado: {}", loader_version);

    // 2) Descargar perfil usando la nueva función oficial
    let profile_json = create_fabric_profile_official(minecraft_version, &loader_version).await?;

    // 4) Obtener perfil base de Minecraft si es necesario
    if let Some(inherits_from) = &profile_json.inherits_from {
        println!("[fabric] Perfil hereda de: {}", inherits_from);
        
        let base_profile_url = format!("https://launchermeta.mojang.com/mc/game/version_manifest_v2.json");
        let resp = client.get(&base_profile_url).send().await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("Error HTTP {} al obtener manifest", resp.status()));
        }
        
        let manifest_text = resp.text().await.map_err(|e| e.to_string())?;
        let manifest: serde_json::Value = serde_json::from_str(&manifest_text)
            .map_err(|e| format!("Error decodificando manifest: {}", e))?;
        
        let versions = manifest.get("versions")
            .and_then(|v| v.as_array())
            .ok_or_else(|| "No se encontró array de versiones".to_string())?;
        
        let version_info = versions.iter()
            .find(|v| v.get("id").and_then(|id| id.as_str()) == Some(inherits_from))
            .ok_or_else(|| format!("No se encontró la versión {} en el manifest", inherits_from))?;
        
        let version_url = version_info.get("url")
            .and_then(|u| u.as_str())
            .ok_or_else(|| "No se encontró URL de versión".to_string())?;
        
        // Descargar el perfil base
        let resp = client.get(version_url).send().await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("Error HTTP {} al obtener perfil base", resp.status()));
        }
        
        let base_profile_text = resp.text().await.map_err(|e| e.to_string())?;
        let base_profile: MinecraftProfileJson = serde_json::from_str(&base_profile_text)
            .map_err(|e| format!("Error decodificando perfil base: {}", e))?;
        
        // Guardar el perfil base
        let base_profile_path = instance_dir.join("minecraft-profile.json");
        let base_contents = serde_json::to_vec_pretty(&base_profile).map_err(|e| e.to_string())?;
        fs::write(&base_profile_path, base_contents).map_err(|e| e.to_string())?;
        println!("[fabric] Perfil base guardado: {}", base_profile_path.display());
    }

    // 5) Guardar perfil modificado
    let profile_path = instance_dir.join("fabric-profile.json");
    let contents = serde_json::to_vec_pretty(&profile_json).map_err(|e| e.to_string())?;
    fs::write(&profile_path, contents).map_err(|e| e.to_string())?;
    println!("[fabric] Perfil guardado: {}", profile_path.display());

    Ok(profile_json)
}

/// FUNCIÓN CRÍTICA: Modifica el perfil de Fabric para usar namespace intermediary
fn fix_fabric_profile_namespace(profile: FabricProfileJson) -> Result<FabricProfileJson, String> {
    println!("[fabric] Aplicando fix de namespace intermediary");
    
    // Convertir el perfil a JSON mutable para poder modificarlo
    let mut profile_json = serde_json::to_value(&profile)
        .map_err(|e| format!("Error convirtiendo perfil a JSON: {}", e))?;
    
    // Modificar argumentos JVM para forzar namespace intermediary
    if let Some(arguments) = profile_json.get_mut("arguments") {
        if let Some(jvm_args) = arguments.get_mut("jvm") {
            if let Some(jvm_array) = jvm_args.as_array_mut() {
                // Remover argumentos problemáticos existentes
                jvm_array.retain(|arg| {
                    if let Some(arg_str) = arg.as_str() {
                        !arg_str.contains("fabric.remapClasspathFile") && 
                        !arg_str.contains("fabric.development") &&
                        !arg_str.contains("fabric.dli.config")
                    } else {
                        true
                    }
                });
                
                // Agregar argumentos críticos para namespace intermediary
                let namespace_args = vec![
                    "-Dfabric.development=false",
                    "-Dfabric.remapClasspathFile=",
                    "-Dfabric.dli.config=client",
                    "-Dfabric.dli.env=client",
                    "-Dfabric.gameJarPath.client=",
                    "-Dfabric.addOpensToLoader=true"
                ];
                
                for arg in namespace_args {
                    jvm_array.push(serde_json::Value::String(arg.to_string()));
                }
                
                println!("[fabric] Agregados argumentos JVM para namespace intermediary");
            }
        } else {
            // Si no existen argumentos JVM, crearlos
            let namespace_args = vec![
                "-Dfabric.development=false",
                "-Dfabric.remapClasspathFile=",
                "-Dfabric.dli.config=client",
                "-Dfabric.dli.env=client",
                "-Dfabric.gameJarPath.client=",
                "-Dfabric.addOpensToLoader=true"
            ];
            
            let jvm_args: Vec<serde_json::Value> = namespace_args.into_iter()
                .map(|s| serde_json::Value::String(s.to_string()))
                .collect();
            
            arguments["jvm"] = serde_json::Value::Array(jvm_args);
            println!("[fabric] Creados argumentos JVM para namespace intermediary");
        }
    }
    
    // Convertir de vuelta a FabricProfileJson
    let fixed_profile: FabricProfileJson = serde_json::from_value(profile_json)
        .map_err(|e| format!("Error convirtiendo JSON a perfil: {}", e))?;
    
    println!("[fabric] Fix de namespace aplicado correctamente");
    Ok(fixed_profile)
}

/// Descarga el perfil de Fabric usando la API oficial de Fabric (inspirado en Modrinth)
pub async fn create_fabric_profile_official(minecraft_version: &str, loader_version: &str) -> Result<FabricProfileJson, String> {
    println!("[fabric] Descargando perfil oficial de Fabric para {} con loader {}", minecraft_version, loader_version);
    
    // URL de la API oficial de Fabric para generar perfiles
    let url = format!("{}/v2/versions/loader/{}/{}/profile/json", FABRIC_META, minecraft_version, loader_version);
    println!("[fabric] URL de API: {}", url);
    
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Error creando cliente HTTP: {}", e))?;
    
    let response = client
        .get(&url)
        .header("User-Agent", "EthernalClient/1.0")
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("Error descargando perfil de Fabric: {}", e))?;
    
    if !response.status().is_success() {
        let status = response.status();
        let error_text = response.text().await.unwrap_or_else(|_| "Unknown error".to_string());
        
        // Manejo específico de errores HTTP (inspirado en Modrinth)
        return match status.as_u16() {
            404 => Err(format!("Perfil de Fabric no encontrado para {}/{}. Verifica que la versión sea compatible.", minecraft_version, loader_version)),
            429 => Err("Demasiadas solicitudes a la API de Fabric. Intenta nuevamente en unos minutos.".to_string()),
            code if code >= 500 => Err(format!("Error del servidor de Fabric ({}). Intenta nuevamente más tarde.", code)),
            _ => Err(format!("Error HTTP {} al descargar perfil de Fabric: {}", status, error_text))
        };
    }
    
    // Obtener el texto de la respuesta primero
    let response_text = response.text().await.map_err(|e| e.to_string())?;
    
    // Verificar que la respuesta sea JSON válido
     if !response_text.trim().starts_with('{') {
        return Err(format!("Respuesta no parece ser un JSON válido: {}", &response_text[..response_text.len().min(100)]));
    }
    println!("[fabric] Respuesta del perfil recibida ({} caracteres)", response_text.len());
    
    // Validar que la respuesta no esté vacía
    if response_text.trim().is_empty() {
        return Err("Respuesta vacía del servidor".to_string());
    }
    
    // Validar que el JSON sea válido antes de parsear
    if !response_text.trim().starts_with('{') {
        return Err(format!("Respuesta no parece ser un JSON válido: {}", &response_text[..response_text.len().min(100)]));
    }
    
    let profile_json: FabricProfileJson = serde_json::from_str(&response_text)
        .map_err(|e| format!("Error parseando perfil de Fabric: {}. Respuesta: {}", e, &response_text[..response_text.len().min(200)]))?;
    
    // Validar que el perfil tenga la estructura esperada
    if profile_json.id.is_empty() || profile_json.main_class.is_empty() {
        return Err("Perfil de Fabric inválido: estructura de datos incorrecta".to_string());
    }
    
    // Aplicar fix de namespace para evitar errores
    let fixed_profile = fix_fabric_profile_namespace(profile_json)?;
    
    println!("[fabric]  Perfil oficial descargado exitosamente: {}", fixed_profile.id);
    Ok(fixed_profile)
}

fn get_base_dir() -> PathBuf {
    let mut base = if cfg!(target_os = "windows") {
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
    base.push(".ethernalclient");
    base
}

fn get_custom_loaders_dir() -> Option<PathBuf> {
    let base_dir = get_base_dir();
    
    let server_loaders = base_dir.parent()
        .and_then(|p| p.parent())
        .map(|p| p.join("server").join("Fabric-Loaders"));
    
    let client_loaders = base_dir.join("Fabric-Loaders");
    
    if let Some(ref server_path) = server_loaders {
        if server_path.exists() {
            println!("[fabric] Carpeta de loaders custom encontrada en servidor: {}", server_path.display());
            return Some(server_path.clone());
        }
    }
    
    if client_loaders.exists() {
        println!("[fabric] Carpeta de loaders custom encontrada en cliente: {}", client_loaders.display());
        return Some(client_loaders);
    }
    
    let fallback_server = PathBuf::from("server/Fabric-Loaders");
    if fallback_server.exists() {
        println!("[fabric] Carpeta de loaders custom encontrada (fallback servidor): {}", fallback_server.display());
        return Some(fallback_server);
    }
    
    let fallback_client = PathBuf::from("Fabric-Loaders");
    if fallback_client.exists() {
        println!("[fabric] Carpeta de loaders custom encontrada (fallback cliente): {}", fallback_client.display());
        return Some(fallback_client);
    }
    
    println!("[fabric]  No se encontró carpeta de loaders custom");
    None
}

fn get_available_custom_loaders() -> Vec<String> {
    if let Some(loaders_dir) = get_custom_loaders_dir() {
        if let Ok(entries) = fs::read_dir(&loaders_dir) {
            let mut versions = Vec::new();
            for entry in entries.flatten() {
                if let Some(file_name) = entry.file_name().to_str() {
                    if file_name.ends_with(".jar") && file_name.contains("fabric-loader-") {
                        if let Some(captures) = Regex::new(r"fabric-loader-([0-9]+\.[0-9]+\.[0-9]+)")
                            .ok()
                            .and_then(|re| re.captures(file_name))
                        {
                            if let Some(version) = captures.get(1) {
                                versions.push(version.as_str().to_string());
                            }
                        }
                    }
                }
            }
            return versions;
        }
    }
    Vec::new()
}

pub async fn get_latest_loader_version() -> Result<String, String> {
    println!("[fabric] Buscando loaders custom primero...");
    
    let custom_loaders = get_available_custom_loaders();
    if !custom_loaders.is_empty() {
        println!("[fabric] Loaders custom encontrados: {:?}", custom_loaders);
        
        let mut sorted_versions: Vec<(String, Vec<u32>)> = custom_loaders
            .into_iter()
            .map(|v| {
                let parts: Vec<u32> = v.split('.').filter_map(|p| p.parse().ok()).collect();
                (v, parts)
            })
            .collect();
        
        sorted_versions.sort_by(|a, b| {
            for (i, &part_a) in a.1.iter().enumerate() {
                if let Some(&part_b) = b.1.get(i) {
                    match part_b.cmp(&part_a) {
                        std::cmp::Ordering::Equal => continue,
                        other => return other,
                    }
                } else {
                    return std::cmp::Ordering::Less;
                }
            }
            std::cmp::Ordering::Equal
        });
        
        if let Some((version, _)) = sorted_versions.first() {
            println!("[fabric]  Usando loader custom más reciente: {}", version);
            return Ok(version.clone());
        }
    }
    
    println!("[fabric]  No se encontraron loaders custom, descarga desde Maven desactivada");
    Err("No se encontraron loaders custom. Por favor, agrega loaders a la carpeta Fabric-Loaders.".to_string())
}

#[allow(dead_code)]
pub fn instance_dir(path_str: &str) -> PathBuf {
    PathBuf::from(path_str)
}