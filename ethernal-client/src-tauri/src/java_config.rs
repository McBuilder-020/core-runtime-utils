#![allow(dead_code)]
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct JavaConfig {
    pub memory: MemoryConfig,
    pub jvm_args: Vec<String>,
    pub game_args: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MemoryConfig {
    pub min: String,
    pub max: String,
}

impl Default for JavaConfig {
    fn default() -> Self {
        #[allow(unused_mut)]
        let mut jvm_args = vec![
            // Argumentos básicos y seguros
            "-XX:+UseG1GC".to_string(),
            "-XX:+ParallelRefProcEnabled".to_string(),
            "-XX:MaxGCPauseMillis=200".to_string(),
            "-XX:+DisableExplicitGC".to_string(),
            "-XX:+AlwaysPreTouch".to_string(),
            "-XX:+PerfDisableSharedMem".to_string(),
            "-XX:MaxTenuringThreshold=1".to_string(),
            "-Dusing.aikars.flags=https://mcflags.emc.gs".to_string(),
            "-Daikars.new.flags=true".to_string(),
            "-XX:+UseCompressedOops".to_string(),
            // Argumentos para mejor compatibilidad con mods
            "-Djava.net.preferIPv4Stack=true".to_string(),
            "-Dfile.encoding=UTF-8".to_string(),
            "-Duser.country=US".to_string(),
            "-Duser.language=en".to_string(),
            // Workaround AMD: el decoder D3D12VA de FFmpeg crashea drivers AMD
            // en glDrawElements con texturas >=1440p (caso reportado v0.9.13/14).
            // Forzamos D3D11VA — soportado por todas las GPUs Windows y sin el bug.
            // Requiere el watermedia parcheado por Ethernal que respeta esta prop.
            "-Dwatermedia.hwaccel.skip=d3d12va".to_string(),
        ];
        
        // CRÍTICO: En macOS, LWJGL requiere -XstartOnFirstThread
        // Este argumento DEBE ser el primero en la lista de argumentos JVM
        #[cfg(target_os = "macos")]
        {
            jvm_args.insert(0, "-XstartOnFirstThread".to_string());
            println!("[java_config]  Argumento -XstartOnFirstThread agregado para macOS");
        }
        
        Self {
            memory: MemoryConfig {
                min: "2G".to_string(),
                max: "4G".to_string(),
            },
            jvm_args,
            game_args: vec![
                "--userType".to_string(),
                "legacy".to_string(),
                "--versionType".to_string(),
                "release".to_string(),
                "--width".to_string(),
                "854".to_string(),
                "--height".to_string(),
                "480".to_string(),
            ],
        }
    }
}

impl JavaConfig {
    pub fn get_memory_args(&self) -> Vec<String> {
        vec![
            format!("-Xms{}", sanitize_memory_value(&self.memory.min)),
            format!("-Xmx{}", sanitize_memory_value(&self.memory.max)),
        ]
    }

    pub fn get_all_jvm_args(&self) -> Vec<String> {
        let mut args = Vec::new();
        
        #[cfg(target_os = "macos")]
        {
            if let Some(pos) = self.jvm_args.iter().position(|arg| arg == "-XstartOnFirstThread") {
                args.push(self.jvm_args[pos].clone());
            }
        }
        
        args.extend(self.get_memory_args());
        
        #[cfg(target_os = "macos")]
        {
            args.extend(self.jvm_args.iter().filter(|arg| *arg != "-XstartOnFirstThread").cloned());
        }
        
        #[cfg(not(target_os = "macos"))]
        {
            args.extend(self.jvm_args.clone());
        }
        
        args
    }

    #[allow(dead_code)]
    pub fn get_game_args(&self, game_dir: &str, assets_dir: &str, version: &str, username: &str) -> Vec<String> {
        let mut args = vec![
            "--gameDir".to_string(),
            game_dir.to_string(),
            "--assetsDir".to_string(),
            assets_dir.to_string(),
            "--version".to_string(),
            version.to_string(),
            "--username".to_string(),
            username.to_string(),
            "--uuid".to_string(),
            "00000000-0000-0000-0000-000000000000".to_string(),
            "--accessToken".to_string(),
            "00000000000000000000000000000000".to_string(),
        ];
        args.extend(self.game_args.clone());
        args
    }

    pub fn get_game_args_with_auth(&self, game_dir: &str, assets_dir: &str, version: &str, username: &str, uuid: &str, access_token: &str) -> Vec<String> {
        let mut args = vec![
            "--gameDir".to_string(),
            game_dir.to_string(),
            "--assetsDir".to_string(),
            assets_dir.to_string(),
            "--version".to_string(),
            version.to_string(),
            "--username".to_string(),
            username.to_string(),
            "--uuid".to_string(),
            uuid.to_string(),
            "--accessToken".to_string(),
            access_token.to_string(),
        ];
        args.extend(self.game_args.clone());
        args
    }

    /// Configuración específica por versión (similar a Modrinth)
    pub fn for_version(version: &str) -> Self {
        let mut config = Self::default();
        
        // Configuraciones específicas por versión (similar a Modrinth)
        if version.starts_with("1.17") || version.starts_with("1.18") || version.starts_with("1.19") || version.starts_with("1.20") || version.starts_with("1.21") {
            // Versiones modernas - más memoria por defecto
            config.memory.min = "3G".to_string();
            config.memory.max = "6G".to_string();
            
            // Argumentos adicionales para versiones modernas (seguros)
            // UseZGC puede ser experimental, lo omitimos por compatibilidad
            // config.jvm_args.extend(vec![
            //     "-XX:+UseZGC".to_string(),
            // ]);
        } else if version.starts_with("1.16") || version.starts_with("1.15") || version.starts_with("1.14") {
            // Versiones intermedias
            config.memory.min = "2G".to_string();
            config.memory.max = "4G".to_string();
        } else {
            // Versiones antiguas - menos memoria
            config.memory.min = "1G".to_string();
            config.memory.max = "2G".to_string();
            
            // Remover argumentos que no son compatibles con versiones antiguas
            config.jvm_args.retain(|arg| !arg.contains("UseZGC") && !arg.contains("UseTransparentHugePages"));
        }
        
        config
    }
    
    /// Configuración específica para Fabric con argumentos críticos
    pub fn for_fabric(version: &str, client_jar_path: &str) -> Self {
        let mut config = Self::for_version(version);
        
        // CRÍTICO: En macOS, -XstartOnFirstThread DEBE ser el primer argumento
        // Si no está presente (por alguna razón), agregarlo al inicio
        #[cfg(target_os = "macos")]
        {
            if !config.jvm_args.iter().any(|arg| arg == "-XstartOnFirstThread") {
                config.jvm_args.insert(0, "-XstartOnFirstThread".to_string());
                println!("[java_config]  Argumento -XstartOnFirstThread agregado para macOS (Fabric)");
            }
        }
        
        // Argumentos JVM críticos para Fabric - PREVIENEN ERROR DE NAMESPACE
        let fabric_args = vec![
            // Deshabilitar modo desarrollo (fuerza uso de intermediary)
            "-Dfabric.development=false".to_string(),
            
            // Configurar entorno del loader
            "-Dfabric.dli.config=client".to_string(),
            "-Dfabric.dli.env=client".to_string(),
            
            // Deshabilitar remap de classpath (previene conflictos de namespace)
            "-Dfabric.remapClasspathFile=".to_string(),
            
            // Especificar ruta del client.jar
            format!("-Dfabric.gameJarPath.client={}", client_jar_path),
            
            // Permitir que el loader agregue opens necesarios
            "-Dfabric.addOpensToLoader=true".to_string(),
            
            // Forzar uso de mixin en modo producción
            "-Dmixin.env.remapRefMap=true".to_string(),
            "-Dmixin.env.refMapRemappingFile=".to_string(),
            
            // Prevenir conflictos de classloader con Mixin
            // Esto fuerza a Mixin a usar el mismo classloader que el loader
            "-Dmixin.service=net.fabricmc.loader.impl.launch.knot.MixinServiceKnot".to_string(),
            "-Dmixin.bootstrapService=net.fabricmc.loader.impl.launch.knot.MixinServiceKnotBootstrap".to_string(),
            
            // Configuraciones adicionales para estabilidad
            "-Dfabric.log.level=WARN".to_string(),
            "-Dfabric.log.disableAnsi=true".to_string(),
        ];
        
        // Argumentos para prevenir congelamientos durante carga de assets
        // Optimizados específicamente para packs grandes de mods (150+ mods)
        let performance_args = vec![
            // Desbloquear opciones experimentales PRIMERO (requerido para G1NewSizePercent, etc.)
            "-XX:+UnlockExperimentalVMOptions".to_string(),
            // Optimizaciones de GC más agresivas para prevenir congelamientos
            "-XX:+UseG1GC".to_string(),
            "-XX:+ParallelRefProcEnabled".to_string(),
            "-XX:MaxGCPauseMillis=100".to_string(), // Más agresivo: 100ms
            "-XX:+DisableExplicitGC".to_string(),
            "-XX:+AlwaysPreTouch".to_string(),
            
            // Optimizar para carga de recursos
            "-XX:+UseStringDeduplication".to_string(),
            "-XX:+OptimizeStringConcat".to_string(),
            
            // Mejorar rendimiento de carga de assets
            "-XX:+UseCompressedOops".to_string(),
            "-XX:+UseCompressedClassPointers".to_string(),
            
            // Configuración de GC más reactiva para evitar pausas largas
            "-XX:InitiatingHeapOccupancyPercent=35".to_string(), // Más reactivo: 35%
            "-XX:G1HeapRegionSize=16m".to_string(),
            // Argumentos experimentales (requieren UnlockExperimentalVMOptions)
            "-XX:G1NewSizePercent=20".to_string(),
            "-XX:G1MaxNewSizePercent=40".to_string(),
            "-XX:G1ReservePercent=20".to_string(),
            "-XX:ConcGCThreads=3".to_string(), // Reducido para evitar sobrecarga
            "-XX:ParallelGCThreads=6".to_string(), // Reducido para evitar sobrecarga
            
            // Mejorar rendimiento de I/O y carga de archivos
            "-Djava.net.preferIPv4Stack=true".to_string(),
            "-Dfile.encoding=UTF-8".to_string(),
            "-Dsun.java2d.opengl=false".to_string(),
            "-Dsun.java2d.d3d=false".to_string(),
            "-Dsun.java2d.noddraw=true".to_string(),
            
            // Reducir logging durante carga para mejorar rendimiento
            "-Dmixin.debug=false".to_string(),
            "-Dmixin.debug.verbose=false".to_string(),
            "-Dmixin.debug.export=false".to_string(),
            
            // Mejorar rendimiento de carga de recursos y assets
            "-Dminecraft.client.jar=client.jar".to_string(),
            "-Djava.awt.headless=false".to_string(),
            "-Dorg.lwjgl.util.Debug=false".to_string(),
            "-Dorg.lwjgl.util.NoChecks=false".to_string(),
        ];
        
        // Agregar argumentos de Fabric al final para que tengan prioridad
        config.jvm_args.extend(fabric_args);
        config.jvm_args.extend(performance_args);
        
        println!("[java_config] Configuración de Fabric aplicada para prevenir error de namespace");
        println!("[java_config] Argumentos de rendimiento agregados para mejorar carga de assets");
        
        config
    }
    
    /// Obtener argumentos optimizados según el tipo de instancia
    pub fn get_optimized_args(&self, use_fabric: bool) -> Vec<String> {
        let mut args = self.get_memory_args();
        
        if use_fabric {
            // Para Fabric, usar argumentos más conservadores
            args.extend(vec![
                "-XX:+UseG1GC".to_string(),
                "-XX:+ParallelRefProcEnabled".to_string(),
                "-XX:MaxGCPauseMillis=200".to_string(),
                "-XX:+DisableExplicitGC".to_string(),
                "-XX:+AlwaysPreTouch".to_string(),
                "-Dusing.aikars.flags=https://mcflags.emc.gs".to_string(),
                "-Daikars.new.flags=true".to_string(),
            ]);
        } else {
            // Para Vanilla, usar todos los argumentos optimizados
            args.extend(self.jvm_args.clone());
        }
        
        args
    }
}

#[allow(dead_code)]
pub fn get_java_config_for_instance(version: &str, use_fabric: bool) -> JavaConfig {
    if use_fabric {
        // Para Fabric, usar configuración especial (el client_jar_path se agregará después)
        JavaConfig::for_fabric(version, "")
    } else {
        // Para vanilla, usar configuración normal
        JavaConfig::for_version(version)
    }
}

/// Actualizar configuración de Java con la ruta real del client.jar para Fabric
pub fn update_fabric_client_jar_path(mut config: JavaConfig, client_jar_path: &str) -> JavaConfig {
    // Buscar y actualizar el argumento del client.jar
    for arg in &mut config.jvm_args {
        if arg.starts_with("-Dfabric.gameJarPath.client=") {
            *arg = format!("-Dfabric.gameJarPath.client={}", client_jar_path);
            break;
        }
    }
    
    // Si no existe, agregarlo
    if !config.jvm_args.iter().any(|arg| arg.starts_with("-Dfabric.gameJarPath.client=")) {
        config.jvm_args.push(format!("-Dfabric.gameJarPath.client={}", client_jar_path));
    }
    
    config
}

/// Sanitize memory value to use Java-valid suffixes (G, M, K instead of GB, MB, KB)
fn sanitize_memory_value(value: &str) -> String {
    let trimmed = value.trim();
    let upper = trimmed.to_uppercase();
    if upper.ends_with("GB") {
        format!("{}G", &trimmed[..trimmed.len() - 2])
    } else if upper.ends_with("MB") {
        format!("{}M", &trimmed[..trimmed.len() - 2])
    } else if upper.ends_with("KB") {
        format!("{}K", &trimmed[..trimmed.len() - 2])
    } else {
        trimmed.to_string()
    }
}
