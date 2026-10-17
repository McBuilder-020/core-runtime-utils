#![allow(dead_code)]
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::env;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct JavaConfig {
    pub auto_detect: bool,
    pub executable_path: Option<String>,
    pub detected_paths: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MemoryConfig {
    pub min_memory: String,
    pub max_memory: String,
    pub auto_calculate: bool,
    pub available_ram: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AdvancedConfig {
    pub jvm_args: Vec<String>,
    pub game_args: Vec<String>,
    #[serde(default = "default_custom_java_args")]
    pub custom_java_args: bool,
    #[serde(default = "default_custom_game_args")]
    pub custom_game_args: bool,
    #[serde(default = "default_close_on_launch")]
    pub close_on_launch: bool,
    #[serde(default)]
    pub capture_directories: Vec<String>,
}

fn default_close_on_launch() -> bool { false }
fn default_custom_game_args() -> bool { false }
fn default_custom_java_args() -> bool { true }


#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LauncherConfig {
    pub java: JavaConfig,
    pub memory: MemoryConfig,
    pub advanced: AdvancedConfig,
}

impl Default for JavaConfig {
    fn default() -> Self {
        Self {
            auto_detect: true,
            executable_path: None,
            detected_paths: Vec::new(),
        }
    }
}

impl Default for MemoryConfig {
    fn default() -> Self {
        Self {
            min_memory: "1G".to_string(),
            max_memory: "2G".to_string(),
            auto_calculate: true,
            available_ram: 0,
        }
    }
}

impl Default for AdvancedConfig {
    fn default() -> Self {
        let mut jvm_args = vec![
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
            "-Dorg.lwjgl.util.Debug=false".to_string(),
            "-Dorg.lwjgl.util.DebugLoader=false".to_string(),
            "-Dorg.lwjgl.util.DebugAllocator=false".to_string(),
            "-Dorg.lwjgl.util.DebugStack=false".to_string(),
            "-Dorg.lwjgl.util.DebugMemory=false".to_string(),
            "-Dorg.lwjgl.util.DebugContext=false".to_string(),
            "-Dorg.lwjgl.util.DebugGL=false".to_string(),
            "-Dorg.lwjgl.util.DebugAL=false".to_string(),
            "-Dorg.lwjgl.util.DebugVulkan=false".to_string(),
            "-Djava.awt.headless=false".to_string(),
            "-Dorg.lwjgl.openal.allow=true".to_string(),
            "-Dorg.lwjgl.openal.force=true".to_string(),
            "-Dorg.lwjgl.openal.verbose=false".to_string(),
            "-Dorg.lwjgl.openal.threads=1".to_string(),
            "-Dminecraft.audio.enabled=true".to_string(),
            "-Dminecraft.sound.enabled=true".to_string(),
            "-Dminecraft.music.enabled=true".to_string(),
            "-Dminecraft.audio.driver=OpenAL".to_string(),
            "-Dminecraft.audio.device=default".to_string(),
            "-Dminecraft.audio.sampleRate=44100".to_string(),
            "-Dminecraft.audio.bufferSize=1024".to_string(),
            "-Dorg.lwjgl.openal.efx=false".to_string(),
            "-Dorg.lwjgl.openal.alc.efx=false".to_string(),
            "-Dminecraft.sound.load=true".to_string(),
            "-Dminecraft.sound.initialize=true".to_string(),
            "-Dminecraft.sound.registry=true".to_string(),
            "-Dminecraft.sound.manager=true".to_string(),
            "-Dminecraft.command.playsound=true".to_string(),
            "-Dminecraft.command.sound=true".to_string(),
            "-Dminecraft.sound.events=true".to_string(),
            "-Dminecraft.sound.categories=true".to_string(),
            "-Dminecraft.resources.audio=true".to_string(),
            "-Dminecraft.resources.sounds=true".to_string(),
            "-Dminecraft.resources.music=true".to_string(),
            "-Dorg.lwjgl.openal.listener.position=true".to_string(),
            "-Dorg.lwjgl.openal.listener.velocity=true".to_string(),
            "-Dorg.lwjgl.openal.listener.orientation=true".to_string(),
            "-Dorg.lwjgl.openal.source.position=true".to_string(),
            "-Dorg.lwjgl.openal.source.velocity=true".to_string(),
            "-Dorg.lwjgl.openal.source.gain=true".to_string(),
            "-Dorg.lwjgl.openal.source.pitch=true".to_string(),
            "-Dorg.lwjgl.openal.source.looping=true".to_string(),
            "-Dminecraft.assets.forceLoad=true".to_string(),
            "-Dminecraft.assets.sounds.forceLoad=true".to_string(),
            "-Dminecraft.assets.sounds.preload=true".to_string(),
            "-Dminecraft.assets.sounds.cache=true".to_string(),
            "-Dminecraft.assets.sounds.verify=true".to_string(),
            "-Dminecraft.sound.system.forceInit=true".to_string(),
            "-Dminecraft.sound.system.preload=true".to_string(),
            "-Dminecraft.sound.system.cache=true".to_string(),
            "-Dminecraft.sound.system.verify=true".to_string(),
            "-Dorg.lwjgl.openal.assets=true".to_string(),
            "-Dorg.lwjgl.openal.assets.preload=true".to_string(),
            "-Dorg.lwjgl.openal.assets.cache=true".to_string(),
            "-Dorg.lwjgl.openal.assets.verify=true".to_string(),
        ];

        #[cfg(target_os = "windows")]
        {
            jvm_args.extend(vec![
                "-Dsun.java2d.d3d=false".to_string(),
                "-Dsun.java2d.opengl=false".to_string(),
                "-Dsun.java2d.noddraw=true".to_string(),
                "-Dsun.java2d.ddoffscreen=false".to_string(),
                "-Dsun.java2d.pmoffscreen=false".to_string(),
                "-Djava.awt.graphicsenv=sun.awt.Win32GraphicsEnvironment".to_string(),
                "-Djava.awt.printerjob=sun.awt.windows.WPrinterJob".to_string(),
                "-Djavax.sound.sampled.Clip=com.sun.media.sound.DirectAudioDeviceProvider".to_string(),
                "-Djavax.sound.sampled.Port=com.sun.media.sound.PortMixerProvider".to_string(),
                "-Djavax.sound.sampled.SourceDataLine=com.sun.media.sound.DirectAudioDeviceProvider".to_string(),
                "-Djavax.sound.sampled.TargetDataLine=com.sun.media.sound.DirectAudioDeviceProvider".to_string(),
                "-Dorg.lwjgl.openal.device.name=DirectSound".to_string(),
                "-Dorg.lwjgl.openal.device.type=DirectSound".to_string(),
                "-Dorg.lwjgl.openal.device.capture=false".to_string(),
                "-Dorg.lwjgl.openal.device.playback=true".to_string(),
                "-Djavax.sound.sampled.AudioSystem=com.sun.media.sound.AudioSystem".to_string(),
                "-Djavax.sound.sampled.MixerProvider=com.sun.media.sound.DirectAudioDeviceProvider".to_string(),
                "-Djavax.sound.sampled.DataLineProvider=com.sun.media.sound.DirectAudioDeviceProvider".to_string(),
            ]);
        }

        #[cfg(target_os = "macos")]
        {
            jvm_args.extend(vec![
                "-XstartOnFirstThread".to_string(),
                "-Djava.awt.headless=false".to_string(),
            ]);
        }

        Self {
            jvm_args,
            game_args: vec![
                "--userType".to_string(),
                "legacy".to_string(),
                "--versionType".to_string(),
                "release".to_string(),
            ],
            custom_java_args: true,
            custom_game_args: false,
            close_on_launch: false,
            capture_directories: Vec::new(),
        }
    }
}

impl Default for LauncherConfig {
    fn default() -> Self {
        Self {
            java: JavaConfig::default(),
            memory: MemoryConfig::default(),
            advanced: AdvancedConfig::default(),
        }
    }
}

impl LauncherConfig {
    pub fn get_config_path() -> PathBuf {
        let mut config_dir = if cfg!(target_os = "windows") {
            let appdata = env::var("APPDATA").unwrap_or_else(|_| String::from(""));
            PathBuf::from(appdata)
        } else if cfg!(target_os = "macos") {
            let home = env::var("HOME").unwrap_or_else(|_| String::from(""));
            let mut path = PathBuf::from(home);
            path.push("Library");
            path.push("Application Support");
            path
        } else {
            let home = env::var("HOME").unwrap_or_else(|_| String::from(""));
            PathBuf::from(home)
        };
        config_dir.push(".ethernalclient");
        config_dir.push("config.json");
        config_dir
    }

    pub fn load() -> Result<Self, String> {
        let config_path = Self::get_config_path();
        if !config_path.exists() {
            return Ok(Self::default());
        }

        let content = fs::read_to_string(&config_path)
            .map_err(|e| format!("Error leyendo configuración: {}", e))?;

        let mut config: LauncherConfig = serde_json::from_str(&content)
            .map_err(|e| format!("Error parseando configuración: {}", e))?;

        // Actualizar RAM disponible si es necesario
        if config.memory.auto_calculate {
            config.memory.available_ram = get_available_ram();
        }

        Ok(config)
    }

    pub fn save(&self) -> Result<(), String> {
        let config_path = Self::get_config_path();
        if let Some(parent) = config_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Error creando directorio de configuración: {}", e))?;
        }

        let content = serde_json::to_string_pretty(self)
            .map_err(|e| format!("Error serializando configuración: {}", e))?;

        fs::write(&config_path, content)
            .map_err(|e| format!("Error guardando configuración: {}", e))?;

        Ok(())
    }

    pub fn get_java_executable(&self) -> String {
        if self.java.auto_detect {
            // Usar detección automática
            if let Some(path) = &self.java.executable_path {
                if is_java_valid(path) {
                    return path.clone();
                }
            }

            // Buscar en paths detectados
            for path in &self.java.detected_paths {
                if is_java_valid(path) {
                    return path.clone();
                }
            }
        }

        // Fallback a detección automática
        self.java.executable_path.clone().unwrap_or_else(|| "java".to_string())
    }

    pub fn get_memory_args(&self) -> Vec<String> {
        vec![
            format!("-Xms{}", sanitize_memory_value(&self.memory.min_memory)),
            format!("-Xmx{}", sanitize_memory_value(&self.memory.max_memory)),
        ]
    }

    pub fn calculate_optimal_memory(&mut self) {
        let available_mb = get_available_ram();
        self.memory.available_ram = available_mb;

        let max_ram_limit = 8192;
        let effective_ram = available_mb.min(max_ram_limit);
        let max_memory_mb = (effective_ram as f64 * 0.75) as u64;
        let min_memory_mb = (effective_ram as f64 * 0.25) as u64;

        self.memory.max_memory = format!("{}M", max_memory_mb);
        self.memory.min_memory = format!("{}M", min_memory_mb);
    }
}

/// Sanitize memory value to use Java-valid suffixes (G, M, K instead of GB, MB, KB)
fn sanitize_memory_value(value: &str) -> String {
    let trimmed = value.trim();
    // Handle "GB" -> "G", "MB" -> "M", "KB" -> "K" (case-insensitive)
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

pub fn get_available_ram() -> u64 {
    #[cfg(target_os = "windows")]
    {
        use std::mem;
        
        #[repr(C)]
        #[allow(non_snake_case)]
        struct MEMORYSTATUSEX {
            dwLength: u32,
            dwMemoryLoad: u32,
            ullTotalPhys: u64,
            ullAvailPhys: u64,
            ullTotalPageFile: u64,
            ullAvailPageFile: u64,
            ullTotalVirtual: u64,
            ullAvailVirtual: u64,
            ullAvailExtendedVirtual: u64,
        }

        #[link(name = "kernel32")]
        extern "system" {
            fn GlobalMemoryStatusEx(lpBuffer: *mut MEMORYSTATUSEX) -> i32;
        }

        let mut mem_status = MEMORYSTATUSEX {
            dwLength: mem::size_of::<MEMORYSTATUSEX>() as u32,
            dwMemoryLoad: 0,
            ullTotalPhys: 0,
            ullAvailPhys: 0,
            ullTotalPageFile: 0,
            ullAvailPageFile: 0,
            ullTotalVirtual: 0,
            ullAvailVirtual: 0,
            ullAvailExtendedVirtual: 0,
        };

        unsafe {
            if GlobalMemoryStatusEx(&mut mem_status) != 0 {
                return mem_status.ullTotalPhys / (1024 * 1024);
            }
        }
    }
    
    #[cfg(target_os = "linux")]
    {
        use std::fs;
        if let Ok(meminfo) = fs::read_to_string("/proc/meminfo") {
            for line in meminfo.lines() {
                if line.starts_with("MemTotal:") {
                    if let Some(kb_str) = line.split_whitespace().nth(1) {
                        if let Ok(kb) = kb_str.parse::<u64>() {
                            let mb = kb / 1024;
                            return mb;
                        }
                    }
                }
            }
        }
    }
    
    #[cfg(target_os = "macos")]
    {
        use std::process::Command;
        if let Ok(output) = Command::new("sysctl")
            .arg("-n")
            .arg("hw.memsize")
            .output() {
            if let Ok(output_str) = String::from_utf8(output.stdout) {
                let trimmed = output_str.trim();
                if !trimmed.is_empty() {
                    if let Ok(bytes) = trimmed.parse::<u64>() {
                        let mb = bytes / (1024 * 1024);
                        return mb;
                    }
                }
            }
        }
    }
    
    println!("[config] No se pudo detectar RAM, usando fallback de 4096 MB");
    4096
}

fn is_java_valid(java_path: &str) -> bool {
    use std::process::Command;

    let mut cmd = Command::new(java_path);
    cmd.arg("-version");
    
    // En Windows, configurar para que no muestre la ventana de CMD
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    
    if let Ok(output) = cmd.output() {
        return output.status.success();
    }

    false
}

pub fn detect_java_installations() -> Vec<String> {
    let mut installations = Vec::new();
    
    // Función helper para escanear directorios — busca bin/java(.exe) hasta 2
    // niveles profundos. Necesario porque ensure_java_21 deja el JDK en
    // <runtime>/java21/jdk-21.0.9+10/bin/java (depth 2), mientras que
    // distribuciones del sistema están en <root>/<jdk>/bin/java (depth 1).
    fn scan_dir_for_java(root_path: &str, installations: &mut Vec<String>) {
        let root = std::path::Path::new(root_path);
        if !root.exists() || !root.is_dir() {
            return;
        }

        let exe_name = if cfg!(windows) { "java.exe" } else { "java" };

        if let Ok(entries) = std::fs::read_dir(root) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_dir() { continue; }

                // Depth 1: <root>/<jdk>/bin/java
                let java_exe = path.join("bin").join(exe_name);
                if java_exe.exists() {
                    installations.push(java_exe.to_string_lossy().to_string());
                    continue;
                }

                // macOS: <root>/<jdk>/Contents/Home/bin/java
                let mac_java = path.join("Contents").join("Home").join("bin").join(exe_name);
                if mac_java.exists() {
                    installations.push(mac_java.to_string_lossy().to_string());
                    continue;
                }

                // Depth 2: <root>/<wrapper>/<jdk>/bin/java (caso bundled de
                // ensure_java_21 que crea wrapper "java21/" alrededor del jdk).
                if let Ok(sub_entries) = std::fs::read_dir(&path) {
                    for sub in sub_entries.flatten() {
                        let sub_path = sub.path();
                        if !sub_path.is_dir() { continue; }
                        let sub_java = sub_path.join("bin").join(exe_name);
                        if sub_java.exists() {
                            installations.push(sub_java.to_string_lossy().to_string());
                        }
                    }
                }
            }
        }
    }

    // 1. Siempre verificar PATH primero
    if is_java_valid("java") {
        installations.push("java".to_string());
    }

    // 1.5 Verificar runtime interno del launcher
    let base_dir = crate::assets::get_base_dir();
    let runtime_dir = base_dir.join("runtime");
    scan_dir_for_java(&runtime_dir.to_string_lossy(), &mut installations);

    // 2. Escaneo dinámico según SO
    if cfg!(windows) {
        let common_roots = vec![
            "C:\\Program Files\\Java",
            "C:\\Program Files\\Eclipse Adoptium",
            "C:\\Program Files\\Microsoft",
            "C:\\Program Files\\Azul Systems",
            "C:\\Program Files\\BellSoft",
            "C:\\Program Files\\Corretto",
            "C:\\Program Files\\Zulu",
        ];
        
        for root in common_roots {
            scan_dir_for_java(root, &mut installations);
        }
        
    } else if cfg!(target_os = "macos") {
        let common_roots = vec![
            "/Library/Java/JavaVirtualMachines",
            "/System/Library/Java/JavaVirtualMachines",
        ];
        
        for root in common_roots {
            scan_dir_for_java(root, &mut installations);
        }
        
    } else {
        // Linux
        let common_roots = vec![
            "/usr/lib/jvm",
            "/usr/java",
        ];
        
        for root in common_roots {
            scan_dir_for_java(root, &mut installations);
        }
    }

    // Filtrar duplicados y rutas inválidas
    installations.sort();
    installations.dedup();
    installations.retain(|path| is_java_valid(path));

    installations
}
