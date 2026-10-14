import { useState, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';

// Singleton global para Discord RPC
let globalDiscordRPCState = {
  isConnected: false,
  isConnecting: false,
  error: null as string | null,
  initialized: false
};

let globalListeners: Array<(state: typeof globalDiscordRPCState) => void> = [];

export interface DiscordRPCState {
  is_connected: boolean;
  current_activity: string | null;
  start_time: number | null;
}

// Función para inicializar Discord RPC globalmente
const initializeGlobalDiscordRPC = async () => {
  if (globalDiscordRPCState.initialized) {
    console.log('⚠️ Discord RPC ya está inicializado');
    return;
  }
  
  console.log('🚀 Iniciando conexión a Discord RPC...');
  globalDiscordRPCState.initialized = true;
  globalDiscordRPCState.isConnecting = true;
  notifyListeners();
  
  try {
    console.log('📡 Intentando conectar a Discord RPC...');
    
    // Agregar timeout de 10 segundos (aumentado para dar más tiempo)
    const connectPromise = invoke('discord_rpc_connect');
    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Timeout: Discord RPC no respondió en 10 segundos. Asegúrate de que Discord esté abierto.')), 10000)
    );
    
    await Promise.race([connectPromise, timeoutPromise]);
    console.log('✅ Conexión a Discord RPC exitosa');
    
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    const state = await invoke<DiscordRPCState>('discord_rpc_get_state');
    console.log('📊 Estado de Discord RPC:', state);
    
    globalDiscordRPCState.isConnected = state.is_connected;
    globalDiscordRPCState.isConnecting = false;
    globalDiscordRPCState.error = null;
    notifyListeners();
    
    // Verificar periódicamente
    setInterval(async () => {
      try {
        const state = await invoke<DiscordRPCState>('discord_rpc_get_state');
        if (globalDiscordRPCState.isConnected !== state.is_connected) {
          globalDiscordRPCState.isConnected = state.is_connected;
          notifyListeners();
        }
      } catch (err) {
      }
    }, 5000);
    
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    const isTimeout = errorMessage.includes('Timeout') || errorMessage.includes('timeout');
    
    // Solo mostrar error en consola si no es un timeout (Discord no disponible es esperado)
    if (!isTimeout) {
    console.error('Error inicializando Discord RPC globalmente:', err);
    } else {
      console.log('ℹ️ Discord no está disponible. Se reintentará automáticamente cuando Discord esté abierto.');
    }
    
    globalDiscordRPCState.isConnected = false;
    globalDiscordRPCState.isConnecting = false;
    globalDiscordRPCState.error = isTimeout ? null : (err as string); // No guardar errores de timeout
    notifyListeners();
    
    // Reintentar después de 30 segundos (reducido para detectar cuando Discord se abre)
    setTimeout(() => {
      if (!globalDiscordRPCState.initialized) return;
      globalDiscordRPCState.initialized = false;
      console.log('🔄 Reintentando conexión a Discord RPC...');
      initializeGlobalDiscordRPC();
    }, 30000);
  }
};

// Función para notificar a todos los listeners
const notifyListeners = () => {
  globalListeners.forEach(listener => listener(globalDiscordRPCState));
};

export const useDiscordRPC = () => {
  const [isConnected, setIsConnected] = useState(globalDiscordRPCState.isConnected);
  const [isConnecting, setIsConnecting] = useState(globalDiscordRPCState.isConnecting);
  const [error, setError] = useState<string | null>(globalDiscordRPCState.error);

  // Conectar a Discord RPC
  const connect = useCallback(async () => {
    if (isConnected || isConnecting) return;
    
    setIsConnecting(true);
    setError(null);
    
    try {
      await invoke('discord_rpc_connect');
      setIsConnected(true);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Error desconocido';
      setError(errorMessage);
      console.error('Error conectando Discord RPC:', errorMessage);
    } finally {
      setIsConnecting(false);
    }
  }, [isConnected, isConnecting]);

  // Desconectar de Discord RPC
  const disconnect = useCallback(async () => {
    if (!isConnected) return;
    
    try {
      await invoke('discord_rpc_disconnect');
      setIsConnected(false);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Error desconocido';
      setError(errorMessage);
      console.error('Error desconectando Discord RPC:', errorMessage);
    }
  }, [isConnected]);

  // Establecer estado del launcher
  const setLauncherState = useCallback(async (state: string) => {
    if (!isConnected) return;
    
    try {
      await invoke('discord_rpc_set_launcher_state', { state });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Error desconocido';
      console.error('Error actualizando estado del launcher:', errorMessage);
    }
  }, [isConnected]);

  // Establecer estado de juego
  const setPlayingState = useCallback(async (instanceName: string, version: string) => {
    if (!isConnected) return;
    
    try {
      await invoke('discord_rpc_set_playing_state', { 
        instanceName, 
        version 
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Error desconocido';
      console.error('Error actualizando estado de juego:', errorMessage);
    }
  }, [isConnected]);

  // Establecer estado de descarga
  const setDownloadingState = useCallback(async (modName: string, progress: number) => {
    if (!isConnected) return;
    
    try {
      await invoke('discord_rpc_set_downloading_state', { 
        modName, 
        progress: Math.min(100, Math.max(0, progress)) // Asegurar que esté entre 0-100
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Error desconocido';
      console.error('Error actualizando estado de descarga:', errorMessage);
    }
  }, [isConnected]);

  // Establecer estado de instalación
  const setInstallingState = useCallback(async (instanceName: string) => {
    if (!isConnected) return;
    
    try {
      await invoke('discord_rpc_set_installing_state', { instanceName });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Error desconocido';
      console.error('Error actualizando estado de instalación:', errorMessage);
    }
  }, [isConnected]);

  // Obtener estado actual
  const getState = useCallback(async (): Promise<DiscordRPCState | null> => {
    if (!isConnected) return null;
    
    try {
      const state = await invoke<DiscordRPCState>('discord_rpc_get_state');
      return state;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Error desconocido';
      console.error('Error obteniendo estado de Discord RPC:', errorMessage);
      return null;
    }
  }, [isConnected]);

  // Suscribirse a cambios globales
  useEffect(() => {
    const listener = (state: typeof globalDiscordRPCState) => {
      setIsConnected(state.isConnected);
      setIsConnecting(state.isConnecting);
      setError(state.error);
    };
    
    globalListeners.push(listener);
    
    // Inicializar Discord RPC si no está inicializado
    if (!globalDiscordRPCState.initialized) {
      console.log('🎮 Inicializando Discord RPC...');
      initializeGlobalDiscordRPC();
    }
    
    // Cleanup al desmontar
    return () => {
      const index = globalListeners.indexOf(listener);
      if (index > -1) {
        globalListeners.splice(index, 1);
      }
    };
  }, []);

  return {
    isConnected,
    isConnecting,
    error,
    connect,
    disconnect,
    setLauncherState,
    setPlayingState,
    setDownloadingState,
    setInstallingState,
    getState,
  };
};
