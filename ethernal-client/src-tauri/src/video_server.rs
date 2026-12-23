//! Vídeo en Linux: de dónde lo saca el WebView y qué hacer si no puede.
//!
//! WebKitGTK reproduce con GStreamer, que solo entiende http, https y blob. Eso deja fuera los vídeos que van dentro del
//! launcher (`tauri://`), y con blob se corta el bucle en ficheros de más de 2 MB (bug 328164 de WebKit). Las portadas
//! sí van por https, pero en bucle WebKit las vuelve a descargar ENTERAS en cada vuelta (12 MB cada 8 s con las reales).
//!
//! Solución: un servidor HTTP mínimo dentro del launcher, solo en 127.0.0.1, con puerto al azar y una clave en la ruta.
//! Sirve únicamente los ficheros que el launcher ha registrado: los vídeos propios (de los recursos empaquetados) y las
//! portadas, que se bajan UNA vez a `image_cache/video`. Windows y macOS no lo usan: allí la interfaz pone la URL tal cual.
//!
//! También decide si se encienden los medios del WebView (`media_available`). El AppImage lleva sus propios plugins de
//! GStreamer; si faltara alguno, crear un `<video>` haría abortar al WebKitWebProcess (pasaba hasta la 0.10.21), así que
//! en ese caso se apagan y la interfaz enseña su imagen de reserva. Si aun así el proceso web se cae con un vídeo en
//! marcha, se recarga sin vídeos; a la segunda caída no se vuelve a intentar hasta la versión siguiente.
#![cfg_attr(not(target_os = "linux"), allow(dead_code))]

use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

/// Conexiones a la vez. WebKit abre una o dos por vídeo; más es que algo va mal.
const MAX_CONNECTIONS: usize = 32;
/// Igual que el tope del servidor para una portada en vídeo.
const MAX_COVER_BYTES: u64 = 300 * 1024 * 1024;
/// Las portadas que ya no usa nadie se borran del disco al cabo de este tiempo.
const COVER_MAX_AGE: Duration = Duration::from_secs(14 * 24 * 60 * 60);

#[derive(Clone)]
enum Source {
    File(PathBuf),
    Memory(Arc<Vec<u8>>),
}

struct Server {
    base: String,
    prefix: String,
    files: Mutex<HashMap<String, Source>>,
    connections: AtomicUsize,
}

static SERVER: OnceLock<Option<Arc<Server>>> = OnceLock::new();
/// ¿Hay medios encendidos y algún vídeo pedido desde la última carga de la página? Se apunta al pedir la URL y no al
/// servirla: la caída por falta de plugins ocurre al crear el reproductor, antes de la primera petición.
static SUSPECT: AtomicBool = AtomicBool::new(false);

/// Trozo pedido con `Range`. `None` = el fichero entero; `Err` = petición fuera del fichero (416).
fn parse_range(header: Option<&str>, len: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some(spec) = header.and_then(|h| h.trim().strip_prefix("bytes=")) else { return Ok(None) };
    // Varios trozos en una petición: no se usa en vídeo; se contesta el fichero entero, que es válido.
    if spec.contains(',') {
        return Ok(None);
    }
    let Some((from, to)) = spec.split_once('-') else { return Ok(None) };
    let (from, to) = (from.trim(), to.trim());
    if len == 0 {
        return Err(());
    }
    if from.is_empty() {
        let last: u64 = to.parse().map_err(|_| ())?;
        return if last == 0 { Err(()) } else { Ok(Some((len.saturating_sub(last), len - 1))) };
    }
    let start: u64 = from.parse().map_err(|_| ())?;
    let end: u64 = if to.is_empty() { len - 1 } else { to.parse::<u64>().map_err(|_| ())?.min(len - 1) };
    if start >= len || start > end {
        return Err(());
    }
    Ok(Some((start, end)))
}

/// Cajas de un mp4 entre `from` y `to`: tipo, inicio, inicio del contenido y final. `None` si no cuadran.
fn boxes(b: &[u8], from: usize, to: usize) -> Option<Vec<([u8; 4], usize, usize, usize)>> {
    let mut found = Vec::new();
    let mut at = from;
    while at < to {
        let kind: [u8; 4] = b.get(at + 4..at + 8)?.try_into().ok()?;
        let (header, size) = match u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?) {
            0 => (8, to - at),
            1 => (16, usize::try_from(u64::from_be_bytes(b.get(at + 8..at + 16)?.try_into().ok()?)).ok()?),
            n => (8, n as usize),
        };
        let end = at.checked_add(size)?;
        if size < header || end > to {
            return None;
        }
        found.push((kind, at, at + header, end));
        at = end;
    }
    Some(found)
}

/// Suma `shift` a las posiciones de los trozos de vídeo que caen en `moved`. `depth`: niveles que aún se bajan (de moov a
/// stco hay cinco); sin tope, un fichero manipulado con miles de cajas anidadas agotaría la pila y cerraría el launcher.
fn shift_offsets(b: &mut [u8], from: usize, to: usize, moved: &std::ops::Range<u64>, shift: u64, depth: u8) -> Option<()> {
    for (kind, _, body, end) in boxes(b, from, to)? {
        let width = match &kind {
            b"trak" | b"mdia" | b"minf" | b"stbl" => {
                shift_offsets(b, body, end, moved, shift, depth.checked_sub(1)?)?;
                continue;
            }
            b"stco" => 4,
            b"co64" => 8,
            _ => continue,
        };
        let count = u32::from_be_bytes(b.get(body + 4..body + 8)?.try_into().ok()?) as usize;
        let table = b.get_mut(body + 8..end)?;
        if table.len() / width < count {
            return None;
        }
        for entry in table.chunks_exact_mut(width).take(count) {
            let value = entry.iter().fold(0u64, |v, byte| v << 8 | u64::from(*byte));
            if !moved.contains(&value) {
                continue;
            }
            let value = value + shift;
            if width == 4 {
                entry.copy_from_slice(&u32::try_from(value).ok()?.to_be_bytes());
            } else {
                entry.copy_from_slice(&value.to_be_bytes());
            }
        }
    }
    Some(())
}

/// El mismo mp4 con el índice (`moov`) delante de los datos, o `None` si ya lo está o no se entiende.
///
/// Muchos programas lo dejan al final (los vídeos de la pantalla de entrada, por ejemplo), y entonces WebKit tiene que
/// saltar por la conexión y pedir el fichero a trozos antes de empezar. La imagen no se toca: solo cambia el orden de
/// las cajas.
fn index_first(b: &[u8]) -> Option<Vec<u8>> {
    let top = boxes(b, 0, b.len())?;
    let data = top.iter().find(|(kind, ..)| kind == b"mdat")?.1;
    let &(_, start, body, end) = top.iter().find(|(kind, ..)| kind == b"moov")?;
    if start < data {
        return None;
    }
    let mut index = b[start..end].to_vec();
    let size = index.len();
    shift_offsets(&mut index, body - start, size, &(data as u64..start as u64), size as u64, 6)?;
    Some([&b[..data], &index, &b[data..start], &b[end..]].concat())
}

fn read_head(stream: &mut TcpStream) -> Option<String> {
    let mut head = Vec::with_capacity(1024);
    let mut buf = [0u8; 1024];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        let n = stream.read(&mut buf).ok()?;
        if n == 0 || head.len() > 16 * 1024 {
            return None;
        }
        head.extend_from_slice(&buf[..n]);
    }
    String::from_utf8(head).ok()
}

fn simple(stream: &mut TcpStream, status: &str) {
    let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
}

impl Server {
    fn start() -> std::io::Result<Arc<Server>> {
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        let token: String = (0..32).map(|_| format!("{:x}", rand::random::<u8>() & 15)).collect();
        let server = Arc::new(Server {
            base: format!("http://127.0.0.1:{}/{token}/", listener.local_addr()?.port()),
            prefix: format!("/{token}/"),
            files: Mutex::new(HashMap::new()),
            connections: AtomicUsize::new(0),
        });
        let shared = server.clone();
        std::thread::Builder::new().name("video-server".into()).spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else {
                    std::thread::sleep(Duration::from_millis(100));
                    continue;
                };
                let server = shared.clone();
                if server.connections.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
                    server.connections.fetch_sub(1, Ordering::SeqCst);
                    continue;
                }
                let spawned = std::thread::Builder::new().name("video-conn".into()).spawn({
                    let server = server.clone();
                    move || {
                        server.answer(stream);
                        server.connections.fetch_sub(1, Ordering::SeqCst);
                    }
                });
                if spawned.is_err() {
                    server.connections.fetch_sub(1, Ordering::SeqCst);
                }
            }
        })?;
        Ok(server)
    }

    fn register(&self, key: &str, source: Source) -> String {
        self.files.lock().unwrap_or_else(|e| e.into_inner()).insert(key.to_string(), source);
        format!("{}{key}", self.base)
    }

    fn url_of(&self, key: &str) -> Option<String> {
        let files = self.files.lock().unwrap_or_else(|e| e.into_inner());
        match files.get(key)? {
            Source::File(path) if !path.exists() => None,
            _ => Some(format!("{}{key}", self.base)),
        }
    }

    fn answer(&self, mut stream: TcpStream) {
        let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
        // WebKit deja de leer mientras el vídeo está en pausa: margen amplio antes de soltar la conexión.
        let _ = stream.set_write_timeout(Some(Duration::from_secs(120)));
        let Some(head) = read_head(&mut stream) else { return };
        let mut lines = head.split("\r\n");
        let mut request = lines.next().unwrap_or_default().split(' ');
        let (method, target) = (request.next().unwrap_or_default(), request.next().unwrap_or_default());
        if method != "GET" && method != "HEAD" {
            return simple(&mut stream, "405 Method Not Allowed");
        }
        let path = target.split(['?', '#']).next().unwrap_or_default();
        let source = path
            .strip_prefix(&self.prefix)
            .and_then(|key| self.files.lock().unwrap_or_else(|e| e.into_inner()).get(key).cloned());
        let Some(source) = source else { return simple(&mut stream, "404 Not Found") };
        let range = lines
            .filter_map(|l| l.split_once(':'))
            .find(|(name, _)| name.eq_ignore_ascii_case("range"))
            .map(|(_, value)| value.trim().to_string());

        let mut file = None;
        let len = match &source {
            Source::Memory(bytes) => bytes.len() as u64,
            Source::File(path) => match std::fs::File::open(path).and_then(|f| Ok((f.metadata()?.len(), f))) {
                Ok((len, f)) => {
                    file = Some(f);
                    len
                }
                Err(_) => return simple(&mut stream, "404 Not Found"),
            },
        };
        let (status, start, end, content_range) = match parse_range(range.as_deref(), len) {
            Err(()) => {
                let _ = write!(
                    stream,
                    "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
                return;
            }
            Ok(Some((a, b))) => ("206 Partial Content", a, b, format!("Content-Range: bytes {a}-{b}/{len}\r\n")),
            Ok(None) => ("200 OK", 0, len.saturating_sub(1), String::new()),
        };
        let body = if len == 0 { 0 } else { end - start + 1 };
        let sent = write!(
            stream,
            "HTTP/1.1 {status}\r\nContent-Type: video/mp4\r\nAccept-Ranges: bytes\r\nContent-Length: {body}\r\n{content_range}Cache-Control: no-store\r\nConnection: close\r\n\r\n"
        );
        if sent.is_err() || method == "HEAD" || body == 0 {
            return;
        }
        // Un corte aquí es normal: WebKit cierra la conexión cada vez que salta o repite el vídeo.
        let _ = match (source, file) {
            (Source::Memory(bytes), _) => stream.write_all(&bytes[start as usize..=end as usize]),
            (_, Some(mut f)) => f
                .seek(SeekFrom::Start(start))
                .and_then(|_| std::io::copy(&mut f.take(body), &mut stream).map(|_| ())),
            _ => Ok(()),
        };
    }
}

fn server() -> Result<Arc<Server>, String> {
    SERVER
        .get_or_init(|| match Server::start() {
            Ok(s) => Some(s),
            Err(e) => {
                crate::linux_debug::log(&format!("[video] no se pudo abrir el servidor local: {e}"));
                None
            }
        })
        .clone()
        .ok_or_else(|| "servidor de vídeo no disponible".to_string())
}

pub fn is_mp4(path: &str) -> bool {
    path.split(['?', '#']).next().unwrap_or_default().to_ascii_lowercase().ends_with(".mp4")
}

/// Ruta del recurso empaquetado, si la URL apunta a uno (`/assets/x.mp4` o `tauri://localhost/assets/x.mp4`).
fn bundled_path(url: &str) -> Option<&str> {
    let path = url.strip_prefix("tauri://localhost").unwrap_or(url);
    (path.starts_with("/assets/") && !path.contains("..") && is_mp4(path)).then_some(path)
}

fn key_for(url: &str) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}.mp4", Sha256::digest(url.as_bytes()))
}

/// Borra las portadas que no se usan desde hace tiempo (`playable_video_url` les renueva la fecha) y descargas a medias.
/// Las registradas en esta ejecución no: puede haber un vídeo leyéndolas.
fn prune_covers(dir: &Path, in_use: &dyn Fn(&str) -> bool) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if in_use(&entry.file_name().to_string_lossy()) {
            continue;
        }
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age > COVER_MAX_AGE);
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

async fn download_cover(url: &str, dest: &Path) -> Result<(), String> {
    use futures_util::StreamExt;
    let dir = dest.parent().ok_or("ruta de caché inválida")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("no se pudo crear la caché de vídeo: {e}"))?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let response = client.get(url).send().await.map_err(|e| format!("descarga de la portada: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("descarga de la portada: HTTP {}", response.status()));
    }
    let partial = dest.with_extension(format!("{:x}.part", rand::random::<u32>()));
    let result = async {
        let mut file = std::fs::File::create(&partial).map_err(|e| e.to_string())?;
        let (mut total, mut stream) = (0u64, response.bytes_stream());
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| format!("descarga de la portada: {e}"))?;
            total += chunk.len() as u64;
            if total > MAX_COVER_BYTES {
                return Err("la portada en vídeo es demasiado grande".to_string());
            }
            file.write_all(&chunk).map_err(|e| e.to_string())?;
        }
        drop(file);
        let bytes = std::fs::read(&partial).map_err(|e| e.to_string())?;
        // Una página de mantenimiento con código 200 no puede quedarse en la caché como si fuera la portada.
        if bytes.get(4..8) != Some(b"ftyp") {
            return Err("la portada no es un mp4".to_string());
        }
        if let Some(fixed) = index_first(&bytes) {
            std::fs::write(&partial, fixed).map_err(|e| e.to_string())?;
        }
        std::fs::rename(&partial, dest).map_err(|e| e.to_string())
    }
    .await;
    if result.is_err() {
        let _ = std::fs::remove_file(&partial);
    }
    result
}

/// URL que el WebView de Linux sí puede reproducir para `url` (un vídeo empaquetado o una portada https).
#[tauri::command]
pub async fn playable_video_url(app: tauri::AppHandle, url: String) -> Result<String, String> {
    let url = url.trim().to_string();
    if !cfg!(target_os = "linux") {
        return Ok(url);
    }
    if !is_mp4(&url) {
        return Err("solo mp4".into());
    }
    let server = server()?;
    SUSPECT.store(true, Ordering::Relaxed);
    let key = key_for(&url);
    if let Some(ready) = server.url_of(&key) {
        return Ok(ready);
    }
    if let Some(path) = bundled_path(&url) {
        // El nombre puede llegar codificado (MontañaSniper… → Monta%C3%B1aSniper…).
        let resolver = app.asset_resolver();
        let asset = resolver
            .get(path.to_string())
            .or_else(|| urlencoding::decode(path).ok().and_then(|plain| resolver.get(plain.into_owned())))
            .ok_or("vídeo empaquetado no encontrado")?;
        let bytes = index_first(&asset.bytes).unwrap_or(asset.bytes);
        return Ok(server.register(&key, Source::Memory(Arc::new(bytes))));
    }
    if !url.to_ascii_lowercase().starts_with("https://") {
        return Err("origen de vídeo no permitido".into());
    }
    let dest = crate::get_image_cache_dir().join("video").join(&key);
    if !dest.exists() {
        // De una en una: la lista y la vista de instancia piden la misma portada casi a la vez.
        static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
        let _guard = ONE.lock().await;
        if !dest.exists() {
            if let Some(dir) = dest.parent() {
                prune_covers(dir, &|name| server.url_of(name).is_some());
            }
            download_cover(&url, &dest).await?;
        }
    }
    if let Ok(file) = std::fs::File::options().write(true).open(&dest) {
        let _ = file.set_modified(std::time::SystemTime::now());
    }
    Ok(server.register(&key, Source::File(dest)))
}

/// Plugins sin los que WebKit aborta o no reproduce. Los mete `scripts/bundle-gstreamer.sh`.
const REQUIRED_PLUGINS: &[&str] = &[
    "libgstcoreelements.so",
    "libgstautodetect.so",
    "libgstplayback.so",
    "libgsttypefindfunctions.so",
    "libgstapp.so",
    "libgstvideoconvert.so",
    "libgstisomp4.so",
    "libgstlibav.so",
];

fn plugins_dir(appdir: &Path) -> PathBuf {
    appdir.join("usr/lib/gstreamer-1.0")
}

fn plugins_present(appdir: &Path) -> bool {
    let dir = plugins_dir(appdir);
    REQUIRED_PLUGINS.iter().all(|p| dir.join(p).is_file())
}

fn appdir() -> Option<PathBuf> {
    std::env::var_os("APPDIR").filter(|v| !v.is_empty()).map(PathBuf::from)
}

fn off_marker() -> Option<PathBuf> {
    dirs::data_local_dir().map(|d| d.join("ethernalclient").join("video-off"))
}

/// Caídas con vídeo en marcha antes de dejar de intentarlo en esta versión. Una sola puede ser casualidad.
const CRASHES_BEFORE_OFF: u32 = 2;

/// El fichero guarda «versión caídas»: con una versión nueva se empieza de cero.
fn crashes_in(marker: &str, version: &str) -> u32 {
    let mut parts = marker.split_whitespace();
    if parts.next() == Some(version) { parts.next().and_then(|n| n.parse().ok()).unwrap_or(0) } else { 0 }
}

fn crashes() -> u32 {
    off_marker()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .map_or(0, |v| crashes_in(&v, env!("CARGO_PKG_VERSION")))
}

/// ¿Se puede reproducir vídeo en este equipo? Fuera del AppImage (.deb) manda el GStreamer del sistema, del que depende
/// el propio paquete de WebKit.
pub fn media_available() -> bool {
    crashes() < CRASHES_BEFORE_OFF && appdir().map_or(true, |dir| plugins_present(&dir))
}

/// El proceso web se ha caído. Devuelve si hay que apagar los medios antes de recargar: siempre que hubiera vídeo de por
/// medio, para que la recarga no repita la caída. En el siguiente arranque se vuelve a probar, hasta el tope. Una segunda
/// caída con los medios ya apagados no cuenta: demuestra que la causa es otra.
pub fn on_web_process_crash() -> bool {
    if !SUSPECT.swap(false, Ordering::Relaxed) {
        return false;
    }
    let total = crashes() + 1;
    if let Some(path) = off_marker() {
        let _ = std::fs::write(path, format!("{} {total}", env!("CARGO_PKG_VERSION")));
    }
    crate::linux_debug::log(&format!("[video] el proceso web se cayó con vídeo en marcha ({total} en esta versión)"));
    true
}

/// WebKit abre `libGLESv2.so.2` para pintar vídeo y para componer con la GPU, y aborta si el sistema no la trae. En ese
/// caso, y solo en ese, se le da el puente del AppImage (scripts/bundle-gstreamer.sh), que lleva a la libGL del sistema.
#[cfg(target_os = "linux")]
fn bridge_gles(dir: &Path) {
    use std::os::unix::ffi::OsStrExt;
    let open = |path: &std::ffi::OsStr| {
        std::ffi::CString::new(path.as_bytes()).is_ok_and(|p| !unsafe { libc::dlopen(p.as_ptr(), libc::RTLD_LAZY) }.is_null())
    };
    if open("libGLESv2.so.2".as_ref()) {
        return;
    }
    // Abierta aquí ya cuenta como cargada para este proceso; el proceso web, que es otro, la busca por la variable.
    let ok = open(dir.join("libGLESv2.so.2").as_os_str());
    crate::linux_debug::log(&format!("[video] el sistema no trae libGLESv2; puente a libGL: {}", if ok { "sí" } else { "no" }));
    if ok {
        let mut path = std::env::var_os("LD_LIBRARY_PATH").unwrap_or_default();
        if !path.is_empty() {
            path.push(":");
        }
        path.push(dir);
        std::env::set_var("LD_LIBRARY_PATH", path);
    }
}

/// Variables de WebKit y GStreamer. Antes de crear el WebView, que las hereda.
///
/// Las del AppImage se ponen SIEMPRE, aunque ya vengan puestas: el AppRun de Tauri exporta las suyas (y es lo que dejaba
/// a WebKit sin plugins), y tras una actualización se heredan las del montaje anterior.
pub fn prepare_environment() {
    // Cuánto quiere tener WebKit por delante antes de reproducir: 100 KB o 5 s. Con el fichero ya bajado entero (aquí
    // llega al instante) calcula mal lo que le queda, cree que tiene un 2 %, pausa «para cargar» y no reanuda nunca: el
    // vídeo se clava en el primer fotograma. Con el mínimo no pausa. El nombre es de WPE, pero WebKitGTK las lee igual
    // (MediaPlayerPrivateGStreamer.cpp, configureDownloadBuffer). Nunca 0 bytes: daría siempre 0 %.
    std::env::set_var("WPE_SHELL_MEDIA_DISK_CACHE_SIZE_BYTES", "1");
    std::env::set_var("WPE_SHELL_MEDIA_DISK_CACHE_SIZE_NSEC", "0");
    #[cfg(target_os = "linux")]
    if let Some(dir) = appdir() {
        bridge_gles(&dir.join("usr/lib/gles-bridge"));
    }
    let Some(appdir) = appdir().filter(|dir| plugins_present(dir)) else { return };
    let dir = plugins_dir(&appdir);
    for var in ["GST_PLUGIN_PATH", "GST_PLUGIN_PATH_1_0", "GST_PLUGIN_SYSTEM_PATH", "GST_REGISTRY", "GST_PLUGIN_SCANNER"] {
        std::env::remove_var(var);
    }
    std::env::set_var("GST_PLUGIN_SYSTEM_PATH_1_0", &dir);
    std::env::set_var("GST_PLUGIN_SCANNER_1_0", dir.join("gst-plugin-scanner"));
    // Registro propio: compartirlo con el del sistema (otra versión) obligaba a los dos a reescanear cada vez.
    if let Some(cache) = dirs::cache_dir() {
        let cache = cache.join("ethernalclient");
        let _ = std::fs::create_dir_all(&cache);
        std::env::set_var("GST_REGISTRY_1_0", cache.join("gstreamer.bin"));
    }
    // El WebView compone sin DMABUF; que el vídeo tampoco intente ir por OpenGL.
    std::env::set_var("WEBKIT_GST_DISABLE_GL_SINK", "1");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(url: &str, extra: &str) -> (String, Vec<u8>) {
        let rest = url.strip_prefix("http://").unwrap();
        let (host, path) = rest.split_once('/').unwrap();
        let mut s = TcpStream::connect(host).unwrap();
        write!(s, "GET /{path} HTTP/1.1\r\nHost: {host}\r\n{extra}\r\n").unwrap();
        let mut all = Vec::new();
        s.read_to_end(&mut all).unwrap();
        let cut = all.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        (String::from_utf8(all[..cut].to_vec()).unwrap(), all[cut + 4..].to_vec())
    }

    #[test]
    fn rangos() {
        assert_eq!(parse_range(None, 100), Ok(None));
        assert_eq!(parse_range(Some("bytes=0-"), 100), Ok(Some((0, 99))));
        assert_eq!(parse_range(Some("bytes=10-19"), 100), Ok(Some((10, 19))));
        assert_eq!(parse_range(Some("bytes=90-500"), 100), Ok(Some((90, 99))));
        assert_eq!(parse_range(Some("bytes=-10"), 100), Ok(Some((90, 99))));
        assert_eq!(parse_range(Some("bytes=-500"), 100), Ok(Some((0, 99))));
        assert_eq!(parse_range(Some("bytes=100-"), 100), Err(()));
        assert_eq!(parse_range(Some("bytes=20-10"), 100), Err(()));
        assert_eq!(parse_range(Some("bytes=0-"), 0), Err(()));
        assert_eq!(parse_range(Some("bytes=0-1,5-6"), 100), Ok(None));
    }

    #[test]
    fn sirve_entero_y_por_trozos_y_solo_lo_registrado() {
        let server = Server::start().unwrap();
        let data: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        let memory = server.register("a.mp4", Source::Memory(Arc::new(data.clone())));
        let file = std::env::temp_dir().join(format!("ethernal-video-{:x}.mp4", rand::random::<u64>()));
        std::fs::write(&file, &data).unwrap();
        let disk = server.register("b.mp4", Source::File(file.clone()));

        for url in [&memory, &disk] {
            let (head, body) = ask(url, "");
            assert!(head.starts_with("HTTP/1.1 200"), "{head}");
            assert_eq!(body, data);
            let (head, body) = ask(url, "Range: bytes=1000-1999\r\n");
            assert!(head.starts_with("HTTP/1.1 206"), "{head}");
            assert!(head.contains("Content-Range: bytes 1000-1999/200000"), "{head}");
            assert_eq!(body, &data[1000..2000]);
            assert!(ask(url, "Range: bytes=200000-\r\n").0.starts_with("HTTP/1.1 416"));
        }

        let origin = server.base.trim_end_matches('/').rsplit_once('/').unwrap().0.to_string();
        assert!(ask(&format!("{origin}/a.mp4"), "").0.starts_with("HTTP/1.1 404"), "sin la clave no se sirve nada");
        assert!(ask(&format!("{}../secreto", server.base), "").0.starts_with("HTTP/1.1 404"));

        std::fs::remove_file(&file).unwrap();
        assert!(server.url_of("a.mp4").is_some());
        assert!(server.url_of("b.mp4").is_none(), "si se borró de la caché hay que volver a bajarla");
        assert!(ask(&disk, "").0.starts_with("HTTP/1.1 404"));
    }

    /// Posiciones de los trozos de vídeo, tal como las lee un reproductor.
    fn chunk_offsets(b: &[u8], from: usize, to: usize) -> Vec<usize> {
        let mut found = Vec::new();
        for (kind, _, body, end) in boxes(b, from, to).unwrap() {
            match &kind {
                b"moov" | b"trak" | b"mdia" | b"minf" | b"stbl" => found.extend(chunk_offsets(b, body, end)),
                b"stco" => found.extend(b[body + 8..end].chunks_exact(4).map(|c| u32::from_be_bytes(c.try_into().unwrap()) as usize)),
                _ => {}
            }
        }
        found
    }

    #[test]
    fn el_indice_pasa_delante_sin_tocar_el_video() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/assets/login-slideshow");
        let mut seen = 0;
        for entry in std::fs::read_dir(dir).unwrap().flatten().filter(|e| is_mp4(&e.file_name().to_string_lossy())) {
            let old = std::fs::read(entry.path()).unwrap();
            let Some(new) = index_first(&old) else { continue };
            seen += 1;
            assert_eq!(new.len(), old.len());
            let order: Vec<_> = boxes(&new, 0, new.len()).unwrap().iter().map(|(kind, ..)| *kind).collect();
            assert!(order.iter().position(|k| k == b"moov") < order.iter().position(|k| k == b"mdat"));
            let (before, after) = (chunk_offsets(&old, 0, old.len()), chunk_offsets(&new, 0, new.len()));
            assert!(!before.is_empty() && before.len() == after.len());
            for (a, b) in before.iter().zip(&after) {
                assert_eq!(old[*a..a + 64], new[*b..b + 64], "cada trozo sigue apuntando a los mismos datos");
            }
            assert!(index_first(&new).is_none(), "ya delante, no se vuelve a tocar");
        }
        assert_eq!(seen, 2, "los dos vídeos de la entrada llevan el índice al final");
        assert!(index_first(b"esto no es un mp4, ni de lejos").is_none());
        assert!(index_first(&[]).is_none());

        // Miles de cajas anidadas: se rechaza sin agotar la pila.
        let mut nested = Vec::new();
        for _ in 0..20_000u32 {
            nested = [&(nested.len() as u32 + 8).to_be_bytes()[..], b"trak", &nested].concat();
        }
        let moov = [&(nested.len() as u32 + 8).to_be_bytes()[..], b"moov", &nested].concat();
        assert!(index_first(&[&[0, 0, 0, 8][..], b"mdat", &moov].concat()).is_none());
    }

    #[test]
    fn la_poda_respeta_lo_que_se_usa() {
        let dir = std::env::temp_dir().join(format!("ethernal-prune-{:x}", rand::random::<u64>()));
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["vieja.mp4", "en-uso.mp4", "nueva.mp4"] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        let old = std::time::SystemTime::now() - COVER_MAX_AGE - Duration::from_secs(60);
        for name in ["vieja.mp4", "en-uso.mp4"] {
            std::fs::File::options().write(true).open(dir.join(name)).unwrap().set_modified(old).unwrap();
        }
        prune_covers(&dir, &|name| name == "en-uso.mp4");
        assert!(!dir.join("vieja.mp4").exists() && dir.join("en-uso.mp4").exists() && dir.join("nueva.mp4").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Con una portada de verdad: PORTADA=https://… cargo test --release --lib portada_real -- --ignored
    #[tokio::test]
    #[ignore]
    async fn portada_real() {
        let dir = std::env::temp_dir().join(format!("ethernal-cover-{:x}", rand::random::<u64>()));
        let dest = dir.join("a.mp4");
        download_cover(&std::env::var("PORTADA").unwrap(), &dest).await.unwrap();
        let bytes = std::fs::read(&dest).unwrap();
        assert_eq!(&bytes[4..8], b"ftyp");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "sin restos de la descarga");
        assert!(download_cover("https://api.ethernalstudios.com/images/no-existe.mp4", &dir.join("b.mp4")).await.is_err());
        assert!(!dir.join("b.mp4").exists());
        println!("{} bytes", bytes.len());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn solo_mp4_empaquetados() {
        assert_eq!(bundled_path("/assets/menu-1a.mp4"), Some("/assets/menu-1a.mp4"));
        assert_eq!(bundled_path("tauri://localhost/assets/menu-1a.mp4"), Some("/assets/menu-1a.mp4"));
        assert_eq!(bundled_path("/assets/../secreto.mp4"), None);
        assert_eq!(bundled_path("/assets/index.js"), None);
        assert_eq!(bundled_path("https://api.example.com/assets/x.mp4"), None);
        assert!(is_mp4("https://x/y.MP4?v=2") && !is_mp4("https://x/y.png?z=.mp4"));
    }

    #[test]
    fn las_caidas_caducan_con_la_version() {
        assert_eq!(crashes_in("0.10.22 2", "0.10.22"), 2);
        assert_eq!(crashes_in("0.10.22 2", "0.10.23"), 0);
        assert_eq!(crashes_in("", "0.10.22"), 0);
        assert_eq!(crashes_in("0.10.22 basura", "0.10.22"), 0);
    }

    #[test]
    fn faltan_plugins_faltan_medios() {
        let dir = std::env::temp_dir().join(format!("ethernal-gst-{:x}", rand::random::<u64>()));
        std::fs::create_dir_all(plugins_dir(&dir)).unwrap();
        assert!(!plugins_present(&dir));
        for p in REQUIRED_PLUGINS {
            std::fs::write(plugins_dir(&dir).join(p), b"x").unwrap();
        }
        assert!(plugins_present(&dir));
        std::fs::remove_file(plugins_dir(&dir).join("libgstautodetect.so")).unwrap();
        assert!(!plugins_present(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
