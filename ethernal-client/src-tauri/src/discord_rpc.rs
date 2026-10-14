#![allow(dead_code)]
use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscordRpcState {
    pub is_connected: bool,
    pub current_activity: Option<String>,
    pub start_time: Option<u64>,
}

pub struct DiscordRpcManager {
    client: Arc<Mutex<DiscordIpcClient>>,
    state: Arc<Mutex<DiscordRpcState>>,
    app_id: String,
}

impl DiscordRpcManager {
    pub fn new(app_id: String) -> Self {
        // Crear el cliente inmediatamente, pero no conectar todavía (lazy connection)
        let client = DiscordIpcClient::new(&app_id)
            .unwrap_or_else(|e| {
                eprintln!("[Discord RPC] Error creando cliente: {}", e);
                // Crear un cliente dummy que fallará en connect() pero no causará panic
                // Esto es necesario porque DiscordIpcClient no tiene un constructor que pueda fallar
                // En realidad, new() no debería fallar, así que esto es solo para seguridad
                panic!("No se pudo crear cliente Discord RPC: {}", e);
            });
        
        Self {
            client: Arc::new(Mutex::new(client)),
            state: Arc::new(Mutex::new(DiscordRpcState {
                is_connected: false,
                current_activity: None,
                start_time: None,
            })),
            app_id,
        }
    }

    /// Intenta conectar si no está conectado. Retorna true si está conectado o se conectó exitosamente.
    pub fn retry_if_not_ready(&self) -> Result<bool, String> {
        let mut client_guard = self.client.lock().map_err(|e| e.to_string())?;
        let mut state_guard = self.state.lock().map_err(|e| e.to_string())?;

        if state_guard.is_connected {
            return Ok(true);
        }

        // Intentar conectar
        println!("[Discord RPC] Intentando conectar...");
        match client_guard.connect() {
            Ok(_) => {
                println!("[Discord RPC] Conexión exitosa");
        state_guard.is_connected = true;
        state_guard.start_time = Some(
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_secs(),
        );
                Ok(true)
            }
            Err(e) => {
                println!("[Discord RPC] No se pudo conectar: {}", e);
                Ok(false) // Retornar false pero no error - esto es esperado si Discord no está abierto
            }
        }
    }

    pub fn connect(&self) -> Result<(), String> {
        // Usar retry_if_not_ready que ya maneja la conexión correctamente
        match self.retry_if_not_ready() {
            Ok(true) => {
                // Establecer estado inicial después de conectar
                self.set_activity("Playing Ethernal Client", "On the Main Menu", None)?;
                Ok(())
            },
            Ok(false) => {
                // No se pudo conectar, pero esto es esperado si Discord no está abierto
                // Retornar Ok para no causar errores
        Ok(())
            },
            Err(e) => Err(e)
        }
    }

    pub fn disconnect(&self) -> Result<(), String> {
        let mut client_guard = self.client.lock().map_err(|e| e.to_string())?;
        let mut state_guard = self.state.lock().map_err(|e| e.to_string())?;

        let _ = client_guard.close();
        state_guard.is_connected = false;
        state_guard.current_activity = None;
        state_guard.start_time = None;

        Ok(())
    }

    pub fn set_activity(
        &self,
        details: &str,
        state: &str,
        _large_image_key: Option<&str>,
    ) -> Result<(), String> {
        // Intentar conectar si no está conectado (lazy connection)
        if !self.retry_if_not_ready()? {
            // Si no se pudo conectar, simplemente retornar Ok sin hacer nada
            // Esto es el comportamiento esperado si Discord no está abierto
            return Ok(());
        }

        let mut client_guard = self.client.lock().map_err(|e| e.to_string())?;
        let mut state_guard = self.state.lock().map_err(|e| e.to_string())?;

            let mut activity_builder = activity::Activity::new()
                .details(details)
                .state(state);

            // Agregar timestamp de inicio si está disponible
            if let Some(start_time) = state_guard.start_time {
                activity_builder = activity_builder.timestamps(
                    activity::Timestamps::new().start(start_time as i64),
                );
            }

            // Agregar botones
            activity_builder = activity_builder.buttons(vec![
                activity::Button::new("Visitar Ethernal", "https://www.ethernalstudios.com"),
                activity::Button::new("Descargar Launcher", "https://www.ethernalstudios.com"),
            ]);

        // Intentar establecer la actividad
        let result = client_guard.set_activity(activity_builder.clone());
        
        // Si falla, intentar reconectar y volver a intentar
        if let Err(_) = result {
            println!("[Discord RPC] Reconectando después de error...");
            if let Err(e) = client_guard.reconnect() {
                println!("[Discord RPC] No se pudo reconectar: {}", e);
                state_guard.is_connected = false;
                return Ok(()); // Retornar Ok sin hacer nada si no se puede reconectar
            }
            // Intentar de nuevo después de reconectar
            client_guard.set_activity(activity_builder)
                .map_err(|e| format!("Error estableciendo actividad: {}", e))?;
        }

            state_guard.current_activity = Some(format!("{} - {}", details, state));
        Ok(())
    }

    pub fn set_launcher_state(&self, state: &str) -> Result<(), String> {
        self.set_activity("Playing Ethernal Client", state, Some("ethernal_logo"))
    }

    pub fn set_playing_state(&self, instance_name: &str, version: &str) -> Result<(), String> {
        self.set_activity(
            &format!("Playing {}", instance_name),
            &format!("Version {}", version),
            Some("minecraft_logo"),
        )
    }

    pub fn set_downloading_state(&self, mod_name: &str, progress: u8) -> Result<(), String> {
        self.set_activity(
            "Descargando mods",
            &format!("{} ({}%)", mod_name, progress),
            Some("download_icon"),
        )
    }

    pub fn set_installing_state(&self, instance_name: &str) -> Result<(), String> {
        self.set_activity(
            "Instalando instancia",
            &format!("Configurando {}", instance_name),
            Some("install_icon"),
        )
    }

    pub fn get_state(&self) -> Result<DiscordRpcState, String> {
        let state_guard = self.state.lock().map_err(|e| e.to_string())?;
        Ok(state_guard.clone())
    }
}

// Instancia global del manager
// Instancia global del manager
static DISCORD_RPC_MANAGER: std::sync::OnceLock<DiscordRpcManager> = std::sync::OnceLock::new();

pub fn init_discord_rpc(app_id: String) {
    let _ = DISCORD_RPC_MANAGER.set(DiscordRpcManager::new(app_id));
}

pub fn get_discord_rpc_manager() -> Result<&'static DiscordRpcManager, String> {
    DISCORD_RPC_MANAGER.get().ok_or("Discord RPC no ha sido inicializado".to_string())
}
