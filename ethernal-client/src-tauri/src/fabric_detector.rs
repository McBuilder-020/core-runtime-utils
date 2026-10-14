#![allow(dead_code)]
use serde::{Serialize, Deserialize};
use std::collections::HashMap;
use reqwest;

/// Información básica de un mod
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct ModInfo {
    pub original_name: String,
    pub file_size: u64,
    pub fabric_version_required: Option<String>,
}

/// Información de una versión de Fabric Loader
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct FabricLoaderInfo {
    pub version: String,
    pub stable: bool,
    pub minecraft_version: String,
    pub loader_version: String,
}

/// Detector automático de versiones de Fabric Loader
pub struct FabricDetector {
    cache: HashMap<String, Vec<FabricLoaderInfo>>,
    api_base_url: String,
}

impl FabricDetector {
    pub fn new() -> Self {
        Self {
            cache: HashMap::new(),
            api_base_url: "https://meta.fabricmc.net/v2".to_string(),
        }
    }

    /// Obtener todas las versiones de Fabric Loader disponibles para una versión de Minecraft
    pub async fn get_fabric_loaders_for_version(&mut self, minecraft_version: &str) -> Result<Vec<FabricLoaderInfo>, String> {
        // Verificar cache primero
        if let Some(cached) = self.cache.get(minecraft_version) {
            return Ok(cached.clone());
        }

        // Obtener desde la API de Fabric
        let url = format!("{}/versions/loader/{}", self.api_base_url, minecraft_version);
        let response = reqwest::get(&url)
            .await
            .map_err(|e| e.to_string())?;

        if !response.status().is_success() {
            return Err(format!("Error al obtener versiones de Fabric: {}", response.status()));
        }

        let loaders: Vec<FabricLoaderInfo> = response.json().await.map_err(|e| e.to_string())?;
        
        // Cachear resultado
        self.cache.insert(minecraft_version.to_string(), loaders.clone());
        
        Ok(loaders)
    }

    /// Determinar la mejor versión de Fabric Loader basada en los mods
    pub async fn determine_best_fabric_version(
        &mut self,
        mods_info: &[ModInfo],
        minecraft_version: &str,
    ) -> Result<String, String> {
        // Obtener versiones disponibles
        let available_loaders = self.get_fabric_loaders_for_version(minecraft_version).await?;
        
        if available_loaders.is_empty() {
            return Err(format!("No hay versiones de Fabric Loader disponibles para Minecraft {}", minecraft_version));
        }

        // Si no hay mods, usar la versión estable más reciente
        if mods_info.is_empty() {
            let stable_loaders: Vec<_> = available_loaders.iter()
                .filter(|loader| loader.stable)
                .collect();
            
            if let Some(latest_stable) = stable_loaders.first() {
                return Ok(latest_stable.version.clone());
            }
            
            // Si no hay versiones estables, usar la más reciente
            return Ok(available_loaders[0].version.clone());
        }

        // Analizar requisitos de los mods
        let mut required_versions: Vec<String> = Vec::new();
        
        for mod_info in mods_info {
            if let Some(ref fabric_version) = mod_info.fabric_version_required {
                required_versions.push(fabric_version.clone());
            }
        }

        // Si no hay versiones específicas requeridas, usar la estable más reciente
        if required_versions.is_empty() {
            let stable_loaders: Vec<_> = available_loaders.iter()
                .filter(|loader| loader.stable)
                .collect();
            
            if let Some(latest_stable) = stable_loaders.first() {
                return Ok(latest_stable.version.clone());
            }
            
            return Ok(available_loaders[0].version.clone());
        }

        // Encontrar la versión más alta requerida que esté disponible
        let mut best_version: Option<String> = None;
        
        for required_version in &required_versions {
            if let Some(loader) = available_loaders.iter()
                .find(|loader| loader.version == *required_version) {
                if best_version.is_none() || self.compare_versions(&loader.version, best_version.as_ref().unwrap()) > 0 {
                    best_version = Some(loader.version.clone());
                }
            }
        }

        // Si no se encontró una versión exacta, usar la más reciente compatible
        if best_version.is_none() {
            let stable_loaders: Vec<_> = available_loaders.iter()
                .filter(|loader| loader.stable)
                .collect();
            
            if let Some(latest_stable) = stable_loaders.first() {
                return Ok(latest_stable.version.clone());
            }
            
            return Ok(available_loaders[0].version.clone());
        }

        Ok(best_version.unwrap())
    }

    /// Comparar versiones semánticas
    fn compare_versions(&self, version1: &str, version2: &str) -> i32 {
        let v1_parts: Vec<u32> = version1.split('.')
            .map(|s| s.parse().unwrap_or(0))
            .collect();
        let v2_parts: Vec<u32> = version2.split('.')
            .map(|s| s.parse().unwrap_or(0))
            .collect();

        let max_len = v1_parts.len().max(v2_parts.len());
        
        for i in 0..max_len {
            let v1_part = v1_parts.get(i).unwrap_or(&0);
            let v2_part = v2_parts.get(i).unwrap_or(&0);
            
            if v1_part > v2_part {
                return 1;
            } else if v1_part < v2_part {
                return -1;
            }
        }
        
        0
    }

    /// Obtener información detallada de una versión específica de Fabric Loader
    pub async fn get_fabric_loader_info(&self, version: &str) -> Result<FabricLoaderInfo, String> {
        let url = format!("{}/versions/loader/{}", self.api_base_url, version);
        let response = reqwest::get(&url)
            .await
            .map_err(|e| e.to_string())?;

        if !response.status().is_success() {
            return Err(format!("Error al obtener información de Fabric Loader: {}", response.status()));
        }

        let loader_info: FabricLoaderInfo = response.json().await.map_err(|e| e.to_string())?;
        Ok(loader_info)
    }

    /// Verificar si una versión de Fabric Loader es compatible con una versión de Minecraft
    pub async fn is_fabric_compatible(&mut self, fabric_version: &str, minecraft_version: &str) -> Result<bool, String> {
        let loaders = self.get_fabric_loaders_for_version(minecraft_version).await?;
        
        Ok(loaders.iter().any(|loader| loader.version == fabric_version))
    }

    /// Obtener la versión más reciente estable de Fabric Loader para una versión de Minecraft
    pub async fn get_latest_stable_fabric(&mut self, minecraft_version: &str) -> Result<String, String> {
        let loaders = self.get_fabric_loaders_for_version(minecraft_version).await?;
        
        let stable_loaders: Vec<_> = loaders.iter()
            .filter(|loader| loader.stable)
            .collect();
        
        if stable_loaders.is_empty() {
            return Err(format!("No hay versiones estables de Fabric Loader para Minecraft {}", minecraft_version));
        }
        
        Ok(stable_loaders[0].version.clone())
    }

    /// Limpiar cache
    pub fn clear_cache(&mut self) {
        self.cache.clear();
    }

    /// Obtener estadísticas del cache
    pub fn get_cache_stats(&self) -> (usize, Vec<String>) {
        let cached_versions: Vec<String> = self.cache.keys().cloned().collect();
        (self.cache.len(), cached_versions)
    }
}

/// Utilidades para análisis de mods
pub struct ModAnalyzer;

impl ModAnalyzer {
    /// Analizar un mod JAR para extraer información de compatibilidad
    pub fn analyze_mod_jar(jar_data: &[u8]) -> Result<ModAnalysisResult, String> {
        use zip::ZipArchive;
        use std::io::Read;

        let cursor = std::io::Cursor::new(jar_data);
        let mut archive = ZipArchive::new(cursor).map_err(|e| e.to_string())?;

        let mut result = ModAnalysisResult {
            fabric_version_required: None,
            minecraft_versions: Vec::new(),
            mod_id: None,
            mod_version: None,
            dependencies: Vec::new(),
        };

        // Buscar fabric.mod.json
        for i in 0..archive.len() {
            let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
            let file_name = file.name().to_string();

            if file_name == "fabric.mod.json" {
                let mut content = String::new();
                file.read_to_string(&mut content).map_err(|e| e.to_string())?;
                
                // Parsear JSON (implementación simplificada)
                if let Ok(parsed) = Self::parse_fabric_mod_json(&content) {
                    result = parsed;
                }
                break;
            }
        }

        Ok(result)
    }

    /// Parsear fabric.mod.json (implementación simplificada)
    fn parse_fabric_mod_json(json_content: &str) -> Result<ModAnalysisResult, String> {
        use serde_json::Value;
        
        let json: Value = serde_json::from_str(json_content).map_err(|e| e.to_string())?;
        
        let mut result = ModAnalysisResult {
            fabric_version_required: None,
            minecraft_versions: Vec::new(),
            mod_id: None,
            mod_version: None,
            dependencies: Vec::new(),
        };

        // Extraer información básica
        if let Some(id) = json.get("id").and_then(|v| v.as_str()) {
            result.mod_id = Some(id.to_string());
        }

        if let Some(version) = json.get("version").and_then(|v| v.as_str()) {
            result.mod_version = Some(version.to_string());
        }

        // Extraer versiones de Minecraft soportadas
        if let Some(versions) = json.get("depends").and_then(|v| v.get("minecraft")).and_then(|v| v.as_str()) {
            result.minecraft_versions.push(versions.to_string());
        }

        // Extraer versión de Fabric requerida
        if let Some(fabric_version) = json.get("depends").and_then(|v| v.get("fabricloader")).and_then(|v| v.as_str()) {
            result.fabric_version_required = Some(fabric_version.to_string());
        }

        Ok(result)
    }
}

/// Resultado del análisis de un mod
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModAnalysisResult {
    pub fabric_version_required: Option<String>,
    pub minecraft_versions: Vec<String>,
    pub mod_id: Option<String>,
    pub mod_version: Option<String>,
    pub dependencies: Vec<String>,
}
