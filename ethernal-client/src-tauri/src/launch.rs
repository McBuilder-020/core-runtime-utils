use serde::Deserialize;
use std::{fs, path::Path};

const MOJANG_META_INDEX: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";

#[derive(Debug, Deserialize)]
struct VersionIndex {
    versions: Vec<VersionEntry>,
}

#[derive(Debug, Deserialize, Clone)]
struct VersionEntry {
    id: String,
    url: String,
    #[allow(dead_code)]
    r#type: String,
}

#[derive(Debug, serde::Deserialize, serde::Serialize)]
pub struct VersionJson {
    pub id: String,
    #[serde(rename = "mainClass")]
    pub main_class: Option<String>,
    pub arguments: Option<serde_json::Value>,
    pub libraries: Option<serde_json::Value>,
    #[serde(rename = "assetIndex")]
    pub asset_index: Option<serde_json::Value>,
    pub downloads: Option<serde_json::Value>,
    #[serde(flatten)]
    pub other: serde_json::Map<String, serde_json::Value>,
}

pub async fn ensure_version_json(minecraft_version: &str, instance_dir: &Path) -> Result<VersionJson, String> {
    let client = reqwest::Client::new();
    
    let server_url = crate::get_server_url(); // G-1/M4: release siempre oficial
    let server_json_url = format!("{}/api/minecraft/version/{}", server_url, minecraft_version);
    
    println!("[launch] Intentando obtener version.json desde servidor local: {}", server_json_url);
    
    match client.get(&server_json_url).send().await {
        Ok(response) => {
            if response.status().is_success() {
                match response.text().await {
                    Ok(response_text) => {
                        println!("[launch] Respuesta del servidor local: {}", response_text);
                        
                        // Intentar parsear el JSON del servidor
                        match serde_json::from_str::<VersionJson>(&response_text) {
                            Ok(vjson) => {
                                // Validar assetIndex para evitar corrupción de datos del servidor
                                let is_valid = if let Some(idx) = &vjson.asset_index {
                                    if let Some(id) = idx.get("id").and_then(|s| s.as_str()) {
                                        if id == "5" {
                                            println!("[launch]  Server retornó assetIndex '5' inválido. Rechazando.");
                                            false
                                        } else {
                                            true
                                        }
                                    } else { true }
                                } else { true };

                                if is_valid {
                                    println!("[launch]  Version.json obtenido desde servidor local");
                                    
                                    // Guardar el JSON en la instancia
                                    let meta_dir = instance_dir.join("mojang");
                                    if !meta_dir.exists() { fs::create_dir_all(&meta_dir).map_err(|e| e.to_string())?; }
                                    let path = meta_dir.join(format!("{}.json", minecraft_version));
                                    fs::write(&path, serde_json::to_vec_pretty(&vjson).map_err(|e| e.to_string())?)
                                        .map_err(|e| e.to_string())?;
                                    
                                    return Ok(vjson);
                                } else {
                                    println!("[launch]  Fallback a API de Mojang (datos del servidor inválidos)...");
                                }
                            }
                            Err(e) => {
                                println!("[launch]  Error parseando JSON del servidor: {}", e);
                                println!("[launch]  Fallback a API de Mojang...");
                            }
                        }
                    }
                    Err(e) => {
                        println!("[launch]  Error leyendo respuesta del servidor: {}", e);
                        println!("[launch]  Fallback a API de Mojang...");
                    }
                }
            } else {
                println!("[launch]  Servidor local no disponible (HTTP {}): {}", response.status(), server_json_url);
                println!("[launch]  Fallback a API de Mojang...");
            }
        }
        Err(e) => {
            println!("[launch]  Error conectando al servidor local: {}", e);
            println!("[launch]  Fallback a API de Mojang...");
        }
    }
    
    // Fallback: usar API de Mojang como antes
    println!("[launch] Descargando version.json desde API de Mojang...");
    let idx = client.get(MOJANG_META_INDEX)
        .send().await.map_err(|e| e.to_string())?
        .json::<VersionIndex>().await.map_err(|e| e.to_string())?;
    let Some(entry) = idx.versions.iter().find(|v| v.id == minecraft_version) else {
        return Err(format!("versión no encontrada en Mojang: {}", minecraft_version));
    };
    // Obtener el texto de la respuesta para debugging
    let response_text = client.get(&entry.url)
        .send().await.map_err(|e| e.to_string())?
        .text().await.map_err(|e| e.to_string())?;
    
    println!("[launch] Respuesta de la API de Mojang: {}", response_text);
    
    // Intentar parsear el JSON
    let vjson: VersionJson = serde_json::from_str(&response_text)
        .map_err(|e| format!("Error decodificando version JSON: {}. Respuesta: {}", e, response_text))?;

    let meta_dir = instance_dir.join("mojang");
    if !meta_dir.exists() { fs::create_dir_all(&meta_dir).map_err(|e| e.to_string())?; }
    let path = meta_dir.join(format!("{}.json", minecraft_version));
    fs::write(&path, serde_json::to_vec_pretty(&vjson).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(vjson)
}

// En siguientes pasos: descargar libraries/assets y construir classpath + args
