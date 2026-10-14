import * as THREE from 'three'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

export interface SkinRendererConfig {
	textureColorSpace?: THREE.ColorSpace
	textureFlipY?: boolean
	textureMagFilter?: THREE.MagnificationTextureFilter
	textureMinFilter?: THREE.MinificationTextureFilter
}

const modelCache: Map<string, GLTF> = new Map()
const textureCache: Map<string, THREE.Texture> = new Map()
// baseUrl -> blob: objectURL. Evita re-descargar la misma skin.
const objectUrlCache: Map<string, string> = new Map()

/**
 * Carga la skin como ImageBitmap (mejor compat con WKWebView en macOS).
 *
 * Historial del bug: Three.TextureLoader usa internamente <img> con
 * `crossOrigin='anonymous'`. En macOS (WKWebView) con la página servida desde
 * el scheme custom `tauri://`, ese path acaba marcando el canvas como
 * "tainted" → la subida a WebGL falla en silencio → el modelo sale sin skin.
 *
 * Intento 1 (fix anterior): fetch → blob: URL → THREE.TextureLoader.
 *   El blob: es mismo-origen pero WKWebView SIGUE creando un <img> con
 *   crossOrigin y en algunos builds eso vuelve a tainear. Por eso el bug
 *   seguía vivo en Mac aunque el fetch CORS funcionara.
 *
 * Intento 2 (este): fetch → blob → createImageBitmap → THREE.Texture(bitmap).
 *   ImageBitmap NO pasa por el elemento <img>, NO tiene atributo crossOrigin
 *   y se sube a WebGL directamente. Es la ruta que el spec garantiza
 *   untainted para blobs mismo-origen.
 */
async function fetchAsImageBitmap(url: string): Promise<ImageBitmap | null> {
	if (url.startsWith('data:') || url.startsWith('blob:')) {
		// data:/blob: — descargar directo. fetch acepta ambos.
		try {
			const resp = await fetch(url)
			if (!resp.ok) return null
			const blob = await resp.blob()
			return await createImageBitmap(blob)
		} catch {
			return null
		}
	}
	try {
		const resp = await fetch(url, { mode: 'cors', cache: 'force-cache' })
		if (!resp.ok) return null
		const blob = await resp.blob()
		// imageOrientation: 'none' evita que WebKit aplique EXIF flips raros.
		return await createImageBitmap(blob, { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
	} catch {
		return null
	}
}

export async function loadModel(modelUrl: string): Promise<GLTF> {
	if (modelCache.has(modelUrl)) {
		return modelCache.get(modelUrl)!
	}

	// Use a custom LoadingManager that silently ignores texture load errors.
	// The GLTF files reference placeholder textures (steve.png, cape, etc.) that
	// don't exist — we replace all textures programmatically via applyTexture().
	const manager = new THREE.LoadingManager()
	manager.onError = () => {
		// Silently ignore — textures are applied programmatically
	}
	const loader = new GLTFLoader(manager)
	return new Promise<GLTF>((resolve, reject) => {
		loader.load(
			modelUrl,
			(gltf) => {
				modelCache.set(modelUrl, gltf)
				resolve(gltf)
			},
			undefined,
			reject,
		)
	})
}

export async function loadTexture(
	textureUrl: string,
	config: SkinRendererConfig = {},
): Promise<THREE.Texture> {
	const baseUrl = textureUrl.split('?')[0].split('#')[0];
	const cacheKey = `${baseUrl}_${JSON.stringify(config)}`
	const hasTimestamp = textureUrl.includes('?t=') || textureUrl.includes('&t=');

	if (textureCache.has(cacheKey) && !hasTimestamp) {
		return textureCache.get(cacheKey)!;
	}
	
	if (textureCache.has(cacheKey) && hasTimestamp) {
		const oldTexture = textureCache.get(cacheKey)!;
		oldTexture.dispose();
		textureCache.delete(cacheKey);
	}

	const attemptViaBitmap = async (url: string): Promise<THREE.Texture> => {
		const bitmap = await fetchAsImageBitmap(url)
		if (!bitmap) throw new Error(`fetchAsImageBitmap returned null for ${url.substring(0, 80)}`)
		// THREE.Texture acepta ImageBitmap como source. Esto sube a WebGL sin
		// pasar por <img crossOrigin> y por tanto sin taint en WKWebView.
		const texture = new THREE.Texture(bitmap)
		texture.colorSpace = config.textureColorSpace ?? THREE.SRGBColorSpace
		texture.flipY = config.textureFlipY ?? false
		texture.magFilter = config.textureMagFilter ?? THREE.NearestFilter
		texture.minFilter = config.textureMinFilter ?? THREE.NearestFilter
		texture.needsUpdate = true
		textureCache.set(cacheKey, texture)
		return texture
	}

	// Fallback (Windows OK, último recurso): cargar vía THREE.TextureLoader.
	// En macOS este path tinta el canvas; pero si ImageBitmap falla (p.ej. red
	// devuelve un blob que el decoder no soporta) al menos intentamos algo.
	const attemptViaTextureLoader = (url: string): Promise<THREE.Texture> => {
		return new Promise<THREE.Texture>((resolve, reject) => {
			const textureLoader = new THREE.TextureLoader()
			const timeoutId = setTimeout(() => {
				reject(new Error(`Texture load timeout after 15s: ${url.substring(0, 80)}`))
			}, 15000)
			textureLoader.load(
				url,
				(texture) => {
					clearTimeout(timeoutId)
					texture.colorSpace = config.textureColorSpace ?? THREE.SRGBColorSpace
					texture.flipY = config.textureFlipY ?? false
					texture.magFilter = config.textureMagFilter ?? THREE.NearestFilter
					texture.minFilter = config.textureMinFilter ?? THREE.NearestFilter
					textureCache.set(cacheKey, texture)
					resolve(texture)
				},
				undefined,
				(err) => {
					clearTimeout(timeoutId)
					reject(err)
				},
			)
		})
	}

	const baseUrlForLoad = textureUrl.split('?')[0].split('#')[0];
	const urlToLoad = textureUrl.includes('?t=') || textureUrl.includes('&t=')
		? `${baseUrlForLoad}?t=${Date.now()}`
		: textureUrl;

	try {
		// Ruta principal: ImageBitmap (compat macOS/WKWebView confirmada).
		return await attemptViaBitmap(urlToLoad)
	} catch (bitmapErr) {
		console.warn('ImageBitmap path failed, falling back to TextureLoader:', bitmapErr)
		try {
			// Fallback: TextureLoader directo (puede tainear en macOS, pero
			// es mejor que nada). Mantenemos la lógica del fix anterior:
			// fetch primero a un blob: mismo-origen para minimizar taint.
			const fallbackUrl = await (async () => {
				if (urlToLoad.startsWith('data:') || urlToLoad.startsWith('blob:')) return urlToLoad
				const baseUrl = urlToLoad.split('?')[0].split('#')[0]
				if (objectUrlCache.has(baseUrl)) return objectUrlCache.get(baseUrl)!
				try {
					const resp = await fetch(urlToLoad, { mode: 'cors', cache: 'force-cache' })
					if (!resp.ok) return urlToLoad
					const blob = await resp.blob()
					const objUrl = URL.createObjectURL(blob)
					objectUrlCache.set(baseUrl, objUrl)
					return objUrl
				} catch {
					return urlToLoad
				}
			})()
			return await attemptViaTextureLoader(fallbackUrl)
		} catch (secondErr) {
			console.warn('Texture load failed both paths, retrying once:', secondErr)
			const retryUrl = `${baseUrlForLoad}?t=${Date.now()}&retry=1`
			return await attemptViaBitmap(retryUrl)
		}
	}
}

export function applyTexture(model: THREE.Object3D, texture: THREE.Texture): void {
	model.traverse((child) => {
		if ((child as THREE.Mesh).isMesh) {
			const mesh = child as THREE.Mesh
			const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]

			materials.forEach((mat: THREE.Material) => {
				if (mat instanceof THREE.MeshStandardMaterial) {
					if (mat.name !== 'cape') {
						mat.map = texture
						mat.metalness = 0
						mat.color.set(0xffffff)
						mat.toneMapped = false
						mat.flatShading = true
						mat.roughness = 1
						mat.needsUpdate = true
						mat.depthTest = true
						mat.side = THREE.DoubleSide
						mat.alphaTest = 0.1
						mat.depthWrite = true
					}
				}
			})
		}
	})
}

export function applyCapeTexture(
	model: THREE.Object3D,
	texture: THREE.Texture | null,
	transparentTexture?: THREE.Texture,
): void {
	model.traverse((child) => {
		if ((child as THREE.Mesh).isMesh) {
			const mesh = child as THREE.Mesh
			const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]

			materials.forEach((mat: THREE.Material) => {
				if (mat instanceof THREE.MeshStandardMaterial) {
					if (mat.name === 'cape') {
						mat.map = texture || transparentTexture || null
						mat.transparent = !texture || transparentTexture ? true : false
						mat.metalness = 0
						mat.color.set(0xffffff)
						mat.toneMapped = false
						mat.flatShading = true
						mat.roughness = 1
						mat.needsUpdate = true
						mat.depthTest = true
						mat.depthWrite = true
						mat.side = THREE.DoubleSide
						mat.alphaTest = 0.1
						mat.visible = !!texture
					}
				}
			})
		}
	})
}

export function findBodyNode(model: THREE.Object3D): THREE.Object3D | null {
	let bodyNode: THREE.Object3D | null = null

	model.traverse((node) => {
		if (node.name === 'Body') {
			bodyNode = node
		}
	})

	return bodyNode
}

export function createTransparentTexture(): THREE.Texture {
	const canvas = document.createElement('canvas')
	canvas.width = canvas.height = 1
	const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
	ctx.clearRect(0, 0, 1, 1)

	const texture = new THREE.CanvasTexture(canvas)
	texture.needsUpdate = true
	texture.colorSpace = THREE.SRGBColorSpace
	texture.flipY = false
	texture.magFilter = THREE.NearestFilter
	texture.minFilter = THREE.NearestFilter

	return texture
}

/**
 * Cicla el material 'cape' del modelo entre varias texturas ya cargadas (una por
 * frame). setInterval, no atado al render loop de three.js: el render loop del
 * visor (en SkinsManager) dibuja a su propio ritmo y recoge el cambio de `map`
 * en el siguiente frame que dibuje, sin importar qué disparó needsUpdate.
 * Devuelve la función que hay que llamar para pararlo (al desmontar el visor o
 * al cambiar de capa) -- quien la llama es responsable de eso, igual que
 * cualquier otro cleanup de efecto en React.
 */
export function applyCapeTextureAnimated(
	model: THREE.Object3D,
	frameTextures: THREE.Texture[],
	frameDelayMs = 33,
): () => void {
	if (frameTextures.length === 0) {
		applyCapeTexture(model, null, createTransparentTexture())
		return () => {}
	}
	let i = 0
	applyCapeTexture(model, frameTextures[0])
	if (frameTextures.length === 1) return () => {}
	const interval = setInterval(() => {
		i = (i + 1) % frameTextures.length
		applyCapeTexture(model, frameTextures[i])
	}, frameDelayMs)
	return () => clearInterval(interval)
}

export async function setupSkinModel(
	modelUrl: string,
	textureUrl: string,
	capeTextureUrl?: string,
	config: SkinRendererConfig = {},
	capeFrameUrls?: string[],
): Promise<{
	model: THREE.Object3D
	bodyNode: THREE.Object3D | null
	/** Para una capa animada: para el ciclado de frames. Llamarlo en el cleanup del caller. */
	disposeCapeAnimation: () => void
}> {
	const [gltf, texture] = await Promise.all([loadModel(modelUrl), loadTexture(textureUrl, config)])

	const model = gltf.scene.clone()

	// THREE.Object3D.clone() copia la jerarquía pero COMPARTE los materiales por
	// referencia (con el gltf cacheado y con todos los demás clones). Sin clonar
	// los materiales, applyTexture/applyCapeTexture mutarían un material COMPARTIDO
	// → cambiar la skin o la cape de un modelo se filtra a TODOS los modelos en
	// pantalla (visor principal, thumbnails de skins guardadas, edit preview…).
	// Ese era el bug: editar la cape de una skin guardada cambiaba la cape del
	// visor grande sin aplicar. Clonamos los materiales para aislar cada modelo.
	model.traverse((child) => {
		const mesh = child as THREE.Mesh
		if (mesh.isMesh && mesh.material) {
			mesh.material = Array.isArray(mesh.material)
				? mesh.material.map((m) => m.clone())
				: mesh.material.clone()
		}
	})

	applyTexture(model, texture)

	let disposeCapeAnimation = () => {}
	if (capeFrameUrls && capeFrameUrls.length > 1) {
		const frameTextures = await Promise.all(capeFrameUrls.map((u) => loadTexture(u, config)))
		disposeCapeAnimation = applyCapeTextureAnimated(model, frameTextures)
	} else if (capeTextureUrl) {
		const capeTexture = await loadTexture(capeTextureUrl, config)
		applyCapeTexture(model, capeTexture)
	} else {
		const transparentTexture = createTransparentTexture()
		applyCapeTexture(model, null, transparentTexture)
	}

	const bodyNode = findBodyNode(model)

	return { model, bodyNode, disposeCapeAnimation }
}

export function disposeCaches(): void {
	Array.from(textureCache.values()).forEach((texture) => {
		texture.dispose()
	})

	textureCache.clear()
	modelCache.clear()
}

