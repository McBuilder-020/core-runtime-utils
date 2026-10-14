use std::path::{Path, PathBuf};
use std::fs;
use std::io::Cursor;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{Emitter, Manager};
use serde::Serialize;
use crate::assets::get_base_dir;
use futures_util::StreamExt;

#[derive(Clone, Serialize)]
pub struct JavaProgress {
    pub status: String,
    pub progress: f64,
}

// ---------------------------------------------------------------------------
// Qué Java necesita cada versión de Minecraft
// ---------------------------------------------------------------------------

/// Java que usan todas las versiones "clásicas" (1.x) del launcher.
pub const JAVA_MAJOR_LEGACY: u32 = 21;
/// Java que exige Minecraft 26.x en adelante (class file 69).
pub const JAVA_MAJOR_MODERN: u32 = 25;
/// Primer "major" de Minecraft que ya no corre en Java 21 (26.1 = año 26).
const MC_FIRST_MAJOR_NEEDING_MODERN_JAVA: u32 = 26;

/// Java mayor que necesita una versión de Minecraft.
///
/// Se mira el primer componente numérico de la versión: 26 o más (26.1, 26.1.2,
/// 27.0, "26.1-snapshot-1", "26w14a") => 25. Cualquier otra cosa (1.20.1,
/// 1.21.11, "25w14craftmine", vacío, basura) => 21, que es lo que el launcher
/// ha usado siempre. Función pura.
pub fn required_java_major(mc_version: &str) -> u32 {
    let first = mc_version.trim().split('.').next().unwrap_or("");
    let digits: String = first.chars().take_while(|c| c.is_ascii_digit()).collect();
    match digits.parse::<u32>() {
        Ok(n) if n >= MC_FIRST_MAJOR_NEEDING_MODERN_JAVA => JAVA_MAJOR_MODERN,
        _ => JAVA_MAJOR_LEGACY,
    }
}

/// Convierte un token de versión de Java ("25.0.3", "1.8.0_391", "21.0.9+10",
/// "17-ea", "25") en su número mayor. "1.x" cuenta como x (Java 8 = "1.8").
fn parse_version_token(token: &str) -> Option<u32> {
    let token = token.trim();
    if !token.chars().next()?.is_ascii_digit() {
        return None;
    }
    let mut parts = token.split(|c: char| !c.is_ascii_digit());
    let first: u32 = parts.next()?.parse().ok()?;
    if first == 1 {
        // Esquema antiguo: 1.8.0_391 => 8. "1" a secas no es un Java válido.
        return parts.next()?.parse().ok();
    }
    Some(first)
}

/// Java mayor a partir de la salida de `java -version` (que Java escribe por
/// STDERR) o de `java --version`. Acepta
/// `openjdk version "25.0.3" 2026-04-21 LTS` => 25,
/// `java version "1.8.0_391"` => 8, `openjdk 21.0.9 2025-10-21` => 21.
/// Texto basura => None. Tolera líneas previas (avisos de la JVM,
/// "Picked up JAVA_TOOL_OPTIONS"). Función pura.
pub fn parse_java_major(version_output: &str) -> Option<u32> {
    const MARKER: &str = "version \"";
    if let Some(idx) = version_output.find(MARKER) {
        let rest = &version_output[idx + MARKER.len()..];
        return parse_version_token(rest.split('"').next()?);
    }
    // `java --version`: "openjdk 25.0.3 2026-04-21 LTS"
    version_output.lines().find_map(|line| {
        let mut tokens = line.split_whitespace();
        let vendor = tokens.next()?;
        if !(vendor.eq_ignore_ascii_case("openjdk") || vendor.eq_ignore_ascii_case("java")) {
            return None;
        }
        parse_version_token(tokens.next()?)
    })
}

/// Pregunta a un ejecutable de Java por su versión mayor (`java -version`).
/// None si no arranca o no se entiende la salida.
pub fn probe_java_major(java_path: &str) -> Option<u32> {
    let mut cmd = std::process::Command::new(java_path);
    cmd.arg("-version");

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    let output = cmd.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stderr),
        String::from_utf8_lossy(&output.stdout)
    );
    parse_java_major(&combined)
}

/// De una lista de ejecutables de Java, el primero cuyo major REAL (según
/// `probe`) es exactamente `major`. Nunca devuelve otro major: si solo hay 21 o
/// 17, devuelve None. `probe` se inyecta para poder testearlo sin Java.
pub fn pick_java_for_major<F>(candidates: &[String], major: u32, probe: F) -> Option<String>
where
    F: Fn(&str) -> Option<u32>,
{
    candidates.iter().find(|path| probe(path.as_str()) == Some(major)).cloned()
}

/// Argumentos de JVM que Mojang declara en `arguments.jvm` para las versiones que exigen Java 25
/// (26.x) y que este launcher no pasaba, porque arma sus argumentos desde `java_config` y no lee
/// `arguments.jvm`. Es lo que la versión de 26.3 añade respecto a 1.21.1:
///   -XX:StackShadowPages=32                          (más margen de pila para llamadas JNI profundas)
///   --enable-native-access=ALL-UNNAMED               (sin él, Java 25 avisa por cada acceso nativo
///                                                     y una versión futura lo bloqueará)
///   --add-exports java.base/jdk.internal.misc=ALL-UNNAMED   (permite a LWJGL usar su backend de
///                                                     memoria moderno en vez del "legacy" basado en
///                                                     sun.misc.Unsafe, con avisos de obsolescencia)
/// No se copian los `-Djava.library.path`/`-Djna.tmpdir`/... que apuntan a `${natives_directory}`:
/// este launcher no extrae los nativos a esa carpeta (LWJGL los extrae a %TEMP% por su cuenta).
pub fn mojang_jvm_args_for_major(major: u32) -> Vec<String> {
    if major >= JAVA_MAJOR_MODERN {
        vec![
            "-XX:StackShadowPages=32".to_string(),
            "--enable-native-access=ALL-UNNAMED".to_string(),
            "--add-exports".to_string(),
            "java.base/jdk.internal.misc=ALL-UNNAMED".to_string(),
        ]
    } else {
        Vec::new()
    }
}

/// ¿Ya lleva esa opción la lista de argumentos? (`--add-exports` va con su valor en el siguiente
/// elemento, así que se compara el par completo para no duplicar ni confundir con otro export.)
pub fn jvm_args_contain(args: &[String], option: &str, value: Option<&str>) -> bool {
    args.iter().enumerate().any(|(i, a)| {
        a == option && value.map_or(true, |v| args.get(i + 1).map_or(false, |next| next == v))
    })
}

/// Qué Java se usaría para una versión de Minecraft, calculado SIN instalar nada. Es lo que la
/// interfaz muestra en la tarjeta Java de la instancia, para que coincida con lo que `launch_instance`
/// hará al darle Play (antes la tarjeta enseñaba el Java de Ajustes aunque el lanzamiento fuera a
/// elegir otro, p. ej. Java 21 guardado y Minecraft 26.3, que exige 25).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct JavaPreview {
    /// Java que exige la versión de Minecraft (21 o 25).
    pub required_major: u32,
    /// De dónde saldría: "settings" (Ajustes) | "system" (uno ya instalado en el equipo) |
    /// "internal" (el del launcher, ya copiado) | "pending" (aún no está: se instalará al jugar).
    pub source: String,
    pub path: Option<String>,
    /// Versión real del Java previsto (None si todavía no existe).
    pub major: Option<u32>,
    /// Java guardado en Ajustes que NO se usará para esta versión, y su versión si se pudo leer.
    pub settings_ignored_path: Option<String>,
    pub settings_ignored_major: Option<u32>,
}

/// Misma decisión que `launch_instance` (Ajustes si sirve → automático), pero solo mirando, sin
/// instalar. Las comprobaciones con efectos (existencia, `java -version`, runtime interno) se inyectan
/// para poder probarla sin tocar el disco ni lanzar procesos.
///   - `system_paths`: Javas detectados en el equipo (ya filtrados a 64 bits si los hay).
///   - `internal(major)`: ruta del Java interno de esa versión SI ya está copiado en el runtime.
pub fn describe_java_choice<E, P, R, B>(
    required_major: u32,
    configured: Option<&str>,
    system_paths: &[String],
    exists: E,
    probe: P,
    internal: R,
    is_64bit: B,
) -> JavaPreview
where
    E: Fn(&str) -> bool,
    P: Fn(&str) -> Option<u32>,
    R: Fn(u32) -> Option<String>,
    B: Fn(&str) -> bool,
{
    let mut ignored_path: Option<String> = None;
    let mut ignored_major: Option<u32> = None;

    match evaluate_user_java(configured, required_major, &exists, &probe) {
        UserJavaChoice::Use(p) if is_64bit(&p) => {
            let major = probe(&p);
            return JavaPreview {
                required_major,
                source: "settings".to_string(),
                path: Some(p),
                major,
                settings_ignored_path: None,
                settings_ignored_major: None,
            };
        }
        // el de Ajustes sirve por versión pero es de 32 bits: se descarta igual que al lanzar
        UserJavaChoice::Use(p) => {
            ignored_major = probe(&p);
            ignored_path = Some(p);
        }
        UserJavaChoice::Rejected(_) => {
            if let Some(c) = configured.map(str::trim).filter(|s| !s.is_empty()) {
                ignored_major = probe(c);
                ignored_path = Some(c.to_string());
            }
        }
        UserJavaChoice::NotSet => {}
    }

    // Automático: misma regla que find_java_executable (Java 21 por nombre de ruta, como siempre;
    // Java 25 preguntando a cada Java por su versión real).
    let system = if required_major == JAVA_MAJOR_LEGACY {
        system_paths
            .iter()
            .find(|p| p.contains("jdk-21") || p.contains("21.0"))
            .cloned()
    } else {
        pick_java_for_major(system_paths, required_major, &probe)
    };
    let (source, path) = match system {
        Some(p) => ("system", Some(p)),
        None => match internal(required_major) {
            Some(p) => ("internal", Some(p)),
            None => ("pending", None),
        },
    };
    let major = path.as_deref().and_then(|p| probe(p));
    JavaPreview {
        required_major,
        source: source.to_string(),
        path,
        major,
        settings_ignored_path: ignored_path,
        settings_ignored_major: ignored_major,
    }
}

/// Resultado de evaluar el Java que el usuario eligió en Ajustes (`config.java.executable_path`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UserJavaChoice {
    /// No hay ninguno configurado (modo automático).
    NotSet,
    /// Sirve para esta versión de Minecraft: se usa tal cual.
    Use(String),
    /// Hay uno configurado pero no sirve; el texto explica por qué (va al log de lanzamiento).
    Rejected(String),
}

/// Decide si el Java elegido en Ajustes se puede usar para una versión de Minecraft que exige
/// `required_major`. Manda lo que el usuario eligió SIEMPRE QUE pueda arrancar ese juego: un Java
/// con major >= al exigido (un Java 25 corre sin problema un Minecraft que pide 21). Uno más viejo
/// (p. ej. 17 para un 26.x) se rechaza: fallaría con UnsupportedClassVersionError. Antes de este
/// cambio el arranque ignoraba por completo este valor, así que un Java viejo guardado en Ajustes
/// seguirá ignorándose igual que hoy (es menor que el 21 que exigen todas las versiones actuales).
///
/// `exists` y `probe` se inyectan para poder testear sin tocar el disco ni lanzar procesos.
pub fn evaluate_user_java<E, P>(
    configured: Option<&str>,
    required_major: u32,
    exists: E,
    probe: P,
) -> UserJavaChoice
where
    E: Fn(&str) -> bool,
    P: Fn(&str) -> Option<u32>,
{
    let path = match configured.map(str::trim) {
        Some(p) if !p.is_empty() => p,
        _ => return UserJavaChoice::NotSet,
    };

    // "java" a secas (el del PATH) no es una ruta de fichero: no se comprueba que exista.
    let is_bare_command = !path.contains('/') && !path.contains('\\');
    if !is_bare_command && !exists(path) {
        return UserJavaChoice::Rejected(format!("no existe: {}", path));
    }

    match probe(path) {
        Some(major) if major >= required_major => UserJavaChoice::Use(path.to_string()),
        Some(major) => UserJavaChoice::Rejected(format!(
            "es Java {} y esta versión de Minecraft necesita Java {} o superior ({})",
            major, required_major, path
        )),
        None => UserJavaChoice::Rejected(format!("no se pudo ejecutar para conocer su versión ({})", path)),
    }
}

// ---------------------------------------------------------------------------
// Rutas del runtime interno y selección del JDK empaquetado
// ---------------------------------------------------------------------------

/// `<base>/runtime/java{major}`. Para 21 es `<base>/runtime/java21`, la misma
/// ruta que usa el launcher desde siempre (no se mueve para no afectar a los
/// usuarios que ya lo tienen instalado).
pub fn runtime_dir_for(base_dir: &Path, major: u32) -> PathBuf {
    base_dir.join("runtime").join(format!("java{}", major))
}

/// ¿`dir_name` (carpeta dentro de resources/java) es un JDK del `major` pedido?
/// "jdk-25.0.3+9" y "jdk-25" sí lo son para 25; "jdk-21.0.9+10" no, y "jdk-250"
/// tampoco (tras el major no puede venir otro dígito).
pub fn is_jdk_dir_for_major(dir_name: &str, major: u32) -> bool {
    let name = dir_name.to_ascii_lowercase();
    let prefix = format!("jdk-{}", major);
    match name.strip_prefix(&prefix) {
        Some(rest) => !rest.chars().next().map_or(false, |c| c.is_ascii_digit()),
        None => false,
    }
}

/// ¿Es una carpeta de JDK con versión en el nombre ("jdk-<dígito>...")?
fn is_versioned_jdk_dir(dir_name: &str) -> bool {
    dir_name
        .to_ascii_lowercase()
        .strip_prefix("jdk-")
        .and_then(|rest| rest.chars().next())
        .map_or(false, |c| c.is_ascii_digit())
}

/// Qué copiar de resources/java al runtime de un major.
#[derive(Debug, PartialEq)]
pub enum BundledPlan {
    /// Copiar SOLO estas carpetas (los `jdk-{major}*`), ordenadas por nombre.
    Dirs(Vec<PathBuf>),
    /// Layout antiguo sin carpetas `jdk-N`: copiar todo resources/java. Solo se
    /// usa para Java 21 (comportamiento histórico del launcher).
    LegacyAll,
    /// No hay JDK empaquetado para este major: ir a la descarga de Adoptium.
    NoBundle,
}

/// Decide qué copiar desde `java_root` (= resources/java) para el `major`.
/// Función pura sobre el árbol de directorios; no copia nada.
///
/// Con dos JDK dentro (jdk-21.0.9+10 y jdk-25.0.3+9) devuelve SOLO el del major
/// pedido, sin importar el orden en que `read_dir` los liste. Si para 21 no
/// hay `jdk-21*` pero sí otros `jdk-N` (p. ej. solo el 25), NO cae a "copiar
/// todo": se copiaría el 25 como si fuera el 21.
pub fn plan_bundled_install(java_root: &Path, major: u32) -> BundledPlan {
    let mut matching: Vec<(String, PathBuf)> = Vec::new();
    let mut any_entry = false;
    let mut any_versioned_other = false;

    if let Ok(entries) = fs::read_dir(java_root) {
        for entry in entries.flatten() {
            any_entry = true;
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if is_jdk_dir_for_major(&name, major) {
                matching.push((name, path));
            } else if is_versioned_jdk_dir(&name) {
                any_versioned_other = true;
            }
        }
    }

    if !matching.is_empty() {
        matching.sort_by(|a, b| a.0.cmp(&b.0));
        return BundledPlan::Dirs(matching.into_iter().map(|(_, p)| p).collect());
    }
    if major == JAVA_MAJOR_LEGACY && any_entry && !any_versioned_other {
        return BundledPlan::LegacyAll;
    }
    BundledPlan::NoBundle
}

// ---------------------------------------------------------------------------
// "¿Ya está instalado?" sin lanzar java
// ---------------------------------------------------------------------------

/// Major declarado en el fichero `release` de un JDK (`JAVA_VERSION="25.0.3"`
/// => 25). None si no existe, no tiene esa clave o no se entiende. No confunde
/// `JAVA_VERSION` con `JAVA_VERSION_DATE`.
fn read_release_major(jdk_home: &Path) -> Option<u32> {
    let text = fs::read_to_string(jdk_home.join("release")).ok()?;
    text.lines().find_map(|line| {
        let (key, value) = line.split_once('=')?;
        if key.trim() != "JAVA_VERSION" {
            return None;
        }
        parse_version_token(value.trim().trim_matches('"'))
    })
}

/// Primera carpeta `jdk-<dígito>...` en la ruta de `exe` bajo `runtime_dir`
/// (layout del instalador: `runtime/java21/jdk-21.0.9+10/bin/java.exe`).
fn installed_jdk_dir_name(runtime_dir: &Path, exe: &Path) -> Option<String> {
    let rel = exe.strip_prefix(runtime_dir).ok()?;
    rel.components()
        .filter_map(|c| c.as_os_str().to_str())
        .find(|name| is_versioned_jdk_dir(name))
        .map(|name| name.to_string())
}

/// ¿El `exe` hallado bajo `runtime_dir` es un JDK COMPLETO del `major` pedido?
/// Barato: no lanza java, solo mira ficheros.
///  - Completo: existe `lib/modules` (una copia interrumpida suele dejar
///    `bin/java` pero no ese fichero de ~130 MB).
///  - Del major: manda el `release` del JDK; si no hay, el nombre de la carpeta
///    `jdk-N...`; si tampoco hay, solo se acepta para Java 21 (runtimes antiguos
///    del launcher, que siempre fueron 21).
fn is_installed_jdk_for_major(runtime_dir: &Path, exe: &Path, major: u32) -> bool {
    let home = match exe.parent().and_then(|bin| bin.parent()) {
        Some(h) => h,
        None => return false,
    };
    if !home.join("lib").join("modules").is_file() {
        return false;
    }
    if let Some(declared) = read_release_major(home) {
        return declared == major;
    }
    match installed_jdk_dir_name(runtime_dir, exe) {
        Some(name) => is_jdk_dir_for_major(&name, major),
        None => major == JAVA_MAJOR_LEGACY,
    }
}

/// Ejecutable de un JDK `major` ya instalado y completo dentro de `runtime_dir`,
/// sea cual sea el layout (el empaquetado deja `runtime/javaN/jdk-X/bin/java`;
/// la descarga de Adoptium, `runtime/javaN/bin/java`). None = hay que instalarlo.
///
/// Es lo que decide si `ensure_java` toca el disco: un runtime válido NUNCA se
/// borra ni se recopia (podría tener una JVM corriendo encima).
pub fn installed_java_exe(runtime_dir: &Path, major: u32) -> Option<PathBuf> {
    let exe = find_java_in_dir(runtime_dir)?;
    if is_installed_jdk_for_major(runtime_dir, &exe, major) {
        Some(exe)
    } else {
        None
    }
}

// ---------------------------------------------------------------------------
// Instalación atómica del JDK empaquetado
// ---------------------------------------------------------------------------

/// Contador para que cada instalación tenga su propia carpeta temporal aunque
/// dos corran a la vez en el mismo proceso.
static STAGING_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Los restos (`.tmp-*` de una copia interrumpida, `.old-*` de un borrado que
/// falló) solo se limpian pasada esta edad, para no pisar la instalación de
/// otro proceso que esté en marcha.
const LEFTOVER_MIN_AGE: Duration = Duration::from_secs(60 * 60);

/// Carpeta de trabajo de las instalaciones: `<base>/runtime-staging`, hermana de
/// `<base>/runtime` y en el mismo volumen (así renombrar es atómico). NO va
/// dentro de `runtime/`: `config::detect_java_installations` escanea
/// `runtime/*/bin/java` y `runtime/*/*/bin/java`, y vería como candidato un JDK
/// a medias (o el runtime apartado) mientras se instala.
fn staging_root(runtime_dir: &Path) -> PathBuf {
    match runtime_dir.parent().and_then(|runtime| runtime.parent()) {
        Some(base) => base.join("runtime-staging"),
        None => runtime_dir.with_file_name("runtime-staging"),
    }
}

/// `<staging_root>/<nombre del runtime>.<kind>-<pid>-<n>`, único por llamada
/// (`kind` = "tmp" para la copia nueva, "old" para el runtime apartado).
fn unique_staging_dir(runtime_dir: &Path, kind: &str) -> PathBuf {
    let name = runtime_dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "java".to_string());
    let n = STAGING_COUNTER.fetch_add(1, Ordering::SeqCst);
    staging_root(runtime_dir).join(format!("{}.{}-{}-{}", name, kind, std::process::id(), n))
}

/// Borra (mejor esfuerzo) las carpetas `<runtime>.tmp-*` / `<runtime>.old-*` de
/// la carpeta de trabajo con al menos `min_age` de antigüedad. Nunca toca el
/// runtime ni los de otros majors (`java25.` no empieza por `java21.`).
fn cleanup_leftovers(runtime_dir: &Path, min_age: Duration) {
    let name = match runtime_dir.file_name().and_then(|n| n.to_str()) {
        Some(n) => n,
        None => return,
    };
    let parent = staging_root(runtime_dir);
    let tmp_prefix = format!("{}.tmp-", name);
    let old_prefix = format!("{}.old-", name);
    let entries = match fs::read_dir(&parent) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let fname = entry.file_name().to_string_lossy().to_string();
        if !(fname.starts_with(&tmp_prefix) || fname.starts_with(&old_prefix)) {
            continue;
        }
        let old_enough = entry
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            // Fecha en el futuro (reloj movido) => se trata como recién creado.
            .map(|t| t.elapsed().unwrap_or(Duration::ZERO))
            .map_or(false, |age| age >= min_age);
        let path = entry.path();
        if old_enough && path.is_dir() {
            let _ = fs::remove_dir_all(&path);
        }
    }
}

/// Copia el plan a `staging` (carpeta nueva y vacía) y devuelve el ejecutable de
/// Java dentro de ella. `Ok(None)` = se copió pero no se encontró bin/java.
fn stage_bundled_plan(
    plan: &BundledPlan,
    java_root: &Path,
    staging: &Path,
) -> Result<Option<PathBuf>, String> {
    fs::create_dir_all(staging)
        .map_err(|e| format!("Error creando directorio temporal del runtime: {}", e))?;

    match plan {
        BundledPlan::Dirs(dirs) => {
            for dir in dirs {
                let name = dir
                    .file_name()
                    .ok_or_else(|| format!("Ruta de JDK inválida: {}", dir.display()))?;
                copy_dir_recursive(dir, &staging.join(name))
                    .map_err(|e| format!("Error copiando {}: {}", dir.display(), e))?;
            }
            // Se busca el java dentro de cada JDK copiado (ya ordenados): así el
            // resultado no depende del orden de read_dir.
            for dir in dirs {
                if let Some(name) = dir.file_name() {
                    if let Some(exe) = find_java_in_dir(&staging.join(name)) {
                        return Ok(Some(exe));
                    }
                }
            }
            Ok(None)
        }
        BundledPlan::LegacyAll => {
            copy_dir_recursive(java_root, staging)
                .map_err(|e| format!("Error copiando {}: {}", java_root.display(), e))?;
            Ok(find_java_in_dir(staging))
        }
        BundledPlan::NoBundle => Ok(None),
    }
}

/// Pone `staging` en el sitio de `target`. Si `target` existe lo aparta
/// (rename) en vez de borrarlo, y solo lo elimina cuando el nuevo ya está en su
/// sitio; si algo falla, lo devuelve a su sitio. Un rename falla enseguida si
/// hay ficheros en uso (Windows), sin dejar nada a medias.
fn replace_dir(staging: &Path, target: &Path) -> Result<(), String> {
    // `runtime/` puede no existir todavía (primera instalación).
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Error creando {}: {}", parent.display(), e))?;
    }
    let mut backup: Option<PathBuf> = None;
    if target.exists() {
        let old = unique_staging_dir(target, "old");
        if let Some(parent) = old.parent() {
            let _ = fs::create_dir_all(parent);
        }
        fs::rename(target, &old).map_err(|e| {
            format!("No se pudo apartar el runtime anterior {} (¿Java en uso?): {}", target.display(), e)
        })?;
        backup = Some(old);
    }
    if let Err(e) = fs::rename(staging, target) {
        if let Some(old) = &backup {
            let _ = fs::rename(old, target);
        }
        return Err(format!("No se pudo colocar el runtime nuevo en {}: {}", target.display(), e));
    }
    if let Some(old) = backup {
        let _ = fs::remove_dir_all(&old);
    }
    Ok(())
}

/// Instala lo que dice el plan en `runtime_dir` y devuelve el ejecutable de Java
/// resultante. `Ok(None)` = no había nada que instalar o no se encontró el
/// ejecutable tras copiar (el llamador cae a la descarga).
///
/// Atómico: copia a una carpeta temporal (`runtime-staging/`) y solo al terminar
/// la pone en el sitio del runtime. Si la copia falla (disco lleno, fichero en
/// uso) el runtime anterior queda tal cual y la carpeta temporal se borra.
pub fn install_bundled_plan(
    plan: &BundledPlan,
    java_root: &Path,
    runtime_dir: &Path,
) -> Result<Option<PathBuf>, String> {
    if matches!(plan, BundledPlan::NoBundle) {
        return Ok(None);
    }

    let staging = unique_staging_dir(runtime_dir, "tmp");
    let staged_exe = match stage_bundled_plan(plan, java_root, &staging) {
        Ok(Some(exe)) => exe,
        other => {
            let _ = fs::remove_dir_all(&staging);
            return other.map(|_| None);
        }
    };
    let rel = match staged_exe.strip_prefix(&staging) {
        Ok(rel) => rel.to_path_buf(),
        Err(_) => {
            let _ = fs::remove_dir_all(&staging);
            return Err(format!("Ruta de Java inesperada: {}", staged_exe.display()));
        }
    };

    if let Err(e) = replace_dir(&staging, runtime_dir) {
        let _ = fs::remove_dir_all(&staging);
        return Err(e);
    }
    Ok(Some(runtime_dir.join(rel)))
}

/// Núcleo (sin AppHandle) de `ensure_java` para el JDK empaquetado:
///  1. Si `runtime_dir` ya tiene un JDK `major` completo, lo devuelve SIN tocar
///     el disco (puede haber una JVM corriendo desde ahí).
///  2. Si no, instala el JDK empaquetado de forma atómica (`before_install` se
///     llama justo antes de empezar a copiar, para avisar a la UI).
///  3. Si la instalación falla pero otro proceso ya había dejado un runtime
///     válido, devuelve ese en vez de un error.
/// `Ok(None)` = no hay JDK empaquetado utilizable (el llamador descarga).
pub fn reuse_or_install_bundled<F: FnOnce()>(
    java_root: &Path,
    runtime_dir: &Path,
    major: u32,
    before_install: F,
) -> Result<Option<PathBuf>, String> {
    // Restos de instalaciones interrumpidas o de borrados que fallaron (>1 h).
    cleanup_leftovers(runtime_dir, LEFTOVER_MIN_AGE);

    if let Some(exe) = installed_java_exe(runtime_dir, major) {
        return Ok(Some(exe));
    }
    let plan = plan_bundled_install(java_root, major);
    if matches!(plan, BundledPlan::NoBundle) {
        return Ok(None);
    }
    before_install();
    let outcome = install_bundled_plan(&plan, java_root, runtime_dir);
    if !matches!(outcome, Ok(Some(_))) {
        if let Some(exe) = installed_java_exe(runtime_dir, major) {
            return Ok(Some(exe));
        }
    }
    outcome
}

/// Dónde debería estar el ejecutable de Java dentro de `runtime_dir` (layout
/// de la descarga de Adoptium: la carpeta raíz del archivo ya recortada).
fn expected_java_exe(runtime_dir: &Path) -> PathBuf {
    if cfg!(target_os = "windows") {
        runtime_dir.join("bin").join("java.exe")
    } else if cfg!(target_os = "macos") {
        // En macOS, Adoptium suele tener una estructura con .jdk/Contents/Home/bin/java
        // Pero al extraerlo nosotros, podemos simplificarlo o buscarlo
        // Intentar varias rutas comunes
        if runtime_dir.join("Contents/Home/bin/java").exists() {
            runtime_dir.join("Contents/Home/bin/java")
        } else if runtime_dir.join("bin/java").exists() {
            runtime_dir.join("bin/java")
        } else {
            // Buscar recursivamente si no se encuentra
            match find_java_in_dir(runtime_dir) {
                Some(found) => found,
                None => runtime_dir.join("bin/java") // Default
            }
        }
    } else {
        runtime_dir.join("bin").join("java")
    }
}

/// Compatibilidad: el launcher históricamente llamaba a esto. Es un envoltorio
/// fino de `ensure_java(21)` (misma ruta `runtime/java21`, mismo comportamiento).
pub async fn ensure_java_21(app_handle: &tauri::AppHandle) -> Result<String, String> {
    ensure_java(app_handle, JAVA_MAJOR_LEGACY).await
}

/// Candado de instalación: una sola instalación/descarga de Java a la vez en
/// todo el proceso. Sin él, dos lanzamientos simultáneos (o un lanzamiento y
/// `ensure_java_command`) se pisan copiando/borrando el mismo runtime. Se mantiene
/// durante toda `ensure_java`, también durante la descarga: el segundo llamador
/// espera y luego encuentra el runtime ya instalado.
static JAVA_INSTALL_LOCK: tauri::async_runtime::Mutex<()> = tauri::async_runtime::Mutex::const_new(());

/// Garantiza que existe un JDK `major` utilizable en `<base>/runtime/java{major}`
/// y devuelve la ruta de su ejecutable. Orden: ya instalado (no se toca) ->
/// copiar el JDK empaquetado en resources/java (solo la carpeta `jdk-{major}*`,
/// de forma atómica) -> descargarlo de Adoptium como red de seguridad.
pub async fn ensure_java(app_handle: &tauri::AppHandle, major: u32) -> Result<String, String> {
    let _install_guard = JAVA_INSTALL_LOCK.lock().await;

    let base_dir = get_base_dir();
    let runtime_dir = runtime_dir_for(&base_dir, major);

    // 1. Determinar OS y Arch
    let os = if cfg!(target_os = "windows") { "windows" }
             else if cfg!(target_os = "macos") { "mac" }
             else { "linux" };

    let arch = if cfg!(target_arch = "x86_64") { "x64" }
               else if cfg!(target_arch = "aarch64") { "aarch64" }
               else { "x64" };

    // Para Windows, preferimos .zip para facilitar extracción manual con la librería zip
    // Para otros, .tar.gz

    // 1.5 Buscar el JDK `major` en los resources bundleados de Tauri.
    //
    // Antes: src/assets/java/ (Vite assets — NUNCA se bundleaba en el .exe
    // porque Vite solo empaqueta imports JS y src-tauri/tauri.conf.json no
    // lo listaba en `resources`). Resultado: el path no existía en producción,
    // siempre caía al fallback de descargar ~200MB de Adoptium en la primera
    // run.
    //
    // Ahora: src-tauri/resources/java/ con `"resources": ["resources/java/**/*"]`
    // en tauri.conf.json. Tauri lo copia a <resource_dir>/resources/java/ en
    // la instalación. El instalador pesa ~280MB en vez de 72MB pero la
    // primera ejecución es instantánea (sin descarga de Adoptium).
    //
    // resources/java trae VARIOS JDK (jdk-21.0.9+10, jdk-25.0.3+9...). Solo se
    // copia el que corresponde al major pedido: copiarlos todos dejaría el 25
    // dentro de runtime/java21 (y viceversa) y se podría devolver uno por otro.
    //
    // Un runtime que ya es un JDK `major` completo se devuelve tal cual, sin
    // borrar ni recopiar nada (reuse_or_install_bundled): antes se recopiaba en
    // cada lanzamiento y con una JVM en uso o dos lanzamientos a la vez el
    // runtime quedaba roto o se disparaba una descarga inútil.
    let local_java_dir = app_handle.path().resource_dir().unwrap_or_default().join("resources").join("java");

    let mut copied_now = false;
    let bundled = reuse_or_install_bundled(&local_java_dir, &runtime_dir, major, || {
        copied_now = true;
        println!("[java_runtime]  Instalando Java {} desde resources: {}", major, local_java_dir.display());
        let _ = app_handle.emit("java-download-progress", JavaProgress {
            status: "Instalando Java desde archivos locales...".to_string(),
            progress: 50.0,
        });
    });

    match bundled {
        Ok(Some(found_exe)) => {
            if copied_now {
                println!("[java_runtime]  Java {} local instalado correctamente desde assets", major);
                let _ = app_handle.emit("java-download-progress", JavaProgress {
                    status: format!("Java {} instalado correctamente desde archivos locales", major),
                    progress: 100.0,
                });
            } else {
                println!("[java_runtime]  Java {} ya está instalado en: {}", major, found_exe.display());
            }
            return Ok(found_exe.to_string_lossy().to_string());
        }
        Ok(None) => {
            println!(
                "[java_runtime]  No hay un JDK {} utilizable empaquetado en {}, iniciando descarga...",
                major,
                local_java_dir.display()
            );
        }
        Err(e) => {
            println!("[java_runtime]  Error instalando Java {} local: {}, intentando descarga...", major, e);
        }
    }

    // 2. Obtener URL de Adoptium API (binario más reciente del major pedido)
    let api_url = format!(
        "https://api.adoptium.net/v3/binary/latest/{}/ga/{}/{}/jdk/hotspot/normal/eclipse",
        major, os, arch
    );

    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::default())
        .build()
        .map_err(|e| e.to_string())?;

    let _ = app_handle.emit("java-download-progress", JavaProgress {
        status: "Conectando con Adoptium...".to_string(),
        progress: 0.0,
    });

    let response = client.get(&api_url).send().await.map_err(|e| format!("Error conectando con Adoptium: {}", e))?;

    if !response.status().is_success() {
        return Err(format!("Error de la API de Adoptium (HTTP {}): {}", response.status(), api_url));
    }

    let total_size = response.content_length().unwrap_or(0);
    let mut downloaded: u64 = 0;
    let mut stream = response.bytes_stream();
    let mut buffer = Vec::new();

    while let Some(chunk_result) = stream.next().await {
        let chunk = chunk_result.map_err(|e| e.to_string())?;
        buffer.extend_from_slice(&chunk);
        downloaded += chunk.len() as u64;

        if total_size > 0 {
            let progress = (downloaded as f64 / total_size as f64) * 100.0;
            // Emitir progreso cada 1MB o al final
            if downloaded % (1024 * 1024) == 0 || downloaded == total_size {
                 let _ = app_handle.emit("java-download-progress", JavaProgress {
                    status: format!("Descargando Java {}: {:.1} MB / {:.1} MB", major, (downloaded as f64 / 1024.0 / 1024.0), (total_size as f64 / 1024.0 / 1024.0)),
                    progress,
                });
            }
        }
    }

    // 3. Extracción
    let _ = app_handle.emit("java-download-progress", JavaProgress {
        status: format!("Extrayendo Java {}... (esto puede tardar un momento)", major),
        progress: 100.0,
    });

    if runtime_dir.exists() {
        let _ = fs::remove_dir_all(&runtime_dir);
    }
    fs::create_dir_all(&runtime_dir).map_err(|e| e.to_string())?;

    if cfg!(target_os = "windows") {
        // Extracción de ZIP
        let reader = Cursor::new(buffer);
        let mut archive = zip::ZipArchive::new(reader).map_err(|e| e.to_string())?;

        for i in 0..archive.len() {
            let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
            let outpath = match file.enclosed_name() {
                Some(path) => {
                    // Los zips de Adoptium tienen una carpeta raíz (ej. jdk-21.0.9+10)
                    // La removemos para extraer directamente en runtime_dir
                    let mut components = path.components();
                    components.next(); // Saltar raíz
                    let stripped_path = components.as_path();
                    if stripped_path.as_os_str().is_empty() { continue; }
                    runtime_dir.join(stripped_path)
                }
                None => continue,
            };

            if file.is_dir() {
                fs::create_dir_all(&outpath).map_err(|e| e.to_string())?;
            } else {
                if let Some(p) = outpath.parent() {
                    if !p.exists() {
                        fs::create_dir_all(&p).map_err(|e| e.to_string())?;
                    }
                }
                let mut outfile = fs::File::create(&outpath).map_err(|e| e.to_string())?;
                std::io::copy(&mut file, &mut outfile).map_err(|e| e.to_string())?;
            }
        }
    } else {
        // Extracción de TAR.GZ
        use flate2::read::GzDecoder;
        use tar::Archive;

        let tar_gz = Cursor::new(buffer);
        let tar = GzDecoder::new(tar_gz);
        let mut archive = Archive::new(tar);

        for entry_result in archive.entries().map_err(|e| e.to_string())? {
            let mut entry = entry_result.map_err(|e| e.to_string())?;
            let path = entry.path().map_err(|e| e.to_string())?.to_path_buf();

            // Saltar la carpeta raíz
            let mut components = path.components();
            components.next();
            let stripped_path = components.as_path();
            if stripped_path.as_os_str().is_empty() { continue; }

            // LNCH MEDIO: el crate `tar` NO sanea `..`. Tras quitar el primer
            // componente, un `dir/../../../etc/cron.d/x` seguiría escapando.
            // Rechazar cualquier componente `..` o ruta absoluta (tar-slip).
            use std::path::Component;
            if stripped_path.is_absolute()
                || stripped_path.components().any(|c| matches!(c, Component::ParentDir | Component::Prefix(_) | Component::RootDir)) {
                eprintln!("[tar-slip] entrada rechazada: {:?}", stripped_path);
                continue;
            }

            let outpath = runtime_dir.join(stripped_path);
            // Defensa en profundidad: el destino DEBE quedar bajo runtime_dir.
            match (outpath.parent().map(|p| p.to_path_buf()), runtime_dir.canonicalize().ok()) {
                (Some(par), Some(root)) => {
                    if par.exists() {
                        if let Ok(par_c) = par.canonicalize() {
                            if !par_c.starts_with(&root) {
                                eprintln!("[tar-slip] destino fuera de runtime_dir: {:?}", outpath);
                                continue;
                            }
                        }
                    }
                }
                _ => {}
            }

            if let Some(p) = outpath.parent() {
                fs::create_dir_all(p).map_err(|e| e.to_string())?;
            }

            entry.unpack(&outpath).map_err(|e| e.to_string())?;
        }
    }

    // Configurar permisos en Unix
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let bin_dir = runtime_dir.join("bin");
        if bin_dir.exists() {
            if let Ok(entries) = fs::read_dir(bin_dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_file() {
                        let mut perms = fs::metadata(&path).unwrap().permissions();
                        perms.set_mode(0o755);
                        let _ = fs::set_permissions(&path, perms);
                    }
                }
            }
        }
    }

    let _ = app_handle.emit("java-download-progress", JavaProgress {
        status: format!("Java {} instalado correctamente", major),
        progress: 100.0,
    });

    println!("Java {} instalado exitosamente en {}", major, runtime_dir.display());

    // Devolver la ruta del ejecutable recién instalado
    let java_exe = expected_java_exe(&runtime_dir);
    if java_exe.exists() {
        Ok(java_exe.to_string_lossy().to_string())
    } else {
        // Si no está en la ruta esperada, intentar encontrarlo
        match find_java_in_dir(&runtime_dir) {
            Some(found) => Ok(found.to_string_lossy().to_string()),
            None => Err("Java se instaló pero no se encontró el ejecutable bin/java".to_string())
        }
    }
}

fn find_java_in_dir(dir: &Path) -> Option<PathBuf> {
    if !dir.exists() { return None; }

    let exec_name = if cfg!(target_os = "windows") { "java.exe" } else { "java" };

    // Buscar en bin/
    let bin_path = dir.join("bin").join(exec_name);
    if bin_path.exists() { return Some(bin_path); }

    // Buscar en Contents/Home/bin/ (macOS)
    let mac_path = dir.join("Contents").join("Home").join("bin").join(exec_name);
    if mac_path.exists() { return Some(mac_path); }

    // Búsqueda recursiva limitada
    search_recursively(dir, exec_name, 0)
}

fn search_recursively(dir: &Path, name: &str, depth: u8) -> Option<PathBuf> {
    if depth > 5 { return None; }

    if let Ok(entries) = fs::read_dir(dir) {
        let mut dirs = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() && path.file_name().and_then(|n| n.to_str()) == Some(name) {
                return Some(path);
            } else if path.is_dir() {
                dirs.push(path);
            }
        }

        for d in dirs {
            if let Some(found) = search_recursively(&d, name, depth + 1) {
                return Some(found);
            }
        }
    }
    None
}

// Función recursiva para copiar directorios
fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    if !dst.exists() {
        fs::create_dir_all(dst)?;
    }

    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &dst.join(entry.file_name()))?;
        } else {
            fs::copy(entry.path(), dst.join(entry.file_name()))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // ---- vista previa del Java para la interfaz (describe_java_choice) ----

    const J21_RUNTIME: &str = r"C:\Users\u\AppData\Roaming\.ethernalclient\runtime\java21\jdk-21.0.9+10\bin\java.exe";
    const J25_SYSTEM: &str = r"C:\Program Files\Eclipse Adoptium\jdk-25.0.3.9-hotspot\bin\java.exe";
    const J21_SYSTEM: &str = r"C:\Program Files\Eclipse Adoptium\jdk-21.0.9.10-hotspot\bin\java.exe";
    const J17_SYSTEM: &str = r"C:\Program Files\Java\jdk-17\bin\java.exe";

    fn probe_preview(path: &str) -> Option<u32> {
        match path {
            J21_RUNTIME | J21_SYSTEM => Some(21),
            J25_SYSTEM | r"C:\ethernal\runtime\java25\jdk-25.0.3+9\bin\java.exe" => Some(25),
            J17_SYSTEM => Some(17),
            _ => None,
        }
    }
    fn no_internal(_: u32) -> Option<String> { None }
    fn ok64(_: &str) -> bool { true }

    #[test]
    fn preview_the_real_case_21_saved_in_settings_but_26_3_needs_25() {
        let system = vec![J17_SYSTEM.to_string(), J21_SYSTEM.to_string(), J25_SYSTEM.to_string()];
        let p = describe_java_choice(25, Some(J21_RUNTIME), &system, always_exists, probe_preview, no_internal, ok64);
        assert_eq!(p.required_major, 25);
        assert_eq!(p.source, "system");
        assert_eq!(p.path.as_deref(), Some(J25_SYSTEM));
        assert_eq!(p.major, Some(25));
        // y avisa de que el 21 de Ajustes no se usa
        assert_eq!(p.settings_ignored_path.as_deref(), Some(J21_RUNTIME));
        assert_eq!(p.settings_ignored_major, Some(21));
    }

    #[test]
    fn preview_honours_a_valid_settings_choice() {
        let system = vec![J21_SYSTEM.to_string()];
        let p = describe_java_choice(21, Some(J25_SYSTEM), &system, always_exists, probe_preview, no_internal, ok64);
        assert_eq!(p.source, "settings");
        assert_eq!(p.path.as_deref(), Some(J25_SYSTEM));
        assert_eq!(p.major, Some(25));
        assert!(p.settings_ignored_path.is_none());
    }

    #[test]
    fn preview_without_settings_uses_the_system_java_21_for_classic_versions() {
        let system = vec![J17_SYSTEM.to_string(), J21_SYSTEM.to_string(), J25_SYSTEM.to_string()];
        let p = describe_java_choice(21, None, &system, always_exists, probe_preview, no_internal, ok64);
        assert_eq!((p.source.as_str(), p.path.as_deref(), p.major), ("system", Some(J21_SYSTEM), Some(21)));
        assert!(p.settings_ignored_path.is_none());
    }

    #[test]
    fn preview_falls_back_to_the_internal_java_then_to_pending() {
        let internal25 = |m: u32| if m == 25 { Some(r"C:\ethernal\runtime\java25\jdk-25.0.3+9\bin\java.exe".to_string()) } else { None };
        let p = describe_java_choice(25, None, &[], always_exists, probe_preview, internal25, ok64);
        assert_eq!((p.source.as_str(), p.major), ("internal", Some(25)));
        // sin nada en el equipo ni copiado: se instalará al jugar
        let q = describe_java_choice(25, None, &[], always_exists, probe_preview, no_internal, ok64);
        assert_eq!(q.source, "pending");
        assert!(q.path.is_none() && q.major.is_none());
        let r = describe_java_choice(21, None, &[], always_exists, probe_preview, no_internal, ok64);
        assert_eq!(r.source, "pending");
    }

    #[test]
    fn preview_java_25_is_never_satisfied_by_a_21_or_17() {
        let system = vec![J17_SYSTEM.to_string(), J21_SYSTEM.to_string()];
        let p = describe_java_choice(25, None, &system, always_exists, probe_preview, no_internal, ok64);
        assert_eq!(p.source, "pending", "para 26.x solo vale un Java 25 real");
    }

    #[test]
    fn preview_reports_unusable_settings_without_crashing() {
        let system = vec![J21_SYSTEM.to_string()];
        // ruta que no existe
        let gone = |_: &str| false;
        let p = describe_java_choice(21, Some(r"C:\borrado\java.exe"), &system, gone, probe_preview, no_internal, ok64);
        assert_eq!(p.source, "system");
        assert_eq!(p.settings_ignored_path.as_deref(), Some(r"C:\borrado\java.exe"));
        assert_eq!(p.settings_ignored_major, None);
        // de 32 bits: sirve por versión pero se descarta, como en el lanzamiento
        let no64 = |_: &str| false;
        let q = describe_java_choice(21, Some(J25_SYSTEM), &system, always_exists, probe_preview, no_internal, no64);
        assert_eq!(q.source, "system");
        assert_eq!(q.settings_ignored_major, Some(25));
    }

    // ---- argumentos de JVM de Mojang para 26.x ----

    #[test]
    fn mojang_args_only_for_java_25_and_up() {
        assert!(mojang_jvm_args_for_major(21).is_empty());
        assert!(mojang_jvm_args_for_major(17).is_empty());
        let a = mojang_jvm_args_for_major(25);
        assert_eq!(a.len(), 4);
        assert!(a.contains(&"-XX:StackShadowPages=32".to_string()));
        assert!(a.contains(&"--enable-native-access=ALL-UNNAMED".to_string()));
        // --add-exports va SEGUIDO de su valor
        let i = a.iter().position(|x| x == "--add-exports").unwrap();
        assert_eq!(a[i + 1], "java.base/jdk.internal.misc=ALL-UNNAMED");
        // una versión futura de Java sigue recibiéndolos
        assert_eq!(mojang_jvm_args_for_major(27), a);
    }

    #[test]
    fn jvm_args_contain_matches_option_and_its_value() {
        let args: Vec<String> = ["-Xmx4G", "--add-exports", "java.base/jdk.internal.misc=ALL-UNNAMED", "--enable-native-access=ALL-UNNAMED"]
            .iter().map(|s| s.to_string()).collect();
        assert!(jvm_args_contain(&args, "--enable-native-access=ALL-UNNAMED", None));
        assert!(jvm_args_contain(&args, "--add-exports", Some("java.base/jdk.internal.misc=ALL-UNNAMED")));
        // el mismo --add-exports pero con OTRO valor no cuenta como el de Mojang
        assert!(!jvm_args_contain(&args, "--add-exports", Some("java.base/sun.nio.ch=ALL-UNNAMED")));
        assert!(!jvm_args_contain(&args, "-XX:StackShadowPages=32", None));
        assert!(!jvm_args_contain(&[], "--add-exports", Some("x")));
    }

    // ---- Java elegido en Ajustes (evaluate_user_java) ----

    fn probe_table(path: &str) -> Option<u32> {
        match path {
            r"C:\jdk-25\bin\java.exe" => Some(25),
            r"C:\jdk-21\bin\java.exe" => Some(21),
            r"C:\jdk-17\bin\java.exe" => Some(17),
            r"C:\jre-1.8\bin\java.exe" => Some(8),
            "java" => Some(21),
            "/usr/lib/jvm/jdk-25/bin/java" => Some(25),
            _ => None,
        }
    }
    fn always_exists(_: &str) -> bool { true }

    #[test]
    fn user_java_not_set_when_missing_or_blank() {
        assert_eq!(evaluate_user_java(None, 21, always_exists, probe_table), UserJavaChoice::NotSet);
        assert_eq!(evaluate_user_java(Some(""), 21, always_exists, probe_table), UserJavaChoice::NotSet);
        assert_eq!(evaluate_user_java(Some("   "), 25, always_exists, probe_table), UserJavaChoice::NotSet);
    }

    #[test]
    fn user_java_25_is_honoured_for_26_x_and_also_for_21_versions() {
        let j25 = r"C:\jdk-25\bin\java.exe";
        assert_eq!(evaluate_user_java(Some(j25), 25, always_exists, probe_table), UserJavaChoice::Use(j25.to_string()));
        // un Java 25 corre sin problema un Minecraft que pide 21: manda lo que eligió el usuario
        assert_eq!(evaluate_user_java(Some(j25), 21, always_exists, probe_table), UserJavaChoice::Use(j25.to_string()));
    }

    #[test]
    fn user_java_too_old_is_rejected_with_a_reason() {
        // el caso real: 21 elegido para un 26.x
        match evaluate_user_java(Some(r"C:\jdk-21\bin\java.exe"), 25, always_exists, probe_table) {
            UserJavaChoice::Rejected(why) => {
                assert!(why.contains("Java 21"), "{}", why);
                assert!(why.contains("25"), "{}", why);
            }
            other => panic!("se esperaba Rejected, salió {:?}", other),
        }
        // 17 y 8 no sirven ni para las versiones de Java 21: se ignoran como hasta ahora
        for old in [r"C:\jdk-17\bin\java.exe", r"C:\jre-1.8\bin\java.exe"] {
            assert!(matches!(evaluate_user_java(Some(old), 21, always_exists, probe_table), UserJavaChoice::Rejected(_)), "{}", old);
        }
    }

    #[test]
    fn user_java_missing_file_or_unrunnable_is_rejected() {
        let gone = |_: &str| false;
        match evaluate_user_java(Some(r"C:\jdk-25\bin\java.exe"), 25, gone, probe_table) {
            UserJavaChoice::Rejected(why) => assert!(why.contains("no existe"), "{}", why),
            other => panic!("{:?}", other),
        }
        match evaluate_user_java(Some(r"C:\desconocido\java.exe"), 21, always_exists, probe_table) {
            UserJavaChoice::Rejected(why) => assert!(why.contains("no se pudo ejecutar"), "{}", why),
            other => panic!("{:?}", other),
        }
    }

    #[test]
    fn user_java_bare_java_command_skips_the_existence_check() {
        let gone = |_: &str| false;   // "java" no es un fichero: no debe consultarse
        assert_eq!(evaluate_user_java(Some("java"), 21, gone, probe_table), UserJavaChoice::Use("java".to_string()));
        assert!(matches!(evaluate_user_java(Some("java"), 25, gone, probe_table), UserJavaChoice::Rejected(_)));
    }

    #[test]
    fn user_java_works_with_unix_paths_and_trims_whitespace() {
        let p = "/usr/lib/jvm/jdk-25/bin/java";
        let padded = format!("  {} \t\n", p);
        assert_eq!(evaluate_user_java(Some(padded.as_str()), 25, always_exists, probe_table), UserJavaChoice::Use(p.to_string()));
    }

    // --- árbol temporal -----------------------------------------------------

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("eth-java-runtime-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn exe_name() -> &'static str {
        if cfg!(target_os = "windows") { "java.exe" } else { "java" }
    }

    /// JDK de mentira: bin/<java>, release, lib/modules y legal/ con algo dentro.
    fn fake_jdk(root: &Path, name: &str) -> PathBuf {
        let jdk = root.join(name);
        fs::create_dir_all(jdk.join("bin")).unwrap();
        fs::create_dir_all(jdk.join("lib")).unwrap();
        fs::create_dir_all(jdk.join("legal").join("java.base")).unwrap();
        fs::write(jdk.join("bin").join(exe_name()), name.as_bytes()).unwrap();
        fs::write(jdk.join("release"), format!("JAVA_VERSION=\"{}\"", name)).unwrap();
        fs::write(jdk.join("lib").join("modules"), b"modules").unwrap();
        fs::write(jdk.join("legal").join("java.base").join("LICENSE"), b"gpl").unwrap();
        jdk
    }

    fn names_in(dir: &Path) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        v.sort();
        v
    }

    // --- required_java_major -----------------------------------------------

    #[test]
    fn required_major_is_21_for_every_classic_version() {
        for v in ["1.20.1", "1.21.1", "1.21.11", "1.7.10"] {
            assert_eq!(required_java_major(v), 21, "versión {}", v);
        }
    }

    #[test]
    fn required_major_is_25_for_26_and_up() {
        for v in ["26.1", "26.3", "26.1.2", "27.0", "26.1-snapshot-1", "26", "26w14a"] {
            assert_eq!(required_java_major(v), 25, "versión {}", v);
        }
    }

    #[test]
    fn required_major_falls_back_to_21_on_garbage() {
        for v in ["", "abc", "25w14craftmine", "  ", "x26.1", "99999999999999"] {
            assert_eq!(required_java_major(v), 21, "versión {:?}", v);
        }
    }

    #[test]
    fn required_major_ignores_surrounding_whitespace() {
        assert_eq!(required_java_major(" 26.1 "), 25);
    }

    // --- parse_java_major --------------------------------------------------

    #[test]
    fn parses_modern_openjdk_output() {
        assert_eq!(parse_java_major("openjdk version \"25.0.3\" 2026-04-21 LTS"), Some(25));
        assert_eq!(parse_java_major("openjdk version \"21.0.9\""), Some(21));
        assert_eq!(parse_java_major("openjdk version \"21.0.9\" 2025-10-21 LTS"), Some(21));
        assert_eq!(parse_java_major("openjdk version \"17.0.14\" 2025-01-21"), Some(17));
    }

    #[test]
    fn parses_legacy_one_dot_x_scheme() {
        assert_eq!(parse_java_major("java version \"1.8.0_391\""), Some(8));
        assert_eq!(parse_java_major("java version \"1.7.0_80\""), Some(7));
    }

    #[test]
    fn parses_versions_without_dots_or_with_suffixes() {
        assert_eq!(parse_java_major("openjdk version \"25\" 2025-09-16 LTS"), Some(25));
        assert_eq!(parse_java_major("openjdk version \"26-ea\" 2026-03-17"), Some(26));
        assert_eq!(parse_java_major("openjdk version \"21.0.9+10-LTS\""), Some(21));
    }

    #[test]
    fn parses_full_multiline_java_version_output() {
        let out = "openjdk version \"25.0.3\" 2026-04-21 LTS\n\
                   OpenJDK Runtime Environment Temurin-25.0.3+9 (build 25.0.3+9-LTS)\n\
                   OpenJDK 64-Bit Server VM Temurin-25.0.3+9 (build 25.0.3+9-LTS, mixed mode, sharing)\n";
        assert_eq!(parse_java_major(out), Some(25));
    }

    #[test]
    fn parses_output_with_jvm_warnings_before_the_version_line() {
        let out = "Picked up JAVA_TOOL_OPTIONS: -Dfile.encoding=UTF-8\n\
                   OpenJDK 64-Bit Server VM warning: Option UseCompressedClassPointers was deprecated in version 25.0 and will likely be removed in a future release.\n\
                   openjdk version \"25.0.3\" 2026-04-21 LTS\n";
        assert_eq!(parse_java_major(out), Some(25));
    }

    #[test]
    fn parses_double_dash_version_format() {
        assert_eq!(parse_java_major("openjdk 25.0.3 2026-04-21 LTS\nOpenJDK Runtime Environment"), Some(25));
        assert_eq!(parse_java_major("java 21.0.9 2025-10-21 LTS"), Some(21));
    }

    #[test]
    fn rejects_garbage_output() {
        for out in [
            "",
            "texto basura",
            "version",
            "version \"\"",
            "version \"abc\"",
            "openjdk version \"1\"",
            "Error: no se pudo crear la Java Virtual Machine",
            "hello world 25",
        ] {
            assert_eq!(parse_java_major(out), None, "salida {:?}", out);
        }
    }

    // --- rutas del runtime --------------------------------------------------

    #[test]
    fn java21_runtime_path_is_unchanged() {
        // Los usuarios que ya tienen runtime/java21 poblado deben seguir usando
        // exactamente esta ruta.
        let base = Path::new("base").join(".ethernalclient");
        assert_eq!(runtime_dir_for(&base, 21), base.join("runtime").join("java21"));
        assert_eq!(runtime_dir_for(&base, 25), base.join("runtime").join("java25"));
    }

    #[test]
    fn ensure_java_21_keeps_using_the_legacy_major_constant() {
        assert_eq!(JAVA_MAJOR_LEGACY, 21);
        assert_eq!(JAVA_MAJOR_MODERN, 25);
    }

    // --- is_jdk_dir_for_major ----------------------------------------------

    #[test]
    fn jdk_dir_matches_only_its_own_major() {
        assert!(is_jdk_dir_for_major("jdk-25.0.3+9", 25));
        assert!(is_jdk_dir_for_major("jdk-21.0.9+10", 21));
        assert!(is_jdk_dir_for_major("jdk-21", 21));
        assert!(is_jdk_dir_for_major("JDK-25.0.3+9", 25));
        assert!(!is_jdk_dir_for_major("jdk-25.0.3+9", 21));
        assert!(!is_jdk_dir_for_major("jdk-21.0.9+10", 25));
        assert!(!is_jdk_dir_for_major("jdk-210.1", 21));
        assert!(!is_jdk_dir_for_major("jdk-2", 21));
        assert!(!is_jdk_dir_for_major("jre-21", 21));
        assert!(!is_jdk_dir_for_major("", 21));
    }

    // --- plan_bundled_install ----------------------------------------------

    #[test]
    fn plan_picks_only_the_requested_major_with_both_jdks() {
        let root = temp_dir("plan-both");
        fake_jdk(&root, "jdk-21.0.9+10");
        fake_jdk(&root, "jdk-25.0.3+9");

        assert_eq!(plan_bundled_install(&root, 21), BundledPlan::Dirs(vec![root.join("jdk-21.0.9+10")]));
        assert_eq!(plan_bundled_install(&root, 25), BundledPlan::Dirs(vec![root.join("jdk-25.0.3+9")]));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn plan_does_not_depend_on_creation_order() {
        // Orden normal
        let a = temp_dir("plan-order-a");
        fake_jdk(&a, "jdk-21.0.9+10");
        fake_jdk(&a, "jdk-25.0.3+9");
        // Orden inverso
        let b = temp_dir("plan-order-b");
        fake_jdk(&b, "jdk-25.0.3+9");
        fake_jdk(&b, "jdk-21.0.9+10");

        for (root, tag) in [(&a, "normal"), (&b, "inverso")] {
            assert_eq!(
                plan_bundled_install(root, 21),
                BundledPlan::Dirs(vec![root.join("jdk-21.0.9+10")]),
                "21 con orden {}", tag
            );
            assert_eq!(
                plan_bundled_install(root, 25),
                BundledPlan::Dirs(vec![root.join("jdk-25.0.3+9")]),
                "25 con orden {}", tag
            );
        }
        let _ = fs::remove_dir_all(&a);
        let _ = fs::remove_dir_all(&b);
    }

    #[test]
    fn plan_for_25_without_its_jdk_goes_to_download() {
        let root = temp_dir("plan-no25");
        fake_jdk(&root, "jdk-21.0.9+10");
        assert_eq!(plan_bundled_install(&root, 25), BundledPlan::NoBundle);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn plan_for_21_with_only_the_25_never_copies_the_25() {
        let root = temp_dir("plan-only25");
        fake_jdk(&root, "jdk-25.0.3+9");
        assert_eq!(plan_bundled_install(&root, 21), BundledPlan::NoBundle);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn plan_for_21_keeps_legacy_copy_all_when_layout_is_not_versioned() {
        let root = temp_dir("plan-legacy");
        // Layout antiguo: el JDK directamente en resources/java (sin jdk-N).
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("bin").join(exe_name()), b"x").unwrap();
        assert_eq!(plan_bundled_install(&root, 21), BundledPlan::LegacyAll);
        // Para 25 jamás se usa el copiar-todo.
        assert_eq!(plan_bundled_install(&root, 25), BundledPlan::NoBundle);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn plan_for_empty_or_missing_root_is_no_bundle() {
        let root = temp_dir("plan-empty");
        assert_eq!(plan_bundled_install(&root, 21), BundledPlan::NoBundle);
        assert_eq!(plan_bundled_install(&root.join("no-existe"), 21), BundledPlan::NoBundle);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn plan_ignores_plain_files_named_like_a_jdk() {
        let root = temp_dir("plan-file");
        fs::write(root.join("jdk-25.0.3+9"), b"no soy una carpeta").unwrap();
        fake_jdk(&root, "jdk-21.0.9+10");
        assert_eq!(plan_bundled_install(&root, 25), BundledPlan::NoBundle);
        let _ = fs::remove_dir_all(&root);
    }

    // --- install_bundled_plan: no se mezclan los JDK -----------------------

    #[test]
    fn install_copies_only_the_requested_jdk_and_never_mixes() {
        for reversed in [false, true] {
            let root = temp_dir(if reversed { "inst-rev-src" } else { "inst-src" });
            let base = temp_dir(if reversed { "inst-rev-base" } else { "inst-base" });
            let java_root = root.join("resources").join("java");
            fs::create_dir_all(&java_root).unwrap();
            if reversed {
                fake_jdk(&java_root, "jdk-25.0.3+9");
                fake_jdk(&java_root, "jdk-21.0.9+10");
            } else {
                fake_jdk(&java_root, "jdk-21.0.9+10");
                fake_jdk(&java_root, "jdk-25.0.3+9");
            }

            let rt21 = runtime_dir_for(&base, 21);
            let rt25 = runtime_dir_for(&base, 25);

            let exe21 = install_bundled_plan(&plan_bundled_install(&java_root, 21), &java_root, &rt21)
                .unwrap()
                .expect("debe encontrar el java 21");
            let exe25 = install_bundled_plan(&plan_bundled_install(&java_root, 25), &java_root, &rt25)
                .unwrap()
                .expect("debe encontrar el java 25");

            // Cada runtime solo contiene su JDK...
            assert_eq!(names_in(&rt21), vec!["jdk-21.0.9+10".to_string()], "reversed={}", reversed);
            assert_eq!(names_in(&rt25), vec!["jdk-25.0.3+9".to_string()], "reversed={}", reversed);
            // ...y el ejecutable devuelto es el suyo, en la misma ruta que usaba el launcher.
            assert_eq!(exe21, rt21.join("jdk-21.0.9+10").join("bin").join(exe_name()));
            assert_eq!(exe25, rt25.join("jdk-25.0.3+9").join("bin").join(exe_name()));
            assert_eq!(fs::read_to_string(&exe21).unwrap(), "jdk-21.0.9+10");
            assert_eq!(fs::read_to_string(&exe25).unwrap(), "jdk-25.0.3+9");
            // Se copió el JDK entero (no solo bin/).
            assert!(rt25.join("jdk-25.0.3+9").join("lib").join("modules").exists());
            assert!(rt25.join("jdk-25.0.3+9").join("legal").join("java.base").join("LICENSE").exists());

            let _ = fs::remove_dir_all(&root);
            let _ = fs::remove_dir_all(&base);
        }
    }

    #[test]
    fn find_java_in_sibling_runtimes_does_not_confuse_21_and_25() {
        let base = temp_dir("sibling");
        let rt21 = runtime_dir_for(&base, 21);
        let rt25 = runtime_dir_for(&base, 25);
        fake_jdk(&rt21, "jdk-21.0.9+10");
        fake_jdk(&rt25, "jdk-25.0.3+9");

        let found21 = find_java_in_dir(&rt21).unwrap();
        let found25 = find_java_in_dir(&rt25).unwrap();
        assert!(found21.to_string_lossy().contains("jdk-21"), "{:?}", found21);
        assert!(!found21.to_string_lossy().contains("jdk-25"), "{:?}", found21);
        assert!(found25.to_string_lossy().contains("jdk-25"), "{:?}", found25);
        assert!(!found25.to_string_lossy().contains("jdk-21"), "{:?}", found25);

        // Y el escaneo de runtime/ (como hace detect_java_installations) los ve a
        // los dos, pero pick_java_for_major elige el correcto en cualquier orden.
        let cands = vec![found21.to_string_lossy().to_string(), found25.to_string_lossy().to_string()];
        let reversed: Vec<String> = cands.iter().rev().cloned().collect();
        // Probe que lee la versión de la ruta, como si `java -version` la dijera.
        let probe = |p: &str| -> Option<u32> {
            if p.contains("jdk-25") { Some(25) } else if p.contains("jdk-21") { Some(21) } else { None }
        };
        for list in [&cands, &reversed] {
            assert_eq!(pick_java_for_major(list, 25, probe), Some(found25.to_string_lossy().to_string()));
            assert_eq!(pick_java_for_major(list, 21, probe), Some(found21.to_string_lossy().to_string()));
        }
        let _ = fs::remove_dir_all(&base);
    }

    // --- pick_java_for_major -----------------------------------------------

    #[test]
    fn pick_for_25_never_falls_back_to_21_or_17() {
        let cands: Vec<String> = vec![
            r"C:\jdk-17.0.14\\bin\\java.exe".into(),
            r"C:\jdk-21.0.9\\bin\\java.exe".into(),
            "java".into(),
        ];
        let probe = |p: &str| -> Option<u32> {
            if p.contains("jdk-17") { Some(17) } else if p.contains("jdk-21") { Some(21) } else { Some(21) }
        };
        assert_eq!(pick_java_for_major(&cands, 25, probe), None);
        assert_eq!(pick_java_for_major(&[], 25, probe), None);
    }

    #[test]
    fn pick_ignores_java_that_does_not_report_a_version() {
        let cands: Vec<String> = vec!["roto".into(), "bueno".into()];
        let probe = |p: &str| -> Option<u32> { if p == "bueno" { Some(25) } else { None } };
        assert_eq!(pick_java_for_major(&cands, 25, probe), Some("bueno".to_string()));
    }

    #[test]
    fn pick_requires_an_exact_major_not_a_newer_one() {
        let cands: Vec<String> = vec!["jdk26".into()];
        assert_eq!(pick_java_for_major(&cands, 25, |_| Some(26)), None);
    }

    // --- "ya instalado": no hay que recopiar el JDK en cada lanzamiento -----

    /// Instala el JDK empaquetado `jdk_name` como lo hace ensure_java y devuelve
    /// (carpeta temporal raíz, java_root, runtime_dir).
    fn bundled_setup(tag: &str, jdk_name: &str, major: u32) -> (PathBuf, PathBuf, PathBuf) {
        let src = temp_dir(&format!("{}-src", tag));
        let base = temp_dir(&format!("{}-base", tag));
        let java_root = src.join("resources").join("java");
        fs::create_dir_all(&java_root).unwrap();
        fake_jdk(&java_root, jdk_name);
        let rt = runtime_dir_for(&base, major);
        (src, java_root, rt)
    }

    fn cleanup(paths: &[&Path]) {
        for p in paths {
            let _ = fs::remove_dir_all(p);
        }
    }

    /// Nombres que quedan en la carpeta de trabajo de las instalaciones.
    fn leftovers(runtime_dir: &Path) -> Vec<String> {
        let root = staging_root(runtime_dir);
        if root.exists() { names_in(&root) } else { Vec::new() }
    }

    /// Tras una instalación: dentro de runtime/ solo está el runtime y en la
    /// carpeta de trabajo no queda nada.
    fn assert_no_leftovers(rt: &Path) {
        let name = rt.file_name().unwrap().to_string_lossy().to_string();
        assert_eq!(names_in(rt.parent().unwrap()), vec![name], "runtime/ solo debe contener el runtime");
        assert_eq!(leftovers(rt), Vec::<String>::new(), "sin restos en la carpeta de trabajo");
    }

    #[test]
    fn staging_lives_outside_the_scanned_runtime_dir() {
        // config::detect_java_installations escanea runtime/*: un JDK a medias o
        // el runtime apartado allí dentro se vería como un Java candidato.
        let base = Path::new("base").join(".ethernalclient");
        let rt = runtime_dir_for(&base, 21);
        let tmp = unique_staging_dir(&rt, "tmp");
        let old = unique_staging_dir(&rt, "old");
        assert!(!tmp.starts_with(rt.parent().unwrap()), "{:?}", tmp);
        assert!(!old.starts_with(rt.parent().unwrap()), "{:?}", old);
        assert_eq!(tmp.parent().unwrap(), base.join("runtime-staging"));
        assert_ne!(tmp, old);
        assert_ne!(tmp, unique_staging_dir(&rt, "tmp"), "cada llamada tiene su carpeta");
    }

    #[test]
    fn already_installed_check_recognizes_the_bundled_nested_layout() {
        // Regresión: expected_java_exe() miraba runtime/javaN/bin/java, pero la
        // instalación empaquetada deja runtime/javaN/jdk-X/bin/java => nunca
        // acertaba y cada lanzamiento borraba y recopiaba 300 MB.
        for (jdk, major) in [("jdk-21.0.9+10", 21u32), ("jdk-25.0.3+9", 25u32)] {
            let (src, java_root, rt) = bundled_setup("inst-nested", jdk, major);
            let exe = install_bundled_plan(&plan_bundled_install(&java_root, major), &java_root, &rt)
                .unwrap()
                .unwrap();
            assert_eq!(installed_java_exe(&rt, major), Some(exe), "major {}", major);
            // El runtime de un major jamás vale como el del otro.
            let other = if major == 21 { 25 } else { 21 };
            assert_eq!(installed_java_exe(&rt, other), None, "major {} no debe valer como {}", major, other);
            cleanup(&[&src, rt.parent().unwrap().parent().unwrap()]);
        }
    }

    #[test]
    fn already_installed_check_recognizes_the_adoptium_download_layout() {
        // runtime/java25/bin/java + release (lo que deja la descarga de Adoptium).
        let base = temp_dir("inst-direct");
        let rt = runtime_dir_for(&base, 25);
        fs::create_dir_all(rt.join("bin")).unwrap();
        fs::create_dir_all(rt.join("lib")).unwrap();
        fs::write(rt.join("bin").join(exe_name()), b"x").unwrap();
        fs::write(rt.join("lib").join("modules"), b"m").unwrap();
        fs::write(rt.join("release"), "JAVA_VERSION=\"25.0.3\"\nJAVA_VERSION_DATE=\"2026-04-21\"\n").unwrap();
        assert_eq!(installed_java_exe(&rt, 25), Some(rt.join("bin").join(exe_name())));
        assert_eq!(installed_java_exe(&rt, 21), None);
        cleanup(&[&base]);
    }

    #[test]
    fn already_installed_check_keeps_accepting_old_java21_runtimes_without_evidence() {
        // Runtime antiguo de Java 21 sin `release` ni carpeta jdk-N: se acepta
        // como siempre. Para 25 sin evidencia NO.
        let base = temp_dir("inst-legacy");
        let rt21 = runtime_dir_for(&base, 21);
        let rt25 = runtime_dir_for(&base, 25);
        for rt in [&rt21, &rt25] {
            fs::create_dir_all(rt.join("bin")).unwrap();
            fs::create_dir_all(rt.join("lib")).unwrap();
            fs::write(rt.join("bin").join(exe_name()), b"x").unwrap();
            fs::write(rt.join("lib").join("modules"), b"m").unwrap();
        }
        assert!(installed_java_exe(&rt21, 21).is_some());
        assert!(installed_java_exe(&rt25, 25).is_none());
        cleanup(&[&base]);
    }

    #[test]
    fn already_installed_check_rejects_a_half_copied_jdk() {
        // Copia interrumpida: bin/java existe pero no lib/modules.
        let (src, java_root, rt) = bundled_setup("inst-half", "jdk-21.0.9+10", 21);
        install_bundled_plan(&plan_bundled_install(&java_root, 21), &java_root, &rt).unwrap().unwrap();
        assert!(installed_java_exe(&rt, 21).is_some());
        fs::remove_file(rt.join("jdk-21.0.9+10").join("lib").join("modules")).unwrap();
        assert_eq!(installed_java_exe(&rt, 21), None);
        cleanup(&[&src, rt.parent().unwrap().parent().unwrap()]);
    }

    #[test]
    fn already_installed_check_handles_missing_or_empty_runtime() {
        let base = temp_dir("inst-none");
        assert_eq!(installed_java_exe(&runtime_dir_for(&base, 21), 21), None);
        let rt = runtime_dir_for(&base, 25);
        fs::create_dir_all(&rt).unwrap();
        assert_eq!(installed_java_exe(&rt, 25), None);
        cleanup(&[&base]);
    }

    #[test]
    fn already_installed_check_understands_the_macos_bundle_layout() {
        let base = temp_dir("inst-mac");
        let rt = runtime_dir_for(&base, 25);
        let home = rt.join("jdk-25.0.3+9").join("Contents").join("Home");
        fs::create_dir_all(home.join("bin")).unwrap();
        fs::create_dir_all(home.join("lib")).unwrap();
        fs::write(home.join("bin").join(exe_name()), b"x").unwrap();
        fs::write(home.join("lib").join("modules"), b"m").unwrap();
        fs::write(home.join("release"), "JAVA_VERSION=\"25.0.3\"\n").unwrap();
        assert_eq!(installed_java_exe(&rt, 25), Some(home.join("bin").join(exe_name())));
        assert_eq!(installed_java_exe(&rt, 21), None);
        cleanup(&[&base]);
    }

    #[test]
    fn release_file_wins_over_the_folder_name() {
        let base = temp_dir("inst-release");
        let rt = runtime_dir_for(&base, 25);
        // Carpeta "jdk-25..." pero el release dice 21: manda el release.
        let jdk = fake_jdk(&rt, "jdk-25.0.3+9");
        fs::write(jdk.join("release"), "JAVA_VERSION=\"21.0.9\"\n").unwrap();
        assert_eq!(installed_java_exe(&rt, 25), None);
        assert!(installed_java_exe(&rt, 21).is_some());
        cleanup(&[&base]);
    }

    #[test]
    fn release_major_parses_only_java_version() {
        let dir = temp_dir("release-parse");
        fs::write(dir.join("release"), "IMPLEMENTOR=\"Eclipse Adoptium\"\nJAVA_VERSION_DATE=\"2026-04-21\"\nJAVA_VERSION=\"25.0.3\"\n").unwrap();
        assert_eq!(read_release_major(&dir), Some(25));
        fs::write(dir.join("release"), "JAVA_VERSION_DATE=\"2026-04-21\"\n").unwrap();
        assert_eq!(read_release_major(&dir), None);
        fs::write(dir.join("release"), "JAVA_VERSION=\"1.8.0_391\"\n").unwrap();
        assert_eq!(read_release_major(&dir), Some(8));
        fs::write(dir.join("release"), "JAVA_VERSION=\"basura\"\n").unwrap();
        assert_eq!(read_release_major(&dir), None);
        assert_eq!(read_release_major(&dir.join("no-existe")), None);
        cleanup(&[&dir]);
    }

    #[test]
    fn second_ensure_reuses_the_runtime_without_touching_it() {
        for (jdk, major) in [("jdk-21.0.9+10", 21u32), ("jdk-25.0.3+9", 25u32)] {
            let (src, java_root, rt) = bundled_setup("reuse", jdk, major);
            let mut installs = 0;
            let first = reuse_or_install_bundled(&java_root, &rt, major, || installs += 1).unwrap().unwrap();
            assert_eq!(installs, 1);
            assert_eq!(first, rt.join(jdk).join("bin").join(exe_name()));

            // Marca dentro del runtime: si se borrara y recopiara, desaparece.
            let sentinel = rt.join(jdk).join("sentinel.txt");
            fs::write(&sentinel, b"no me toques").unwrap();

            for _ in 0..3 {
                let again = reuse_or_install_bundled(&java_root, &rt, major, || installs += 1).unwrap().unwrap();
                assert_eq!(again, first);
            }
            assert_eq!(installs, 1, "no debe reinstalar un runtime válido");
            assert!(sentinel.exists(), "no debe borrar ni recopiar un runtime válido");
            cleanup(&[&src, rt.parent().unwrap().parent().unwrap()]);
        }
    }

    #[test]
    fn reuse_works_even_if_the_bundled_jdk_is_gone() {
        // Ya instalado y sin resources (p. ej. ejecutando desde otra ruta): no hace falta el bundle.
        let (src, java_root, rt) = bundled_setup("reuse-nobundle", "jdk-25.0.3+9", 25);
        let first = reuse_or_install_bundled(&java_root, &rt, 25, || {}).unwrap().unwrap();
        fs::remove_dir_all(&java_root).unwrap();
        let again = reuse_or_install_bundled(&java_root, &rt, 25, || panic!("no debe instalar")).unwrap().unwrap();
        assert_eq!(first, again);
        cleanup(&[&src, rt.parent().unwrap().parent().unwrap()]);
    }

    #[test]
    fn no_bundle_returns_none_so_the_caller_downloads() {
        let (src, java_root, rt) = bundled_setup("nobundle", "jdk-21.0.9+10", 25);
        // Hay un JDK 21 empaquetado pero se pide el 25: ni se copia el 21 ni se instala nada.
        assert_eq!(reuse_or_install_bundled(&java_root, &rt, 25, || panic!("no debe instalar")).unwrap(), None);
        assert!(!rt.exists());
        cleanup(&[&src, rt.parent().unwrap().parent().unwrap()]);
    }

    #[cfg(windows)]
    #[test]
    fn runtime_in_use_is_returned_not_reinstalled() {
        // Regresión: con una JVM corriendo desde runtime/javaN (java.exe
        // bloqueado), la 2.ª llamada hacía remove_dir_all + copia, fallaba con
        // "os error 32" y caía a la descarga de Adoptium.
        use std::os::windows::fs::OpenOptionsExt;
        for (jdk, major) in [("jdk-21.0.9+10", 21u32), ("jdk-25.0.3+9", 25u32)] {
            let (src, java_root, rt) = bundled_setup("inuse", jdk, major);
            let exe = reuse_or_install_bundled(&java_root, &rt, major, || {}).unwrap().unwrap();

            let _jvm = fs::OpenOptions::new().read(true).share_mode(0).open(&exe).unwrap();
            let mut installs = 0;
            let again = reuse_or_install_bundled(&java_root, &rt, major, || installs += 1);
            assert_eq!(again, Ok(Some(exe.clone())), "major {}", major);
            assert_eq!(installs, 0);
            assert!(rt.join(jdk).join("lib").join("modules").exists());
            assert!(rt.join(jdk).join("legal").join("java.base").join("LICENSE").exists());
            drop(_jvm);
            cleanup(&[&src, rt.parent().unwrap().parent().unwrap()]);
        }
    }

    #[cfg(windows)]
    #[test]
    fn broken_runtime_in_use_fails_cleanly_and_leaves_no_leftovers() {
        // Runtime que NO es válido (sin lib/modules) y con un fichero en uso: no
        // se puede reemplazar. Debe devolver un error claro (no panic), no dejar
        // carpetas temporales y no perder lo que había.
        use std::os::windows::fs::OpenOptionsExt;
        let (src, java_root, rt) = bundled_setup("inuse-broken", "jdk-21.0.9+10", 21);
        let broken = fake_jdk(&rt, "jdk-21.0.9+10");
        fs::remove_file(broken.join("lib").join("modules")).unwrap();
        let locked = broken.join("bin").join(exe_name());
        let _jvm = fs::OpenOptions::new().read(true).share_mode(0).open(&locked).unwrap();

        let r = reuse_or_install_bundled(&java_root, &rt, 21, || {});
        println!("resultado con runtime roto en uso: {:?}", r);
        match r {
            Err(_) => {
                assert!(locked.exists(), "el fichero en uso no se pierde");
                assert_no_leftovers(&rt);
            }
            Ok(Some(exe)) => {
                // Windows dejó apartar la carpeta: el resultado debe ser un JDK completo.
                assert!(is_installed_jdk_for_major(&rt, &exe, 21));
            }
            Ok(None) => panic!("había bundle: no puede ser Ok(None)"),
        }
        drop(_jvm);
        cleanup(&[&src, rt.parent().unwrap().parent().unwrap()]);
    }

    #[test]
    fn failed_copy_keeps_the_previous_runtime_and_removes_the_staging_dir() {
        // Disco lleno / fichero ilegible a mitad de copia: el runtime anterior
        // queda tal cual y no sobra la carpeta temporal.
        let base = temp_dir("failcopy");
        let java_root = base.join("resources").join("java");
        fs::create_dir_all(&java_root).unwrap();
        let rt = runtime_dir_for(&base, 21);
        fs::create_dir_all(&rt).unwrap();
        fs::write(rt.join("previo.txt"), b"anterior").unwrap();

        // El plan apunta a un JDK que no se puede leer: la copia falla tras crear el temporal.
        let plan = BundledPlan::Dirs(vec![java_root.join("jdk-21.0.9+10")]);
        let r = install_bundled_plan(&plan, &java_root, &rt);
        assert!(r.is_err(), "{:?}", r);
        assert_eq!(fs::read_to_string(rt.join("previo.txt")).unwrap(), "anterior");
        assert_no_leftovers(&rt);
        cleanup(&[&base]);
    }

    #[test]
    fn install_replaces_a_broken_runtime_atomically() {
        // Runtime a medias (sin lib/modules) => se reemplaza por la copia completa.
        let (src, java_root, rt) = bundled_setup("replace", "jdk-21.0.9+10", 21);
        let broken = fake_jdk(&rt, "jdk-21.0.9+10");
        fs::remove_file(broken.join("lib").join("modules")).unwrap();
        fs::write(rt.join("resto-viejo.txt"), b"x").unwrap();
        assert!(installed_java_exe(&rt, 21).is_none());

        let exe = reuse_or_install_bundled(&java_root, &rt, 21, || {}).unwrap().unwrap();
        assert!(is_installed_jdk_for_major(&rt, &exe, 21));
        assert!(!rt.join("resto-viejo.txt").exists(), "el runtime viejo se sustituye entero");
        assert_no_leftovers(&rt);
        cleanup(&[&src, rt.parent().unwrap().parent().unwrap()]);
    }

    #[test]
    fn replace_dir_restores_the_target_when_the_swap_fails() {
        let base = temp_dir("replace-dir");
        let target = runtime_dir_for(&base, 21);
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("a.txt"), b"a").unwrap();
        // El staging no existe: el segundo rename falla y el target debe volver.
        let r = replace_dir(&unique_staging_dir(&target, "tmp"), &target);
        assert!(r.is_err());
        assert_eq!(fs::read_to_string(target.join("a.txt")).unwrap(), "a");
        assert_no_leftovers(&target);
        cleanup(&[&base]);
    }

    #[test]
    fn cleanup_leftovers_removes_only_this_runtimes_temp_dirs() {
        let base = temp_dir("leftovers");
        let rt21 = runtime_dir_for(&base, 21);
        let rt25 = runtime_dir_for(&base, 25);
        let work = staging_root(&rt21);
        fs::create_dir_all(&rt21).unwrap();
        fs::create_dir_all(&rt25).unwrap();
        for d in ["java21.tmp-111-0", "java21.old-111-1", "java25.tmp-111-2", "java210.tmp-1-1", "otra-cosa"] {
            fs::create_dir_all(work.join(d)).unwrap();
            fs::write(work.join(d).join("x"), b"x").unwrap();
        }
        // Con la edad mínima real (1 h) no se borra nada reciente.
        cleanup_leftovers(&rt21, LEFTOVER_MIN_AGE);
        assert_eq!(names_in(&work).len(), 5);
        // Con edad 0 se borran solo los restos de java21 (ni java25, ni java210, ni ajenos).
        cleanup_leftovers(&rt21, Duration::ZERO);
        assert_eq!(
            names_in(&work),
            vec!["java210.tmp-1-1".to_string(), "java25.tmp-111-2".to_string(), "otra-cosa".to_string()]
        );
        // Los runtimes en sí nunca se tocan.
        assert!(rt21.exists() && rt25.exists());
        cleanup(&[&base]);
    }

    #[test]
    fn leftovers_from_a_crashed_install_are_cleaned_on_the_next_call() {
        // Aunque el runtime ya sea válido (camino rápido), los restos viejos se limpian.
        let (src, java_root, rt) = bundled_setup("crashed", "jdk-21.0.9+10", 21);
        reuse_or_install_bundled(&java_root, &rt, 21, || {}).unwrap().unwrap();
        let stale = staging_root(&rt).join("java21.tmp-999999-0");
        fs::create_dir_all(stale.join("jdk-21.0.9+10").join("bin")).unwrap();
        fs::write(stale.join("jdk-21.0.9+10").join("bin").join(exe_name()), b"a medias").unwrap();
        // Recién creado: no se toca (podría ser la instalación de otro proceso).
        reuse_or_install_bundled(&java_root, &rt, 21, || {}).unwrap().unwrap();
        assert!(stale.exists());
        // Pasada la edad mínima se limpia.
        cleanup_leftovers(&rt, Duration::ZERO);
        assert!(!stale.exists());
        assert!(installed_java_exe(&rt, 21).is_some());
        cleanup(&[&src, rt.parent().unwrap().parent().unwrap()]);
    }

    #[test]
    fn concurrent_callers_under_the_install_lock_install_exactly_once() {
        // Mismo patrón que ensure_java: candado global + reuse_or_install_bundled.
        // Sin candado, dos hilos copiaban a la vez sobre el mismo runtime.
        let (src, java_root, rt) = bundled_setup("concurrent", "jdk-25.0.3+9", 25);
        let installs = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let mut handles = Vec::new();
        for _ in 0..8 {
            let (java_root, rt, installs) = (java_root.clone(), rt.clone(), installs.clone());
            handles.push(std::thread::spawn(move || {
                let _guard = JAVA_INSTALL_LOCK.blocking_lock();
                reuse_or_install_bundled(&java_root, &rt, 25, || {
                    installs.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                })
            }));
        }
        let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap().unwrap().unwrap()).collect();
        assert_eq!(installs.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert!(results.iter().all(|r| *r == results[0]));
        assert_no_leftovers(&rt);
        cleanup(&[&src, rt.parent().unwrap().parent().unwrap()]);
    }

    // --- JDK reales de esta máquina (se saltan si no están) ----------------

    #[cfg(windows)]
    #[test]
    fn probe_reads_the_real_major_of_local_jdks_when_present() {
        let root = Path::new(r"C:\Program Files\Eclipse Adoptium");
        let cases = [
            ("jdk-17.0.14.7-hotspot", 17),
            ("jdk-21.0.9.10-hotspot", 21),
            ("jdk-25.0.3.9-hotspot", 25),
        ];
        for (dir, major) in cases {
            let exe = root.join(dir).join("bin").join("java.exe");
            if !exe.exists() {
                eprintln!("(se salta: no existe {})", exe.display());
                continue;
            }
            assert_eq!(probe_java_major(&exe.to_string_lossy()), Some(major), "{}", dir);
        }
    }

    #[cfg(windows)]
    #[test]
    fn already_installed_check_agrees_with_the_real_jdks_when_present() {
        // Solo lectura: el chequeo barato (release + lib/modules) debe coincidir
        // con lo que dice `java -version` en JDK de verdad.
        let root = Path::new(r"C:\Program Files\Eclipse Adoptium");
        let cases = [
            ("jdk-17.0.14.7-hotspot", 17u32),
            ("jdk-21.0.9.10-hotspot", 21),
            ("jdk-25.0.3.9-hotspot", 25),
        ];
        for (dir, major) in cases {
            let home = root.join(dir);
            if !home.join("bin").join("java.exe").exists() {
                eprintln!("(se salta: no existe {})", home.display());
                continue;
            }
            for asked in [17u32, 21, 25] {
                let found = installed_java_exe(&home, asked);
                assert_eq!(found.is_some(), asked == major, "{} pedido como Java {}", dir, asked);
            }
        }

        // Y el runtime real del launcher en esta máquina (layout jdk-21.0.9+10 anidado).
        if let Some(appdata) = std::env::var_os("APPDATA") {
            let rt21 = Path::new(&appdata).join(".ethernalclient").join("runtime").join("java21");
            if rt21.exists() {
                let exe = installed_java_exe(&rt21, 21).expect("el runtime real de Java 21 debe contar como instalado");
                assert!(exe.to_string_lossy().contains("jdk-21"), "{:?}", exe);
                assert_eq!(installed_java_exe(&rt21, 25), None);
            }
        }
    }
}
