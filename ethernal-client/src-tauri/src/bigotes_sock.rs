//! Dónde vive el socket Unix del Bigotes en Linux y macOS.
//!
//! En Windows el Bigotes habla con el Loader por un pipe nombrado con DACL «solo el dueño». En Linux y macOS es un
//! socket Unix, y su seguridad la da el SISTEMA DE FICHEROS: el socket va en un directorio privado (0700, nuestro, que
//! no es un symlink) con nombre aleatorio, de modo que otro usuario ni lo ve ni puede sustituirlo. Antes se pensaba en
//! `/tmp/<nombre>.sock`, un directorio compartido donde cualquiera puede crear ficheros.
//!
//! Este módulo solo depende de `std` y `rand`, sin nada de Tauri, para poder probarlo en Linux y macOS aparte.

use std::fs;
use std::io;
use std::os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, PermissionsExt};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};

// geteuid() sin añadir el crate libc: la libc ya está enlazada en cualquier binario de Rust en Unix.
extern "C" {
    fn geteuid() -> u32;
}

/// UID efectivo del proceso.
pub fn euid() -> u32 {
    // SAFETY: geteuid() no tiene precondiciones ni puede fallar.
    unsafe { geteuid() }
}

/// `sun_path` mide 104 bytes en macOS y 108 en Linux, contando el NUL. Dejamos margen.
pub const MAX_SOCKET_PATH: usize = 100;

/// ¿Cabe esta ruta en un `sockaddr_un`?
pub fn fits_sockaddr(p: &Path) -> bool {
    p.as_os_str().len() <= MAX_SOCKET_PATH
}

/// `eth_<32 hex>.sock`, con 128 bits del generador del sistema operativo (no predecible).
pub fn random_socket_name() -> String {
    let bytes: [u8; 16] = rand::random();
    let mut s = String::with_capacity(4 + 32 + 5);
    s.push_str("eth_");
    for b in bytes {
        s.push_str(&format!("{:02x}", b));
    }
    s.push_str(".sock");
    s
}

/// Comprueba que `dir` es privado de verdad: un directorio REAL (no un symlink, porque `symlink_metadata` no los sigue),
/// de nuestro usuario y sin ningún permiso para grupo ni otros. El Bigotes repite la misma comprobación al arrancar.
pub fn check_private_dir(dir: &Path) -> io::Result<()> {
    let md = fs::symlink_metadata(dir)?;
    if !md.is_dir() {
        return Err(io::Error::new(io::ErrorKind::PermissionDenied, format!("{} no es un directorio real (¿symlink?)", dir.display())));
    }
    if md.uid() != euid() {
        return Err(io::Error::new(io::ErrorKind::PermissionDenied, format!("{} no es de este usuario", dir.display())));
    }
    let mode = md.permissions().mode() & 0o777;
    if mode & 0o077 != 0 {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            format!("{} es accesible para otros (modo {:o})", dir.display(), mode),
        ));
    }
    Ok(())
}

/// Crea `dir` con modo 0700 si no existe (el directorio padre tiene que existir) y comprueba que es privado.
pub fn ensure_private_dir(dir: &Path) -> io::Result<()> {
    match fs::DirBuilder::new().mode(0o700).create(dir) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e),
    }
    check_private_dir(dir)
}

/// Directorios candidatos, por orden de preferencia: el de runtime del usuario (`$XDG_RUNTIME_DIR/ethernal`, que en
/// Linux ya es 0700 y se borra al cerrar sesión) y, si no hay, `/tmp/ethernal-<uid>` (macOS no define XDG).
fn candidate_dirs() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Some(x) = std::env::var_os("XDG_RUNTIME_DIR") {
        let p = PathBuf::from(x);
        if p.is_absolute() {
            v.push(p.join("ethernal"));
        }
    }
    v.push(PathBuf::from(format!("/tmp/ethernal-{}", euid())));
    v
}

/// Borra los sockets huérfanos de `dir`. Cuando el launcher mata al Bigotes este no puede limpiar su socket, y si el
/// propio launcher se cierra mal quedan restos. Un socket al que ya no escucha nadie rechaza la conexión.
pub fn sweep_stale(dir: &Path) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !(name.starts_with("eth_") && name.ends_with(".sock")) {
            continue;
        }
        let is_socket = entry.file_type().map(|t| t.is_socket()).unwrap_or(false);
        if !is_socket {
            continue;
        }
        if let Err(e) = UnixStream::connect(entry.path()) {
            if e.kind() == io::ErrorKind::ConnectionRefused {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

/// Elige el directorio privado y devuelve la ruta ABSOLUTA, nueva y aleatoria, del socket de esta sesión.
pub fn new_socket_path() -> io::Result<PathBuf> {
    let name = random_socket_name();
    let mut last = io::Error::new(io::ErrorKind::NotFound, "ningún directorio disponible para el socket");
    for dir in candidate_dirs() {
        if let Err(e) = ensure_private_dir(&dir) {
            last = e;
            continue;
        }
        let path = dir.join(&name);
        if !fits_sockaddr(&path) {
            last = io::Error::new(io::ErrorKind::InvalidInput, format!("la ruta {} no cabe en un socket Unix", path.display()));
            continue;
        }
        sweep_stale(&dir);
        return Ok(path);
    }
    Err(last)
}

/// Borra el fichero del socket (best-effort).
pub fn remove_socket(path: &Path) {
    let _ = fs::remove_file(path);
}

/// Borra el socket al soltarse, salvo que se `release()`. Cubre los `return None` de un arranque fallido sin tener que
/// repetir la limpieza en cada uno.
pub struct SockGuard {
    path: Option<PathBuf>,
}

impl SockGuard {
    pub fn new(path: PathBuf) -> Self {
        Self { path: Some(path) }
    }

    /// Entrega la ruta y desactiva la limpieza: a partir de aquí la responsabilidad es de quien la reciba.
    pub fn release(mut self) -> PathBuf {
        self.path.take().expect("SockGuard ya liberado")
    }
}

impl Drop for SockGuard {
    fn drop(&mut self) {
        if let Some(p) = self.path.take() {
            remove_socket(&p);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::net::UnixListener;

    /// Directorio de pruebas único bajo /tmp, modo 0700. Cuelga de /tmp y no de `temp_dir()` porque en macOS este último
    /// mide ~50 caracteres y un socket dentro ya no cabría en los 104 bytes de sun_path.
    fn scratch(tag: &str) -> PathBuf {
        let d = PathBuf::from("/tmp").join(format!("eth_t_{}_{}_{:08x}", tag, std::process::id(), rand::random::<u32>()));
        fs::DirBuilder::new().mode(0o700).create(&d).unwrap();
        d
    }

    #[test]
    fn el_nombre_es_aleatorio_y_tiene_forma_fija() {
        let a = random_socket_name();
        let b = random_socket_name();
        assert_ne!(a, b);
        assert!(a.starts_with("eth_") && a.ends_with(".sock"), "{a}");
        let hex = &a[4..a.len() - 5];
        assert_eq!(hex.len(), 32);
        assert!(hex.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()), "{a}");
    }

    #[test]
    fn crea_el_directorio_con_0700() {
        let base = scratch("crea");
        let d = base.join("nuevo");
        ensure_private_dir(&d).unwrap();
        let mode = fs::metadata(&d).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700);
        // idempotente
        ensure_private_dir(&d).unwrap();
        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn rechaza_un_directorio_abierto_a_otros() {
        let base = scratch("abierto");
        let d = base.join("abierto");
        fs::create_dir(&d).unwrap();
        fs::set_permissions(&d, fs::Permissions::from_mode(0o755)).unwrap();
        let e = ensure_private_dir(&d).unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::PermissionDenied, "{e}");
        fs::set_permissions(&d, fs::Permissions::from_mode(0o770)).unwrap();
        assert!(check_private_dir(&d).is_err(), "grupo con acceso tampoco vale");
        fs::set_permissions(&d, fs::Permissions::from_mode(0o701)).unwrap();
        assert!(check_private_dir(&d).is_err(), "otros con solo ejecución tampoco vale");
        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn rechaza_un_symlink_aunque_apunte_a_un_directorio_privado() {
        let base = scratch("symlink");
        let real = base.join("real");
        ensure_private_dir(&real).unwrap();
        let link = base.join("enlace");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        let e = check_private_dir(&link).unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::PermissionDenied, "{e}");
        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn rechaza_un_fichero_en_lugar_de_un_directorio() {
        let base = scratch("fichero");
        let f = base.join("soy_un_fichero");
        fs::write(&f, b"x").unwrap();
        assert!(check_private_dir(&f).is_err());
        assert!(ensure_private_dir(&f).is_err());
        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn el_directorio_de_otro_usuario_no_vale() {
        // /tmp es de root (o de otro) y tiene el bit pegajoso: ni es nuestro ni es privado.
        assert!(check_private_dir(Path::new("/tmp")).is_err());
        assert!(check_private_dir(Path::new("/")).is_err());
    }

    #[test]
    fn el_euid_coincide_con_el_dueno_de_lo_que_creamos() {
        let base = scratch("euid");
        let f = base.join("f");
        fs::write(&f, b"x").unwrap();
        assert_eq!(fs::metadata(&f).unwrap().uid(), euid());
        fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn la_ruta_larga_no_cabe() {
        assert!(fits_sockaddr(Path::new("/run/user/1000/ethernal/eth_0123456789abcdef0123456789abcdef.sock")));
        let larga = format!("/tmp/{}/eth_x.sock", "a".repeat(120));
        assert!(!fits_sockaddr(Path::new(&larga)));
    }

    #[test]
    fn limpia_los_sockets_huerfanos_y_respeta_los_vivos() {
        let d = scratch("sweep");
        let vivo_path = d.join("eth_vivo.sock");
        let _vivo = UnixListener::bind(&vivo_path).unwrap();

        let huerfano_path = d.join("eth_huerfano.sock");
        drop(UnixListener::bind(&huerfano_path).unwrap()); // el fichero queda, nadie escucha

        let ajeno = d.join("notas.txt");
        fs::write(&ajeno, b"no tocar").unwrap();
        let otro_sock = d.join("otro_nombre.sock");
        drop(UnixListener::bind(&otro_sock).unwrap()); // huérfano pero con otro nombre: no es nuestro

        assert!(huerfano_path.exists());
        sweep_stale(&d);
        assert!(!huerfano_path.exists(), "el huérfano debía borrarse");
        assert!(vivo_path.exists(), "el socket con alguien escuchando NO debe borrarse");
        assert!(ajeno.exists());
        assert!(otro_sock.exists(), "solo se borran los eth_*.sock");
        fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn el_guard_borra_el_socket_salvo_que_se_libere() {
        let d = scratch("guard");
        let a = d.join("eth_a.sock");
        let b = d.join("eth_b.sock");
        fs::write(&a, b"").unwrap();
        fs::write(&b, b"").unwrap();
        drop(SockGuard::new(a.clone()));
        assert!(!a.exists());
        let g = SockGuard::new(b.clone());
        let p = g.release();
        assert_eq!(p, b);
        assert!(b.exists(), "liberado: ya no se borra solo");
        fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn elige_xdg_runtime_dir_y_cae_a_tmp() {
        // Una sola prueba porque toca variables de entorno, que son globales al proceso.
        let xdg = scratch("xdg");
        let previo = std::env::var_os("XDG_RUNTIME_DIR");

        std::env::set_var("XDG_RUNTIME_DIR", &xdg);
        let p = new_socket_path().unwrap();
        assert_eq!(p.parent().unwrap(), xdg.join("ethernal"));
        assert!(p.is_absolute() && fits_sockaddr(&p));
        assert_eq!(fs::metadata(xdg.join("ethernal")).unwrap().permissions().mode() & 0o777, 0o700);

        // XDG abierto a otros: se descarta y se usa /tmp/ethernal-<uid>
        fs::set_permissions(&xdg, fs::Permissions::from_mode(0o700)).unwrap();
        let malo = xdg.join("ethernal");
        fs::set_permissions(&malo, fs::Permissions::from_mode(0o777)).unwrap();
        let p2 = new_socket_path().unwrap();
        assert_eq!(p2.parent().unwrap(), Path::new(&format!("/tmp/ethernal-{}", euid())));

        // XDG relativo o ausente: lo mismo
        std::env::set_var("XDG_RUNTIME_DIR", "relativo/no/vale");
        assert_eq!(new_socket_path().unwrap().parent().unwrap(), Path::new(&format!("/tmp/ethernal-{}", euid())));
        std::env::remove_var("XDG_RUNTIME_DIR");
        assert_eq!(new_socket_path().unwrap().parent().unwrap(), Path::new(&format!("/tmp/ethernal-{}", euid())));

        match previo {
            Some(v) => std::env::set_var("XDG_RUNTIME_DIR", v),
            None => std::env::remove_var("XDG_RUNTIME_DIR"),
        }
        fs::remove_dir_all(&xdg).ok();
    }
}
