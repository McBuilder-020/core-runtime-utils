use std::path::{Path, PathBuf};
use std::fs;
use crate::assets::get_base_dir;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use reqwest;

#[derive(Serialize, Deserialize)]
pub struct ScanResult {
    pub success: bool,
    pub unauthorized_files: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct ServerFileDetails {
    path: String,
}

#[derive(Debug, Deserialize)]
struct InstanceFiles {
    mods: Vec<ServerFileDetails>,
    #[serde(default)]
    config: Vec<ServerFileDetails>,
}

#[derive(Debug, Deserialize)]
struct InstanceResponse {
    files: InstanceFiles,
}

fn get_instances_dir() -> PathBuf {
    get_base_dir().join("instances")
}

pub async fn scan_instance(instance_id: &str, server_url: &str) -> Result<ScanResult, String> {
    println!("[Anticheat] Escaneando instancia {}...", instance_id);
    
    // Usamos el endpoint que devuelve la lista filtrada de archivos
    let client = reqwest::Client::new();
    let url = format!("{}/api/instances/{}/files", server_url, instance_id);
    
    println!("[Anticheat] Obteniendo lista de archivos desde {}", url);
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    
    if !resp.status().is_success() {
        return Err(format!("Error del servidor al obtener archivos: {}", resp.status()));
    }
    
    let json: InstanceResponse = resp.json().await.map_err(|e| e.to_string())?;
    
    let mut expected_files = HashSet::new();
    
    // Agregar mods esperados
    for m in json.files.mods {
        expected_files.insert(m.path.replace("\\", "/"));
    }
    
    // Agregar configs esperados (opcional, pero ayuda)
    for c in json.files.config {
        expected_files.insert(c.path.replace("\\", "/"));
    }
    
    println!("[Anticheat] Archivos esperados en mods/config: {}", expected_files.len());
    for f in &expected_files {
        println!("- Esperado: {}", f);
    }
    
    let instance_dir = get_instances_dir().join(instance_id);
    let mods_dir = instance_dir.join("mods");
    
    println!("[Anticheat] Verificando directorio de mods: {:?}", mods_dir);
    
    let mut unauthorized = Vec::new();
    
    if mods_dir.exists() {
        if let Ok(entries) = fs::read_dir(&mods_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_file() {
                    let file_name = path.file_name().unwrap().to_string_lossy().to_string();
                    
                    // Ignorar archivos ocultos
                    if file_name.starts_with(".") { continue; }
                    
                    let rel_path = format!("mods/{}", file_name);
                    println!("[Anticheat] Comprobando archivo local: {}", rel_path);
                    
                    if !expected_files.contains(&rel_path) {
                        println!("[Anticheat]  Archivo NO autorizado detectado: {}", rel_path);
                        unauthorized.push(file_name);
                    } else {
                        println!("[Anticheat]  Archivo autorizado: {}", rel_path);
                    }
                } else if path.is_dir() {
                    println!("[Anticheat] Carpeta detectada en mods (ignorado): {:?}", path);
                }
            }
        }
    } else {
        println!("[Anticheat] El directorio de mods no existe localmente.");
    }
    
    Ok(ScanResult {
        success: unauthorized.is_empty(),
        unauthorized_files: unauthorized,
    })
}
