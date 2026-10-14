// Panel admin de capes — catálogo (CRUD) + asignaciones + códigos canjeables.
//
// Estructura UI:
//   - Sidebar izquierda: lista de capes (con preview thumbnail) + botón "Nueva cape"
//   - Panel derecha: cape seleccionada
//       Tab "Detalle":      preview grande + metadata + edit + delete
//       Tab "Asignaciones": user_uuid → assign / revoke
//       Tab "Códigos":      generar N códigos + lista (copy, revoke)
import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import {
  Plus,
  Upload,
  Trash2,
  Copy,
  Check,
  X,
  RefreshCw,
  Ticket,
  Users as UsersIcon,
  Edit3,
  Shield,
  Image as ImageIcon,
  AlertTriangle,
  Search,
} from 'lucide-react';
import { useNotificationContext } from '../contexts/NotificationContext';

interface CapesManagerProps {
  server: string;
  staffHeaders: () => Record<string, string>;
  user?: { gamertag?: string; uuid?: string } | null;
  onBack: () => void;
}

type CapeKind = 'static' | 'animated';

type Cape = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  sha256: string;
  width: number;
  height: number;
  byte_size: number;
  kind?: CapeKind;
  frame_count?: number | null;
  is_active: boolean | number;
  created_at: string;
  created_by: string;
  retired_at: string | null;
  public_url: string | null;
};

// Mismas opciones que TEMPLATE_RESOLUTIONS en server/src/services/gif-capes.ts.
const TEMPLATE_RESOLUTIONS: ReadonlyArray<{ width: number; height: number; label: string }> = [
  { width: 64, height: 32, label: '64×32 (estándar)' },
  { width: 128, height: 64, label: '128×64 (HD)' },
  { width: 192, height: 96, label: '192×96' },
  { width: 256, height: 128, label: '256×128' },
];

type CapeAssignment = {
  id: number;
  cape_id: string;
  user_uuid: string;
  source: 'admin' | 'code' | 'event' | 'default';
  source_code_id: number | null;
  granted_by: string | null;
  granted_at: string;
  revoked_at: string | null;
  revoke_reason: string | null;
  is_equipped: number;
};

type LauncherUser = {
  gamertag: string;
  uuid: string;
  role: 'user' | 'staff' | 'admin' | 'betatester';
  isActive?: boolean;
  isBanned?: boolean;
};

type CapeCode = {
  id: number;
  code: string;
  display: string;
  cape_id: string;
  status: 'active' | 'redeemed' | 'expired' | 'revoked';
  created_at: string;
  expires_at: string | null;
  redeemed_by_uuid: string | null;
  redeemed_at: string | null;
  batch_id: string | null;
  notes: string | null;
};

function normalizeUuid(u: string): string {
  return (u || '').replace(/-/g, '').toLowerCase().trim();
}

// Renderiza solo la cara visible de la capa (región del atlas de la textura MC)
// en lugar del PNG crudo, usando la misma técnica de recorte por CSS que el
// modal de skins (clase .magical-cape-transform): contenedor con aspect 10/16 +
// overflow hidden y la imagen escalada/desplazada para mostrar x=1,y=1,w=10,h=16.
// Funciona tanto en texturas 64×32 como 128×64 porque los offsets son relativos.
// Para kind='animated', cicla el src entre frame-0000, frame-0001, ... (mismo
// patron de nombre que usa el server/agente) -- sin esto se veria solo el
// primer frame fijo, igual que en el juego antes del motor de animacion.
function useCapeFrameUrl(url: string | null | undefined, frameCount: number | null | undefined): string | null | undefined {
  const [frame, setFrame] = useState(0);
  const total = frameCount && frameCount > 1 ? frameCount : 0;

  useEffect(() => {
    setFrame(0);
    if (!total) return;
    const id = setInterval(() => setFrame((f) => (f + 1) % total), 33);
    return () => clearInterval(id);
  }, [url, total]);

  if (!url || !total || frame === 0) return url;
  return url.replace('-0000.', `-${String(frame).padStart(4, '0')}.`);
}

function CapePreview({
  url,
  containerClassName,
  kind,
  frameCount,
}: {
  url: string | null | undefined;
  containerClassName?: string;
  kind?: CapeKind;
  frameCount?: number | null;
}) {
  const [failed, setFailed] = useState(false);
  const animatedUrl = useCapeFrameUrl(url, kind === 'animated' ? frameCount : null);

  useEffect(() => { setFailed(false); }, [url]);

  if (!url || failed) {
    return (
      <div className={`flex items-center justify-center ${containerClassName || ''}`}>
        <ImageIcon className="w-5 h-5 text-white/30" />
      </div>
    );
  }

  return (
    <div className={`flex items-center justify-center ${containerClassName || ''}`}>
      <div
        style={{
          aspectRatio: '10 / 16',
          position: 'relative',
          overflow: 'hidden',
          height: '100%',
          borderRadius: '4px',
        }}
      >
        <img
          src={animatedUrl || url}
          alt="cape"
          onError={() => setFailed(true)}
          style={{
            position: 'absolute',
            objectFit: 'cover',
            imageRendering: 'pixelated',
            width: 'calc(64 / 10 * 100%)',
            height: 'calc(32 / 16 * 100%)',
            left: 'calc(1 / 10 * -100%)',
            top: 'calc(1 / 16 * -100%)',
            transform: 'scale(1.01)',
            transformOrigin: 'calc(10 / 2 / 64 * 100%) calc(16 / 2 / 32 * 100%)',
            maxWidth: 'none',
            maxHeight: 'none',
          }}
        />
      </div>
    </div>
  );
}

async function authHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  let token: string | null = null;
  try {
    token = await invoke<string | null>('get_access_token');
  } catch { /* ignorar */ }
  const h: Record<string, string> = { ...extra };
  if (token) h['Authorization'] = `Bearer ${token}`;
  return h;
}

export default function CapesManager({ server, onBack }: CapesManagerProps) {
  const { addNotification } = useNotificationContext();

  const [capes, setCapes] = useState<Cape[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCapeId, setSelectedCapeId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'detail' | 'assignments' | 'codes'>('detail');

  // Modales
  const [showUpload, setShowUpload] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<{ cape: Cape; hard: boolean } | null>(null);

  // Form upload
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadName, setUploadName] = useState('');
  const [uploadSlug, setUploadSlug] = useState('');
  const [uploadDesc, setUploadDesc] = useState('');
  const [uploadKind, setUploadKind] = useState<CapeKind>('static');
  const [uploadTemplate, setUploadTemplate] = useState(TEMPLATE_RESOLUTIONS[0]);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadPreview, setUploadPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  // Ref del object URL del preview para revocarlo sin depender de estado en closures
  const uploadPreviewRef = useRef<string | null>(null);

  // Edit
  const [editingMeta, setEditingMeta] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editActive, setEditActive] = useState(true);

  // Tab assignments
  const [assignments, setAssignments] = useState<CapeAssignment[]>([]);
  const [loadingAssignments, setLoadingAssignments] = useState(false);
  // Usuarios registrados en el launcher (para asignar la cape sin teclear el UUID)
  const [launcherUsers, setLauncherUsers] = useState<LauncherUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [assigningUuid, setAssigningUuid] = useState<string | null>(null);

  // Tab codes
  const [codes, setCodes] = useState<CapeCode[]>([]);
  const [loadingCodes, setLoadingCodes] = useState(false);
  const [genCount, setGenCount] = useState(10);
  const [genExpiry, setGenExpiry] = useState('');
  const [genNotes, setGenNotes] = useState('');
  const [generating, setGenerating] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const selectedCape = capes.find((c) => c.id === selectedCapeId) || null;

  // ============================ CARGA CAPES ============================
  const loadCapes = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await authHeaders();
      const r = await fetch(`${server}/api/capes?include_retired=0`, { headers });
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text().catch(() => '')}`);
      const data = await r.json();
      setCapes(data.capes || []);
    } catch (err: any) {
      console.error('[CapesManager] loadCapes', err);
      addNotification({ title: 'Error al cargar capas', text: String(err?.message || err), type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [server, addNotification]);

  useEffect(() => { loadCapes(); }, [loadCapes]);

  // ============================ UPLOAD ============================
  const onPickFile = useCallback((file: File | null) => {
    setUploadFile(file);
    // Revocar el object URL anterior vía ref (evita fugas y closures obsoletos)
    if (uploadPreviewRef.current) URL.revokeObjectURL(uploadPreviewRef.current);
    const url = file ? URL.createObjectURL(file) : null;
    uploadPreviewRef.current = url;
    setUploadPreview(url);
    // Derivar el nombre del filename (sin extensión) solo si está vacío
    if (file) setUploadName((prev) => prev || file.name.replace(/\.[^.]+$/, ''));
  }, []);

  // Lee un PNG o GIF (según uploadKind) desde una ruta del sistema (el drag & drop
  // nativo de Tauri entrega rutas, no objetos File) y lo convierte en File para
  // reusar el mismo flujo.
  const readPngFromPath = useCallback(
    async (path: string): Promise<File | null> => {
      const ext = uploadKind === 'animated' ? '.gif' : '.png';
      const mime = uploadKind === 'animated' ? 'image/gif' : 'image/png';
      const fileName = path.split(/[/\\]/).pop() || `cape${ext}`;
      if (!fileName.toLowerCase().endsWith(ext)) {
        addNotification({ title: 'Formato no válido', text: `Solo se aceptan archivos ${ext.slice(1).toUpperCase()}`, type: 'warning' });
        return null;
      }
      try {
        const data = await invoke<number[]>('read_skin_file', { path });
        const blob = new Blob([new Uint8Array(data)], { type: mime });
        return new File([blob], fileName, { type: mime });
      } catch (err: any) {
        addNotification({ title: 'Error al leer el archivo', text: String(err?.message || err), type: 'error' });
        return null;
      }
    },
    [addNotification, uploadKind]
  );

  // Drag & drop nativo de Tauri: cuando dragDrop está activo el webview no recibe
  // los File por HTML, hay que escuchar el evento nativo (entrega rutas). Se activa
  // solo mientras el modal de subida está abierto.
  useEffect(() => {
    if (!showUpload) return;
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    (async () => {
      try {
        const webview = getCurrentWebview();
        const un = await webview.onDragDropEvent(async (event) => {
          const payload = event.payload;
          if (payload.type === 'enter' || payload.type === 'over') {
            setIsDragOver(true);
          } else if (payload.type === 'leave') {
            setIsDragOver(false);
          } else if (payload.type === 'drop') {
            setIsDragOver(false);
            const path = payload.paths?.[0];
            if (!path) return;
            const file = await readPngFromPath(path);
            if (file) onPickFile(file);
          }
        });
        if (cancelled) un();
        else unlisten = un;
      } catch (err) {
        // En navegador (dev) no existe el webview de Tauri → se usa el fallback HTML5.
        console.warn('[CapesManager] drag-drop nativo no disponible:', err);
      }
    })();
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
      setIsDragOver(false);
    };
  }, [showUpload, onPickFile, readPngFromPath]);

  // Fallback HTML5 (modo navegador/dev). En Tauri estos no reciben los File.
  const onZoneDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.types.includes('Files')) {
      setIsDragOver(true);
      e.dataTransfer.dropEffect = 'copy';
    }
  };
  const onZoneDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  };
  const onZoneDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return; // En Tauri llega vacío; lo maneja el evento nativo
    const ext = uploadKind === 'animated' ? '.gif' : '.png';
    const mime = uploadKind === 'animated' ? 'image/gif' : 'image/png';
    if (file.type !== mime && !file.name.toLowerCase().endsWith(ext)) {
      addNotification({ title: 'Formato no válido', text: `Solo se aceptan archivos ${ext.slice(1).toUpperCase()}`, type: 'warning' });
      return;
    }
    onPickFile(file);
  };

  const submitUpload = async () => {
    if (!uploadFile || !uploadName.trim()) {
      addNotification({ title: 'Faltan campos', text: `Necesitas un nombre y un ${uploadKind === 'animated' ? 'GIF' : 'PNG'}`, type: 'warning' });
      return;
    }
    setUploading(true);
    try {
      const headers = await authHeaders();
      const fd = new FormData();
      fd.append('name', uploadName.trim());
      if (uploadSlug.trim()) fd.append('slug', uploadSlug.trim());
      if (uploadDesc.trim()) fd.append('description', uploadDesc.trim());
      fd.append('kind', uploadKind);
      if (uploadKind === 'animated') {
        fd.append('template_width', String(uploadTemplate.width));
        fd.append('template_height', String(uploadTemplate.height));
      }
      fd.append('texture', uploadFile);

      const r = await fetch(`${server}/api/capes`, { method: 'POST', headers, body: fd });
      if (!r.ok) {
        const body = await r.text().catch(() => '');
        throw new Error(`HTTP ${r.status}: ${body}`);
      }
      const data = await r.json();
      addNotification({ title: 'Cape creada', text: `${data.cape.name}`, type: 'success' });
      setShowUpload(false);
      setUploadName(''); setUploadSlug(''); setUploadDesc(''); setUploadKind('static'); setUploadTemplate(TEMPLATE_RESOLUTIONS[0]);
      onPickFile(null);
      await loadCapes();
      setSelectedCapeId(data.cape.id);
      setActiveTab('detail');
    } catch (err: any) {
      addNotification({ title: 'Error al subir cape', text: String(err?.message || err), type: 'error' });
    } finally {
      setUploading(false);
    }
  };

  // ============================ EDIT ============================
  const startEdit = () => {
    if (!selectedCape) return;
    setEditName(selectedCape.name);
    setEditDesc(selectedCape.description || '');
    setEditActive(!!selectedCape.is_active);
    setEditingMeta(true);
  };

  const submitEdit = async () => {
    if (!selectedCape) return;
    try {
      const headers = await authHeaders({ 'Content-Type': 'application/json' });
      const r = await fetch(`${server}/api/capes/${encodeURIComponent(selectedCape.id)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          name: editName.trim(),
          description: editDesc.trim() || null,
          is_active: editActive,
        }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text().catch(() => '')}`);
      addNotification({ title: 'Cape actualizada', text: editName, type: 'success' });
      setEditingMeta(false);
      await loadCapes();
    } catch (err: any) {
      addNotification({ title: 'Error al actualizar', text: String(err?.message || err), type: 'error' });
    }
  };

  // ============================ DELETE ============================
  const doDelete = async () => {
    if (!confirmDelete) return;
    const { cape, hard } = confirmDelete;
    try {
      const headers = await authHeaders();
      const url = `${server}/api/capes/${encodeURIComponent(cape.id)}${hard ? '?hard=1' : ''}`;
      const r = await fetch(url, { method: 'DELETE', headers });
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text().catch(() => '')}`);
      addNotification({
        title: hard ? 'Cape eliminada' : 'Cape retirada',
        text: cape.name,
        type: 'success',
      });
      setConfirmDelete(null);
      setSelectedCapeId(null);
      await loadCapes();
    } catch (err: any) {
      addNotification({ title: 'Error al eliminar', text: String(err?.message || err), type: 'error' });
    }
  };

  // ============================ ASSIGNMENTS ============================
  const loadAssignments = useCallback(async () => {
    if (!selectedCape) return;
    setLoadingAssignments(true);
    try {
      const headers = await authHeaders();
      const r = await fetch(
        `${server}/api/capes/${encodeURIComponent(selectedCape.id)}/assignments?limit=200`,
        { headers }
      );
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      setAssignments(data.assignments || []);
    } catch (err: any) {
      addNotification({ title: 'Error al cargar asignaciones', text: String(err?.message || err), type: 'error' });
    } finally {
      setLoadingAssignments(false);
    }
  }, [selectedCape, server, addNotification]);

  // Cargar usuarios registrados en el launcher (admin)
  const loadLauncherUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const headers = await authHeaders();
      const r = await fetch(`${server}/api/admin/users`, { headers });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      setLauncherUsers(Array.isArray(data.users) ? data.users : []);
    } catch (err: any) {
      addNotification({ title: 'Error al cargar usuarios', text: String(err?.message || err), type: 'error' });
    } finally {
      setLoadingUsers(false);
    }
  }, [server, addNotification]);

  // Asigna la cape a un UUID concreto (idempotente en el backend)
  const assignToUuid = async (rawUuid: string, label?: string) => {
    if (!selectedCape) return;
    const uuid = normalizeUuid(rawUuid);
    if (!/^[a-f0-9]{32}$/.test(uuid)) {
      addNotification({ title: 'UUID inválido', text: '32 hex chars (con o sin dashes)', type: 'warning' });
      return;
    }
    setAssigningUuid(uuid);
    try {
      const headers = await authHeaders({ 'Content-Type': 'application/json' });
      const r = await fetch(`${server}/api/capes/${encodeURIComponent(selectedCape.id)}/assign`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ user_uuid: uuid }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text().catch(() => '')}`);
      addNotification({ title: 'Cape asignada', text: label || (uuid.slice(0, 8) + '…'), type: 'success' });
      await loadAssignments();
    } catch (err: any) {
      addNotification({ title: 'Error al asignar', text: String(err?.message || err), type: 'error' });
    } finally {
      setAssigningUuid(null);
    }
  };

  const doRevoke = async (uuid: string) => {
    if (!selectedCape) return;
    if (!confirm(`Revocar cape de ${uuid.slice(0, 8)}…?`)) return;
    try {
      const headers = await authHeaders();
      const r = await fetch(
        `${server}/api/capes/${encodeURIComponent(selectedCape.id)}/assign/${encodeURIComponent(uuid)}`,
        { method: 'DELETE', headers }
      );
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      addNotification({ title: 'Asignación revocada', type: 'success' });
      await loadAssignments();
    } catch (err: any) {
      addNotification({ title: 'Error al revocar', text: String(err?.message || err), type: 'error' });
    }
  };

  // ============================ CODES ============================
  const loadCodes = useCallback(async () => {
    if (!selectedCape) return;
    setLoadingCodes(true);
    try {
      const headers = await authHeaders();
      const r = await fetch(
        `${server}/api/capes/${encodeURIComponent(selectedCape.id)}/codes?limit=200`,
        { headers }
      );
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      setCodes(data.codes || []);
    } catch (err: any) {
      addNotification({ title: 'Error al cargar códigos', text: String(err?.message || err), type: 'error' });
    } finally {
      setLoadingCodes(false);
    }
  }, [selectedCape, server, addNotification]);

  const doGenerateCodes = async () => {
    if (!selectedCape) return;
    if (genCount < 1 || genCount > 500) {
      addNotification({ title: 'Count inválido', text: '1-500', type: 'warning' });
      return;
    }
    setGenerating(true);
    try {
      const headers = await authHeaders({ 'Content-Type': 'application/json' });
      const body: any = { count: genCount };
      if (genExpiry) body.expires_at = new Date(genExpiry).toISOString();
      if (genNotes.trim()) body.notes = genNotes.trim();
      const r = await fetch(`${server}/api/capes/${encodeURIComponent(selectedCape.id)}/codes`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${await r.text().catch(() => '')}`);
      const data = await r.json();
      addNotification({
        title: `${data.count} códigos generados`,
        text: `Batch ${data.batch_id.slice(0, 8)}…`,
        type: 'success',
      });
      setGenNotes('');
      await loadCodes();
    } catch (err: any) {
      addNotification({ title: 'Error al generar códigos', text: String(err?.message || err), type: 'error' });
    } finally {
      setGenerating(false);
    }
  };

  const doRevokeCode = async (codeId: number) => {
    if (!confirm('¿Revocar este código?')) return;
    try {
      const headers = await authHeaders();
      const r = await fetch(`${server}/api/capes/codes/${codeId}`, { method: 'DELETE', headers });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      addNotification({ title: 'Código revocado', type: 'success' });
      await loadCodes();
    } catch (err: any) {
      addNotification({ title: 'Error al revocar código', text: String(err?.message || err), type: 'error' });
    }
  };

  const copyCode = (display: string) => {
    navigator.clipboard.writeText(display).then(() => {
      setCopiedCode(display);
      setTimeout(() => setCopiedCode(null), 1500);
    });
  };

  const copyAllActiveCodes = () => {
    const active = codes.filter((c) => c.status === 'active').map((c) => c.display).join('\n');
    if (!active) {
      addNotification({ title: 'No hay códigos activos', type: 'warning' });
      return;
    }
    navigator.clipboard.writeText(active);
    addNotification({ title: `${codes.filter((c) => c.status === 'active').length} códigos copiados`, type: 'success' });
  };

  // Carga tab content al cambiar
  useEffect(() => {
    if (!selectedCape) return;
    if (activeTab === 'assignments') { loadAssignments(); loadLauncherUsers(); }
    if (activeTab === 'codes') loadCodes();
  }, [selectedCape, activeTab, loadAssignments, loadCodes, loadLauncherUsers]);

  // ============================ RENDER ============================
  return (
    <div className="w-full h-full flex flex-col gap-4 p-4 sm:p-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Shield className="w-6 h-6 text-white/70" />
          <h1 className="text-2xl font-bold text-white">Capas</h1>
          <span className="text-sm text-white/50">{capes.length} {capes.length === 1 ? 'capa' : 'capas'}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={loadCapes}
            className="p-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 transition-colors text-white/70 hover:text-white"
            title="Recargar"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={() => setShowUpload(true)}
            className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white/90 hover:text-white transition-colors flex items-center gap-2 font-medium"
          >
            <Plus className="w-4 h-4" /> Nueva cape
          </button>
          <button
            onClick={onBack}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 hover:text-white text-sm"
          >
            Volver
          </button>
        </div>
      </div>

      <div className="flex-1 flex gap-4 min-h-0">
        {/* Sidebar: lista capes */}
        <div className="w-72 flex-shrink-0 glass-panel rounded-2xl p-3 overflow-y-auto flex flex-col gap-2">
          {loading ? (
            <div className="text-white/50 text-sm p-4 text-center">Cargando…</div>
          ) : capes.length === 0 ? (
            <div className="text-white/50 text-sm p-4 text-center">
              <ImageIcon className="w-8 h-8 mx-auto mb-2 opacity-50" />
              No hay capes todavía.
              <br />
              <button onClick={() => setShowUpload(true)} className="text-white/70 hover:underline mt-2">
                Sube la primera
              </button>
            </div>
          ) : (
            capes.map((cape) => (
              <button
                key={cape.id}
                onClick={() => { setSelectedCapeId(cape.id); setActiveTab('detail'); }}
                className={`flex items-center gap-3 p-2 rounded-xl border transition-colors text-left ${
                  selectedCapeId === cape.id
                    ? 'bg-white/15 border-white/30 text-white'
                    : 'bg-white/5 border-white/10 hover:bg-white/10 text-white/80'
                }`}
              >
                <CapePreview
                  url={cape.public_url}
                  kind={cape.kind}
                  frameCount={cape.frame_count}
                  containerClassName="w-12 h-12 rounded-lg overflow-hidden bg-black/30 flex-shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="truncate font-medium text-sm">{cape.name}</div>
                  <div className="truncate text-xs text-white/50">{cape.slug}</div>
                </div>
                {!cape.is_active && (
                  <span className="text-[10px] text-[#c9a075] bg-orange-500/10 px-1.5 py-0.5 rounded">off</span>
                )}
              </button>
            ))
          )}
        </div>

        {/* Panel derecha: detalle */}
        <div className="flex-1 glass-panel rounded-2xl p-5 overflow-y-auto min-w-0">
          {!selectedCape ? (
            <div className="h-full flex items-center justify-center text-white/40">
              Selecciona una cape de la izquierda
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {/* Tabs */}
              <div className="flex gap-1 border-b border-white/10 pb-0">
                {(['detail', 'assignments', 'codes'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setActiveTab(t)}
                    className={`px-4 py-2 text-sm font-medium relative transition-colors ${
                      activeTab === t ? 'text-white' : 'text-white/50 hover:text-white/80'
                    }`}
                  >
                    {t === 'detail' && 'Detalle'}
                    {t === 'assignments' && 'Asignaciones'}
                    {t === 'codes' && 'Códigos'}
                    {activeTab === t && (
                      <motion.div
                        layoutId="activeCapeTab"
                        className="absolute -bottom-px left-0 right-0 h-0.5 bg-white"
                      />
                    )}
                  </button>
                ))}
              </div>

              {/* TAB: Detail */}
              {activeTab === 'detail' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <CapePreview
                      url={selectedCape.public_url}
                      kind={selectedCape.kind}
                      frameCount={selectedCape.frame_count}
                      containerClassName="h-80 bg-black/30 rounded-xl overflow-hidden border border-white/10 p-4"
                    />
                  </div>

                  <div className="flex flex-col gap-3">
                    {editingMeta ? (
                      <>
                        <label className="text-xs text-white/60">Nombre</label>
                        <input
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white"
                          maxLength={120}
                        />
                        <label className="text-xs text-white/60">Descripción</label>
                        <textarea
                          value={editDesc}
                          onChange={(e) => setEditDesc(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white text-sm"
                          rows={3}
                        />
                        <label className="flex items-center gap-2 text-sm text-white/80 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editActive}
                            onChange={(e) => setEditActive(e.target.checked)}
                            className="accent-white"
                          />
                          Activa (visible para usuarios y mod)
                        </label>
                        <div className="flex gap-2 mt-2">
                          <button onClick={submitEdit} className="flex-1 px-3 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-sm font-medium">
                            Guardar
                          </button>
                          <button onClick={() => setEditingMeta(false)} className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 text-sm">
                            Cancelar
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <h2 className="text-2xl font-bold text-white">{selectedCape.name}</h2>
                        <div className="text-sm text-white/50 font-mono">{selectedCape.slug}</div>
                        {selectedCape.description && (
                          <p className="text-sm text-white/70 leading-relaxed">{selectedCape.description}</p>
                        )}
                        <div className="text-xs text-white/40">
                          Creada {new Date(selectedCape.created_at).toLocaleString()} por {selectedCape.created_by.slice(0, 16)}…
                        </div>
                        <div className="text-xs text-white/30 font-mono">
                          {selectedCape.width}×{selectedCape.height} · {(selectedCape.byte_size / 1024).toFixed(1)} KB · sha256 {selectedCape.sha256.slice(0, 12)}…
                        </div>
                        <div className="flex flex-wrap gap-2 mt-2">
                          <span className={`text-xs px-2 py-1 rounded ${selectedCape.is_active ? 'bg-green-500/10 text-[#6fae8f] border border-green-500/30' : 'bg-orange-500/10 text-[#c9a075] border border-orange-500/30'}`}>
                            {selectedCape.is_active ? 'Activa' : 'Inactiva'}
                          </span>
                          <span className="text-xs px-2 py-1 rounded bg-white/5 text-white/70 border border-white/10 font-mono">
                            id: {selectedCape.id}
                          </span>
                        </div>
                        <div className="flex gap-2 mt-4">
                          <button onClick={startEdit} className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 text-sm flex items-center gap-2">
                            <Edit3 className="w-4 h-4" /> Editar
                          </button>
                          <button
                            onClick={() => setConfirmDelete({ cape: selectedCape, hard: false })}
                            className="px-3 py-2 rounded-lg bg-orange-500/10 hover:bg-orange-500/20 border border-orange-500/30 text-[#c9a075] text-sm flex items-center gap-2"
                          >
                            <Trash2 className="w-4 h-4" /> Retirar
                          </button>
                          <button
                            onClick={() => setConfirmDelete({ cape: selectedCape, hard: true })}
                            className="px-3 py-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-[#cf8f8f] text-sm flex items-center gap-2"
                          >
                            <Trash2 className="w-4 h-4" /> Eliminar
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* TAB: Assignments */}
              {activeTab === 'assignments' && (
                <div className="flex flex-col gap-4">
                  {/* Usuarios registrados en el launcher */}
                  {(() => {
                    const assignedSet = new Set(
                      assignments.filter((a) => !a.revoked_at).map((a) => normalizeUuid(a.user_uuid))
                    );
                    const q = userSearch.toLowerCase().trim();
                    const filtered = launcherUsers
                      .filter((u) => !u.isBanned)
                      .filter((u) => !q || u.gamertag.toLowerCase().includes(q) || normalizeUuid(u.uuid).includes(normalizeUuid(q)));
                    return (
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                          <UsersIcon className="w-5 h-5 text-white/70" />
                          <h3 className="text-lg font-semibold text-white">Asignar a usuarios del launcher</h3>
                          <span className="text-xs text-white/40">{filtered.length}</span>
                          <button
                            onClick={() => { loadLauncherUsers(); loadAssignments(); }}
                            className="ml-auto p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/60"
                            title="Recargar"
                          >
                            <RefreshCw className={`w-4 h-4 ${loadingUsers || loadingAssignments ? 'animate-spin' : ''}`} />
                          </button>
                        </div>
                        <div className="flex items-center gap-2 px-3 rounded-lg bg-white/5 border border-white/10 focus-within:border-white/30">
                          <Search
                            className="text-white/40 shrink-0"
                            style={{ width: 16, height: 16 }}
                          />
                          <input
                            value={userSearch}
                            onChange={(e) => setUserSearch(e.target.value)}
                            placeholder="Buscar por gamertag o UUID…"
                            className="flex-1 min-w-0 bg-transparent border-0 outline-none py-2 text-white text-sm placeholder-white/40"
                          />
                        </div>
                        <div className="border border-white/10 rounded-xl overflow-hidden max-h-64 overflow-y-auto divide-y divide-white/5">
                          {loadingUsers && launcherUsers.length === 0 ? (
                            <div className="p-6 text-center text-white/40 text-sm">Cargando usuarios…</div>
                          ) : filtered.length === 0 ? (
                            <div className="p-6 text-center text-white/40 text-sm">No hay usuarios</div>
                          ) : (
                            filtered.map((u) => {
                              const uuid = normalizeUuid(u.uuid);
                              const isAssigned = assignedSet.has(uuid);
                              const busy = assigningUuid === uuid;
                              return (
                                <div key={u.gamertag} className="flex items-center gap-3 px-3 py-2">
                                  <img
                                    className="w-8 h-8 rounded-lg border border-white/10 object-cover flex-shrink-0"
                                    src={`https://crafatar.com/avatars/${u.uuid}?overlay&size=32`}
                                    onError={(ev) => {
                                      (ev.target as HTMLImageElement).src = `https://mc-heads.net/avatar/${encodeURIComponent(u.gamertag)}/32`;
                                    }}
                                    alt={u.gamertag}
                                  />
                                  <div className="flex-1 min-w-0">
                                    <div className="truncate text-sm text-white/90">{u.gamertag}</div>
                                    <div className="truncate text-[11px] text-white/40 font-mono">{uuid.slice(0, 16)}…</div>
                                  </div>
                                  {isAssigned ? (
                                    <button
                                      onClick={() => doRevoke(uuid)}
                                      className="px-3 py-1.5 rounded-lg bg-green-500/10 hover:bg-red-500/20 border border-green-500/30 hover:border-red-500/30 text-[#6fae8f] hover:text-[#cf8f8f] text-xs font-medium flex items-center gap-1.5 transition-colors"
                                      title="Revocar"
                                    >
                                      <Check className="w-3.5 h-3.5" /> Asignada
                                    </button>
                                  ) : (
                                    <button
                                      onClick={() => assignToUuid(u.uuid, u.gamertag)}
                                      disabled={busy}
                                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/20 text-white/90 hover:text-white text-xs font-medium disabled:opacity-50 flex items-center gap-1.5"
                                    >
                                      <Plus className="w-3.5 h-3.5" /> {busy ? 'Asignando…' : 'Asignar'}
                                    </button>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })()}
                  <div className="border border-white/10 rounded-xl overflow-hidden">
                    {assignments.length === 0 && !loadingAssignments ? (
                      <div className="p-6 text-center text-white/40 text-sm">Sin asignaciones todavía</div>
                    ) : (
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="bg-white/5 text-white/60 text-xs uppercase">
                            <th className="text-left p-2 font-medium">UUID</th>
                            <th className="text-left p-2 font-medium">Fuente</th>
                            <th className="text-left p-2 font-medium">Otorgada</th>
                            <th className="text-left p-2 font-medium">Equipada</th>
                            <th className="p-2"></th>
                          </tr>
                        </thead>
                        <tbody>
                          {assignments.map((a) => (
                            <tr key={a.id} className="border-t border-white/5 text-white/80">
                              <td className="p-2 font-mono text-xs">{a.user_uuid}</td>
                              <td className="p-2"><span className="text-xs px-1.5 py-0.5 rounded bg-white/5">{a.source}</span></td>
                              <td className="p-2 text-xs text-white/60">{new Date(a.granted_at).toLocaleString()}</td>
                              <td className="p-2">{a.is_equipped ? <Check className="w-4 h-4 text-[#5fa07f]" /> : <span className="text-white/30">·</span>}</td>
                              <td className="p-2 text-right">
                                <button
                                  onClick={() => doRevoke(a.user_uuid)}
                                  className="p-1.5 rounded-md bg-red-500/10 hover:bg-red-500/20 text-[#cf8f8f]"
                                  title="Revocar"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )}

              {/* TAB: Codes */}
              {activeTab === 'codes' && (
                <div className="flex flex-col gap-4">
                  <div className="flex items-center gap-2">
                    <Ticket className="w-5 h-5 text-white/70" />
                    <h3 className="text-lg font-semibold text-white">Códigos canjeables</h3>
                    <button
                      onClick={loadCodes}
                      className="ml-auto p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/60"
                    >
                      <RefreshCw className={`w-4 h-4 ${loadingCodes ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                    <div>
                      <label className="text-xs text-white/60 block mb-1">Cantidad (1-500)</label>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={genCount}
                        onChange={(e) => setGenCount(parseInt(e.target.value) || 1)}
                        className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-white/60 block mb-1">Expira (opcional)</label>
                      <input
                        type="datetime-local"
                        value={genExpiry}
                        onChange={(e) => setGenExpiry(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white text-sm"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="text-xs text-white/60 block mb-1">Notas (opcional)</label>
                      <input
                        value={genNotes}
                        onChange={(e) => setGenNotes(e.target.value)}
                        placeholder="ej: drop evento navidad 2026"
                        className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white text-sm"
                        maxLength={255}
                      />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={doGenerateCodes}
                      disabled={generating}
                      className="px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-sm font-medium disabled:opacity-50"
                    >
                      {generating ? 'Generando…' : `Generar ${genCount} código${genCount !== 1 ? 's' : ''}`}
                    </button>
                    <button
                      onClick={copyAllActiveCodes}
                      className="px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white/70 text-sm flex items-center gap-2"
                    >
                      <Copy className="w-4 h-4" /> Copiar activos
                    </button>
                  </div>

                  <div className="border border-white/10 rounded-xl overflow-hidden">
                    {codes.length === 0 && !loadingCodes ? (
                      <div className="p-6 text-center text-white/40 text-sm">Sin códigos todavía</div>
                    ) : (
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="bg-white/5 text-white/60 text-xs uppercase">
                            <th className="text-left p-2 font-medium">Código</th>
                            <th className="text-left p-2 font-medium">Estado</th>
                            <th className="text-left p-2 font-medium">Generado</th>
                            <th className="text-left p-2 font-medium">Canjeado</th>
                            <th className="p-2"></th>
                          </tr>
                        </thead>
                        <tbody>
                          {codes.map((c) => (
                            <tr key={c.id} className="border-t border-white/5 text-white/80">
                              <td className="p-2 font-mono text-xs">{c.display}</td>
                              <td className="p-2">
                                <span className={`text-xs px-1.5 py-0.5 rounded ${
                                  c.status === 'active' ? 'bg-green-500/10 text-[#6fae8f]' :
                                  c.status === 'redeemed' ? 'bg-blue-500/10 text-[#84a8cf]' :
                                  c.status === 'expired' ? 'bg-orange-500/10 text-[#c9a075]' :
                                  'bg-red-500/10 text-[#cf8f8f]'
                                }`}>{c.status}</span>
                              </td>
                              <td className="p-2 text-xs text-white/60">{new Date(c.created_at).toLocaleString()}</td>
                              <td className="p-2 text-xs text-white/60">
                                {c.redeemed_by_uuid ? (
                                  <span className="font-mono">{c.redeemed_by_uuid.slice(0, 8)}…</span>
                                ) : '—'}
                              </td>
                              <td className="p-2 text-right">
                                <div className="flex items-center gap-1 justify-end">
                                  <button
                                    onClick={() => copyCode(c.display)}
                                    className="p-1.5 rounded-md bg-white/5 hover:bg-white/10 text-white/60"
                                    title="Copiar"
                                  >
                                    {copiedCode === c.display ? <Check className="w-3.5 h-3.5 text-[#5fa07f]" /> : <Copy className="w-3.5 h-3.5" />}
                                  </button>
                                  {c.status === 'active' && (
                                    <button
                                      onClick={() => doRevokeCode(c.id)}
                                      className="p-1.5 rounded-md bg-red-500/10 hover:bg-red-500/20 text-[#cf8f8f]"
                                      title="Revocar"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Modal: Upload */}
      <AnimatePresence>
        {showUpload && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => !uploading && setShowUpload(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="glass-panel rounded-2xl p-6 w-full max-w-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-bold text-white flex items-center gap-2">
                  <Upload className="w-5 h-5 text-white/70" /> Nueva cape
                </h2>
                <button onClick={() => setShowUpload(false)} className="text-white/50 hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex flex-col gap-3">
                <div>
                  <label className="text-xs text-white/60 block mb-1">Tipo</label>
                  <div className="flex gap-2">
                    {(['static', 'animated'] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => { if (uploadKind !== k) { setUploadKind(k); onPickFile(null); } }}
                        className={`flex-1 px-3 py-2 rounded-lg border text-sm font-medium transition-colors ${
                          uploadKind === k
                            ? 'bg-white/15 border-white/30 text-white'
                            : 'bg-white/5 border-white/10 text-white/50 hover:text-white/80'
                        }`}
                      >
                        {k === 'static' ? 'Estática' : 'Animada (GIF)'}
                      </button>
                    ))}
                  </div>
                </div>

                {uploadKind === 'animated' && (
                  <div>
                    <label className="text-xs text-white/60 block mb-1">Resolución de la plantilla</label>
                    <select
                      value={`${uploadTemplate.width}x${uploadTemplate.height}`}
                      onChange={(e) => {
                        const t = TEMPLATE_RESOLUTIONS.find((r) => `${r.width}x${r.height}` === e.target.value);
                        if (t) setUploadTemplate(t);
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white text-sm"
                    >
                      {TEMPLATE_RESOLUTIONS.map((r) => (
                        <option key={`${r.width}x${r.height}`} value={`${r.width}x${r.height}`} className="bg-[#1a1a1a]">
                          {r.label}
                        </option>
                      ))}
                    </select>
                    <div className="text-xs text-white/40 mt-1">
                      Cada frame del GIF se recorta y escala a esta resolución. Se toman todos los frames del GIF.
                    </div>
                  </div>
                )}

                <div>
                  <label className="text-xs text-white/60 block mb-1">
                    {uploadKind === 'animated' ? 'GIF' : 'PNG (64×32 o 128×64)'}
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={uploadKind === 'animated' ? 'image/gif' : 'image/png'}
                    onChange={(e) => onPickFile(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                  <div
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={onZoneDragOver}
                    onDragLeave={onZoneDragLeave}
                    onDrop={onZoneDrop}
                    className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${
                      isDragOver
                        ? 'border-white/60 bg-white/10'
                        : 'border-white/20 hover:border-white/40'
                    }`}
                  >
                    {uploadPreview ? (
                      uploadKind === 'animated' ? (
                        // El GIF fuente no tiene todavía el layout UV de una capa (eso lo
                        // arma el server al procesarlo) -- se previsualiza tal cual, el
                        // navegador ya lo anima nativamente.
                        <img src={uploadPreview} alt="preview" className="h-32 mx-auto object-contain rounded-lg" />
                      ) : (
                        <CapePreview url={uploadPreview} containerClassName="h-32" />
                      )
                    ) : (
                      <div className="text-white/40 text-sm">
                        <ImageIcon className="w-8 h-8 mx-auto mb-2 opacity-50" />
                        {isDragOver
                          ? `Suelta el ${uploadKind === 'animated' ? 'GIF' : 'PNG'} aquí`
                          : `Click o arrastra un ${uploadKind === 'animated' ? 'GIF' : 'PNG'} aquí`}
                      </div>
                    )}
                  </div>
                  {uploadFile && (
                    <div className="text-xs text-white/50 mt-1">
                      {uploadFile.name} · {(uploadFile.size / 1024).toFixed(1)} KB
                    </div>
                  )}
                </div>

                <div>
                  <label className="text-xs text-white/60 block mb-1">Nombre *</label>
                  <input
                    value={uploadName}
                    onChange={(e) => setUploadName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white"
                    maxLength={120}
                  />
                </div>

                <div>
                  <label className="text-xs text-white/60 block mb-1">Slug (auto si vacío)</label>
                  <input
                    value={uploadSlug}
                    onChange={(e) => setUploadSlug(e.target.value)}
                    placeholder="ej: mincon-2026, navidad-evento"
                    className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white font-mono text-sm"
                    maxLength={64}
                  />
                </div>

                <div>
                  <label className="text-xs text-white/60 block mb-1">Descripción (opcional)</label>
                  <textarea
                    value={uploadDesc}
                    onChange={(e) => setUploadDesc(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white text-sm"
                    rows={2}
                  />
                </div>

                <div className="flex gap-2 mt-2">
                  <button
                    onClick={submitUpload}
                    disabled={uploading || !uploadFile || !uploadName.trim()}
                    className="flex-1 px-4 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white font-medium disabled:opacity-50"
                  >
                    {uploading ? 'Subiendo…' : 'Crear cape'}
                  </button>
                  <button
                    onClick={() => setShowUpload(false)}
                    disabled={uploading}
                    className="px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white/70"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal: Confirm Delete */}
      <AnimatePresence>
        {confirmDelete && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setConfirmDelete(null)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="glass-panel rounded-2xl p-6 w-full max-w-md"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-3 mb-4">
                <AlertTriangle className="w-6 h-6 text-[#bd9165]" />
                <h2 className="text-xl font-bold text-white">
                  {confirmDelete.hard ? 'Eliminar cape (definitivo)' : 'Retirar cape'}
                </h2>
              </div>
              <p className="text-sm text-white/70 mb-4">
                {confirmDelete.hard ? (
                  <>
                    Vas a <strong>eliminar permanentemente</strong> la cape{' '}
                    <strong>{confirmDelete.cape.name}</strong>, todos sus assignments y códigos.
                    El PNG en R2 también se borrará. <span className="text-[#cf8f8f]">No se puede deshacer.</span>
                  </>
                ) : (
                  <>
                    Vas a retirar la cape <strong>{confirmDelete.cape.name}</strong>. Los assignments
                    existentes se mantienen pero la cape ya no aparecerá como activa para los usuarios y el mod.
                  </>
                )}
              </p>
              <div className="flex gap-2">
                <button
                  onClick={doDelete}
                  className={`flex-1 px-4 py-2 rounded-lg border font-medium ${
                    confirmDelete.hard
                      ? 'bg-red-500/30 hover:bg-red-500/50 border-red-500/40 text-white'
                      : 'bg-orange-500/30 hover:bg-orange-500/50 border-orange-500/40 text-white'
                  }`}
                >
                  {confirmDelete.hard ? 'Eliminar definitivamente' : 'Retirar'}
                </button>
                <button
                  onClick={() => setConfirmDelete(null)}
                  className="px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white/70"
                >
                  Cancelar
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
