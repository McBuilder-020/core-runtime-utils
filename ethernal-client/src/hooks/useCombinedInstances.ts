import { useState, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';

interface NormalInstance {
  id: string;
  name: string;
  version: string;
  fabric: boolean;
  imageUrl?: string;
  whitelist?: boolean;
  visibility?: 'public' | 'whitelist';
  whitelistUsernames?: string[];
  whitelist_usernames?: string[];
  createdBy?: string;
  memoryAllocation?: string | null;
  enabledResourcePacks?: string[] | null;
  blockSingleplayer?: boolean;
  disableModsSingleplayer?: boolean;
  captureMetadataEnabled?: boolean;
}

type CombinedInstance = NormalInstance;

export function useCombinedInstances() {
  const [instances, setInstances] = useState<CombinedInstance[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadInstances = useCallback(async (username?: string, role?: string) => {
    setLoading(true);
    setError(null);

    try {
      // Cargar instancias normales con username y role opcionales
      const normalInstances = await invoke('get_instances', { username: username || null, role: role || null }) as any[];

      // Transformar las instancias, mapeando image_url a imageUrl y preservando el tipo
      const combined: CombinedInstance[] = normalInstances.map(inst => {
        const imageUrl = inst.image_url || inst.imageUrl || '';
        console.log(`Mapeando instancia ${inst.id}: image_url=${inst.image_url}, imageUrl=${inst.imageUrl}`);
        return {
          id: inst.id,
          name: inst.name,
          version: inst.version,
          fabric: inst.fabric,
          imageUrl: imageUrl,
          whitelist: inst.whitelist,
          visibility: inst.visibility,
          whitelistUsernames: inst.whitelistUsernames || inst.whitelist_usernames,
          createdBy: inst.created_by || inst.createdBy,
          memoryAllocation: inst.memoryAllocation || inst.memory_allocation || null,
          enabledResourcePacks: inst.enabled_resource_packs || inst.enabledResourcePacks || [],
          blockSingleplayer: !!(inst.blockSingleplayer ?? inst.block_singleplayer),
          disableModsSingleplayer: !!(inst.disableModsSingleplayer ?? inst.disable_mods_singleplayer),
          captureMetadataEnabled: inst.captureMetadataEnabled ?? inst.capture_metadata_enabled ?? true
        };
      });

      setInstances(combined);
      console.log('imageUrl de las instancias mapeadas:', combined.map(i => ({ id: i.id, name: i.name, imageUrl: i.imageUrl })));
      return combined;
    } catch (err) {
      setError(err as string);
      console.error('Error cargando instancias:', err);
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  // No cargar automáticamente al inicio, se cargará cuando se llame explícitamente

  return {
    instances,
    loading,
    error,
    loadInstances
  };
}
