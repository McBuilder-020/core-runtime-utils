// Subida de mods al API con soporte para archivos grandes.
//
// Cloudflare (proxy delante de api.ethernalstudios.com) rechaza cuerpos de
// petición >100MB en el edge con un 413 SIN cabeceras CORS, así que el WebView
// lo reporta como "blocked by CORS policy" / "Failed to fetch" aunque el
// servidor acepte hasta 500MB. Para archivos grandes troceamos la subida en
// chunks de 48MB (que sí pasan el edge) y el servidor los reensambla vía
// /files/mods/chunked/{init,:uploadId/:index,complete}.

export const CHUNKED_UPLOAD_THRESHOLD = 90 * 1024 * 1024; // >90MB → chunks
export const CHUNK_SIZE = 48 * 1024 * 1024;
export const MAX_MOD_SIZE = 500 * 1024 * 1024; // límite de multer en el servidor

export class UploadError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'UploadError';
    this.status = status;
  }
}

async function parseErrorMessage(response: Response): Promise<string> {
  let message = `Error ${response.status}: ${response.statusText}`;
  try {
    const data = await response.json();
    message = data.error || data.details || message;
  } catch {
    // cuerpo no-JSON (p. ej. la página HTML de error de Cloudflare)
  }
  return message;
}

async function postChunkWithRetry(
  url: string,
  headers: Record<string, string>,
  chunk: Blob,
  filename: string,
  retries = 3
): Promise<void> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const formData = new FormData();
      formData.append('chunk', chunk, filename);
      const response = await fetch(url, { method: 'POST', headers, body: formData });
      if (response.ok) return;
      const message = await parseErrorMessage(response);
      // 4xx = error definitivo (sesión expirada, permisos...); 507 = disco
      // lleno en el server (la sesión se destruye). En ambos casos no reintentar.
      if ((response.status >= 400 && response.status < 500) || response.status === 507) {
        throw new UploadError(message, response.status);
      }
      if (attempt === retries) throw new UploadError(message, response.status);
    } catch (error: any) {
      if (error instanceof UploadError && error.status && (error.status < 500 || error.status === 507)) throw error;
      if (attempt === retries) {
        throw error instanceof UploadError
          ? error
          : new UploadError(error?.message || 'Error de red subiendo chunk');
      }
    }
    await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
  }
}

/**
 * Sube un mod .jar a la instancia. Archivos >90MB van por la ruta de chunks
 * (Cloudflare corta cuerpos >100MB); el resto usa el POST directo de siempre.
 * Lanza UploadError (con .status si el servidor respondió) en caso de fallo.
 */
export async function uploadModFile(
  server: string,
  instanceId: string,
  file: File,
  headers: Record<string, string>,
  onProgress?: (fraction: number) => void
): Promise<{ count: number }> {
  if (file.size > MAX_MOD_SIZE) {
    throw new UploadError(
      `${file.name} pesa ${(file.size / 1024 / 1024).toFixed(1)}MB y supera el límite de 500MB del servidor`,
      413
    );
  }

  const base = `${server}/api/instances/${encodeURIComponent(instanceId)}/files/mods`;

  if (file.size <= CHUNKED_UPLOAD_THRESHOLD) {
    const formData = new FormData();
    formData.append('files', file);
    const response = await fetch(base, { method: 'POST', headers, body: formData });
    if (!response.ok) {
      throw new UploadError(await parseErrorMessage(response), response.status);
    }
    onProgress?.(1);
    const result = await response.json();
    return { count: result.count || 1 };
  }

  // --- Ruta por chunks ---
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

  const initResponse = await fetch(`${base}/chunked/init`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: file.name, size: file.size, totalChunks })
  });
  if (!initResponse.ok) {
    throw new UploadError(await parseErrorMessage(initResponse), initResponse.status);
  }
  const { uploadId } = await initResponse.json();
  if (!uploadId) throw new UploadError('El servidor no devolvió uploadId');

  try {
    for (let i = 0; i < totalChunks; i++) {
      const chunk = file.slice(i * CHUNK_SIZE, Math.min((i + 1) * CHUNK_SIZE, file.size));
      await postChunkWithRetry(
        `${base}/chunked/${encodeURIComponent(uploadId)}/${i}`,
        headers,
        chunk,
        file.name
      );
      onProgress?.((i + 1) / (totalChunks + 1)); // +1: el complete (reensamblado) también tarda
    }

    const completeResponse = await fetch(`${base}/chunked/${encodeURIComponent(uploadId)}/complete`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    if (!completeResponse.ok) {
      throw new UploadError(await parseErrorMessage(completeResponse), completeResponse.status);
    }
    onProgress?.(1);
    const result = await completeResponse.json();
    return { count: result.count || 1 };
  } catch (error) {
    // Liberar la sesión en el servidor; ignorar fallos del abort
    fetch(`${base}/chunked/${encodeURIComponent(uploadId)}/abort`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    }).catch(() => {});
    throw error;
  }
}
