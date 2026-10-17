//! Spawn del proceso de Bigotes Anticheat (C++) antes del launch de Java.
//!
//! Bigotes Anticheat (bigotes_anticheat[.exe]) corre paralelo a la JVM durante la
//! sesión de juego. Hace el handshake con el server, baja el bundle de mods
//! cifrado a su propia RAM, y expone un canal local del que el Fabric Loader
//! fork lee los mods al iniciar Minecraft: un Named Pipe en Windows y un socket
//! Unix en Linux y macOS.
//!
//! Flow:
//!   1. Windows: generar `pipe_name` random (32 hex chars). Linux/macOS: elegir la
//!      RUTA ABSOLUTA de un socket nuevo en un directorio privado 0700
//!      (ver `bigotes_sock`); esa ruta hace de `pipe_name`.
//!   2. Localizar el binario del anti-cheat (resource bundle / dev override).
//!   3. Spawn con `--full --pipe-name <name> --mojang-bearer <token> --instance-id <id>`.
//!   4. Leer su stdout hasta ver `BIGOTES_READY pipe=…` (se acepta también
//!      el histórico `GUARDIAN_READY`). Timeout 90s.
//!   5. Retornar `BigotesHandle` cuyo `Drop` mata el proceso (best-effort).
//!
//! Si CUALQUIER paso falla → retorna `None` y el launcher cae al flow legacy
//! (mods embebidos en el fabric-loader jar). Compat 100% con builds viejos.

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

pub struct BigotesHandle {
    /// Process del anti-cheat. `wait()` o `kill()` se hace en `Drop`.
    child: Option<Child>,
    /// Valor de `ETH_PIPE`: el launcher lo pasa al spawn de Java como env var y el loader fork lo lee en su
    /// `EthernalModsFinder`. En Windows es el nombre del pipe sin prefijo; en Linux y macOS es la RUTA ABSOLUTA del
    /// socket Unix (empieza por `/`, y así distingue el cliente Java un caso del otro).
    pub pipe_name: String,
    /// Linux/macOS: el fichero del socket. El Bigotes muere con `kill` y no puede borrarlo él.
    #[cfg(unix)]
    socket_path: Option<PathBuf>,
}

impl BigotesHandle {
    pub fn pipe_name(&self) -> &str { &self.pipe_name }
}

impl Drop for BigotesHandle {
    fn drop(&mut self) {
        if let Some(mut c) = self.child.take() {
            let pid = c.id();
            // SIGTERM equivalente en Windows: TerminateProcess. En Unix kill().
            let _ = c.kill();
            let _ = c.wait();
            println!("[bigotes] proceso pid={} terminado", pid);
        }
        #[cfg(unix)]
        if let Some(p) = self.socket_path.take() {
            crate::bigotes_sock::remove_socket(&p);
        }
    }
}

/// Genera 32 chars hex random como nombre del pipe (Windows; en Unix se usa la ruta de un socket, ver `bigotes_sock`).
#[cfg(not(unix))]
fn random_pipe_name() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    use std::hash::Hasher;
    h.write_u128(now.as_nanos());
    h.write_u32(std::process::id());
    h.write_u128(std::ptr::addr_of!(now) as u128);
    let a = h.finish();
    h.write_u64(a.wrapping_mul(0xdeadbeefcafebabeu64));
    let b = h.finish();
    format!("eth_{:016x}{:016x}", a, b)
}

/// Resuelve el path del binario del anti-cheat. Orden:
///   1. ETH_GUARDIAN_PATH env (override dev)
///   2. Resource bundle de Tauri (`resource_dir/<nombre>`)
///   3. Junto al .exe del launcher (instalación manual)
///
/// Acepta AMBOS nombres del binario: el del rebrand (`bigotes_anticheat`, que es
/// el que produce CMake y empaqueta el CI hoy) y el histórico
/// (`ethernal_guardian`), por si queda un build local viejo. Buscar solo uno de
/// los dos fue lo que rompió el rebrand anterior: `locate` devolvía None → el
/// anti-cheat nunca arrancaba → el launcher caía al fallback de hornear los mods
/// PLANOS en `resources/` del loader jar (inseguro y de 414 MB).
pub(crate) fn locate_bigotes_binary(resource_dir: Option<&PathBuf>) -> Option<PathBuf> {
    if let Ok(p) = std::env::var("ETH_BIGOTES_PATH").or_else(|_| std::env::var("ETH_GUARDIAN_PATH")) {
        let pb = PathBuf::from(p);
        if pb.is_file() {
            println!("[bigotes] usando override de path: {}", pb.display());
            return Some(pb);
        }
    }

    // Preferimos el nombre del rebrand; caemos al histórico (el binario actual).
    let exe_names: &[&str] = if cfg!(target_os = "windows") {
        &["bigotes_anticheat.exe", "ethernal_guardian.exe"]
    } else {
        &["bigotes_anticheat", "ethernal_guardian"]
    };

    if let Some(rd) = resource_dir {
        // En `tauri build` los `resources/` quedan flat en el resource_dir
        // (junto al .exe), pero en `tauri dev` Tauri NO los copia — quedan
        // en `src-tauri/resources/bigotes/...`. Como hack para dev, también
        // buscamos `resources/bigotes/...` dentro del resource_dir.
        // Se prueban los subdirectorios con el nombre NUEVO y el histórico: el
        // rebrand movió `resources/guardian/` a `resources/bigotes/`, y una
        // instalación previa (o un build local sin regenerar) todavía tiene el
        // viejo. Buscar solo uno de los dos es exactamente lo que rompió el
        // rebrand anterior.
        let dirs: [PathBuf; 6] = [
            rd.clone(),
            rd.join("bigotes"),
            rd.join("guardian"),
            rd.join("resources").join("bigotes"),
            rd.join("resources").join("guardian"),
            rd.join("resources"),
        ];
        for d in &dirs {
            for name in exe_names {
                let c = d.join(name);
                if c.is_file() { return Some(c); }
            }
        }
    }

    if let Ok(self_exe) = std::env::current_exe() {
        if let Some(parent) = self_exe.parent() {
            // Fallback: junto al .exe del launcher, +/- subfolder bigotes/ (o el
            // histórico guardian/).
            for d in [parent.to_path_buf(), parent.join("bigotes"), parent.join("guardian")] {
                for name in exe_names {
                    let c = d.join(name);
                    if c.is_file() { return Some(c); }
                }
            }
            // Y el path típico de `tauri dev`: src-tauri/resources/bigotes/.
            // En dev el .exe vive en `src-tauri/target/debug/`, así que subimos
            // 2 niveles y bajamos a `resources/bigotes/`.
            if let Some(target_dir) = parent.parent() {
                if let Some(src_tauri) = target_dir.parent() {
                    for sub in ["bigotes", "guardian"] {
                        let base = src_tauri.join("resources").join(sub);
                        for name in exe_names {
                            let c = base.join(name);
                            if c.is_file() { return Some(c); }
                        }
                    }
                }
            }
        }
    }

    println!("[bigotes] ningún candidate encontrado (busqué: {:?})", exe_names);
    None
}

/// Resuelve el path del jar del agente in-JVM (bigotes-agent.jar).
/// Vive junto al binario del anti-cheat en `resources/bigotes/`. Se inyecta con
/// `-javaagent:` en los args de la JVM del juego: corre DENTRO del proceso de
/// Minecraft y detecta cheats inyectados nativamente (DoomsDay & co.) que el
/// Bigotes Anticheat (C++) no puede ver desde fuera. Mismo orden de búsqueda que el binario.
pub fn locate_bigotes_agent(resource_dir: Option<&PathBuf>) -> Option<PathBuf> {
    // Nombre nuevo primero, histórico después — igual que con el binario, para
    // que una instalación previa o un build local sin regenerar siga arrancando.
    const JARS: [&str; 2] = ["bigotes-agent.jar", "guardian-agent.jar"];
    const SUBDIRS: [&str; 2] = ["bigotes", "guardian"];

    if let Ok(p) = std::env::var("ETH_BIGOTES_AGENT_PATH").or_else(|_| std::env::var("ETH_GUARDIAN_AGENT_PATH")) {
        let pb = PathBuf::from(p);
        if pb.is_file() { return Some(pb); }
    }

    if let Some(rd) = resource_dir {
        for jar in JARS {
            if rd.join(jar).is_file() { return Some(rd.join(jar)); }
            if rd.join("resources").join(jar).is_file() { return Some(rd.join("resources").join(jar)); }
            for sub in SUBDIRS {
                let a = rd.join(sub).join(jar);
                if a.is_file() { return Some(a); }
                let b = rd.join("resources").join(sub).join(jar);
                if b.is_file() { return Some(b); }
            }
        }
    }

    if let Ok(self_exe) = std::env::current_exe() {
        if let Some(parent) = self_exe.parent() {
            for jar in JARS {
                if parent.join(jar).is_file() { return Some(parent.join(jar)); }
                for sub in SUBDIRS {
                    let c = parent.join(sub).join(jar);
                    if c.is_file() { return Some(c); }
                }
            }
            // tauri dev: src-tauri/target/debug/ → src-tauri/resources/bigotes/
            if let Some(target_dir) = parent.parent() {
                if let Some(src_tauri) = target_dir.parent() {
                    for sub in SUBDIRS {
                        for jar in JARS {
                            let c = src_tauri.join("resources").join(sub).join(jar);
                            if c.is_file() { return Some(c); }
                        }
                    }
                }
            }
        }
    }

    None
}

pub struct SpawnOptions<'a> {
    /// Si está, recibe los cambios de fase y el avance de la descarga del bundle (ya espaciados: una fase cada vez que cambia
    /// y el progreso cada 2 %) para mostrarlos en la pantalla de carga. Se llama desde el hilo que espera.
    pub on_status: Option<&'a dyn Fn(&crate::bigotes_wait::BigotesEvent)>,
    pub mojang_bearer: &'a str,
    pub instance_id: &'a str,
    pub api_base_url: Option<&'a str>,
    pub resource_dir: Option<PathBuf>,
}

/// Spawn del anti-cheat + handshake + pipe abierto. Retorna `None` con log si
/// algo falla (sin entorpecer el launch — caemos a flow legacy).
pub fn try_spawn_bigotes(opts: SpawnOptions) -> Option<BigotesHandle> {
    crate::linux_debug::log(&format!("[bigotes] try_spawn instance={}", opts.instance_id));
    if opts.mojang_bearer.trim().is_empty() {
        println!("[bigotes] mojang bearer vacío, skip");
        crate::linux_debug::log("[bigotes] skip — bearer vacío");
        return None;
    }
    if opts.instance_id.trim().is_empty() {
        println!("[bigotes] instance_id vacío, skip");
        crate::linux_debug::log("[bigotes] skip — instance_id vacío");
        return None;
    }

    // ID para escribir diagnósticos al launch_terminal.log de la instancia, que
    // el user SÍ puede compartir. En Windows println! va a stdout (se pierde) y
    // linux_debug::log es no-op → sin esto, el motivo de un fallo de Bigotes Anticheat
    // era INVISIBLE en Windows y caía a "mods horneados" sin explicación.
    let log_id = opts.instance_id.to_string();
    macro_rules! glog {
        ($($arg:tt)*) => {{
            let m = format!($($arg)*);
            println!("{}", m);
            crate::write_launch_log(&log_id, &m);
        }};
    }

    let bin = match locate_bigotes_binary(opts.resource_dir.as_ref()) {
        Some(b) => b,
        None => {
            glog!("[BIGOTES] binario no encontrado en ningún path candidato → mods se HORNEAN (fallback)");
            crate::linux_debug::log("[bigotes] binario no encontrado en ninguno de los paths candidatos");
            return None;
        }
    };
    println!("[bigotes] binario: {}", bin.display());
    crate::linux_debug::log(&format!("[bigotes] binario = {}", bin.display()));

    // Linux/macOS: ruta absoluta de un socket nuevo en un directorio privado. El `guard` borra el fichero si el arranque
    // falla por cualquiera de los `return None` de abajo; si todo va bien se entrega al `BigotesHandle`.
    #[cfg(unix)]
    let (pipe_name, sock_guard) = match crate::bigotes_sock::new_socket_path() {
        Ok(p) => (p.to_string_lossy().into_owned(), crate::bigotes_sock::SockGuard::new(p)),
        Err(e) => {
            glog!("[BIGOTES] no se pudo preparar un directorio privado para el socket: {} → mods se HORNEAN (fallback)", e);
            return None;
        }
    };
    #[cfg(not(unix))]
    let pipe_name = random_pipe_name();
    println!("[bigotes] pipe_name={}", pipe_name);

    let mut cmd = Command::new(&bin);
    cmd.arg("--full")
        .arg("--pipe-name").arg(&pipe_name)
        .arg("--instance-id").arg(opts.instance_id);
    if let Some(base) = opts.api_base_url {
        cmd.arg("--api-base").arg(base);
    }
    // El token de Mojang NO va por argv: en la lista de procesos (Task Manager,
    // Win32_Process.CommandLine, `ps aux`) cualquier proceso local lo vería y
    // podría robar la sesión de Minecraft. Lo pasamos por env var; Bigotes Anticheat
    // la lee y la borra de su propio environment al arrancar.
    cmd.env("ETH_MOJANG_BEARER", opts.mojang_bearer);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped()); // antes: Stdio::inherit() — en Windows eso
        // hereda el handle del padre y si el padre no tiene consola, Windows
        // crea una visible para el child (el "terminal negro" que ve el user).
        // Piped: los logs ETH_INFO/ERR del anti-cheat se descartan en release
        // build (no los necesitamos en pantalla). Para debugging en Linux,
        // linux_debug::log() ya captura las líneas importantes.

    // Windows: CREATE_NO_WINDOW para que NO aparezca la consola de Bigotes Anticheat
    // junto al launcher. Sin este flag, aunque el binario sea console subsystem
    // y el padre no tenga consola, Windows asigna una ventana CMD nueva al
    // arrancarlo. Con el flag el proceso corre 100% headless.
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            glog!("[BIGOTES] spawn del binario falló: {} → mods se HORNEAN (fallback)", e);
            return None;
        }
    };
    let pid = child.id();
    println!("[bigotes] proceso spawneado pid={}", pid);

    // Drenar el stderr de Bigotes Anticheat en un thread → buffer compartido (últimas 40
    // líneas). Sus líneas ETH_ERR/ETH_INFO son el MOTIVO real de un fallo de
    // handshake (auth 401, bundle decrypt, pipe, etc.); iban a un pipe que nadie
    // leía. Si Bigotes Anticheat no llega a READY, volcamos este tail al launch log.
    let stderr_tail = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    if let Some(stderr) = child.stderr.take() {
        let tail = stderr_tail.clone();
        // También a FICHERO, no sólo al buffer de 40 líneas.
        //
        // El buffer solo se vuelca al launch log si Bigotes NO llega a READY. Un
        // fallo POSTERIOR —por ejemplo al servir un jar grande por el pipe— tira
        // su stderr entero a la basura, y desde fuera se ve como un cuelgue mudo:
        // el juego espera, el anticheat calla, y no hay una sola línea que diga
        // por qué. Eso costó una tarde de diagnóstico a ciegas. El fichero es de
        // texto, se sobrescribe en cada arranque y no crece.
        // En la carpeta de estado de la instancia (junto a su modpack cifrado), no en la del
        // juego. ensure_dir porque el thread de abajo hace File::create y necesita la carpeta.
        let mut ruta_log = crate::instance_state::ensure_dir(opts.instance_id);
        ruta_log.push("bigotes-nativo.log");
        thread::spawn(move || {
            let mut fichero = std::fs::File::create(&ruta_log).ok();
            let reader = BufReader::new(stderr);
            for line in reader.lines().map_while(Result::ok) {
                if let Some(f) = fichero.as_mut() {
                    use std::io::Write;
                    let _ = writeln!(f, "{line}");
                    let _ = f.flush();   // sin flush no sirve: el fallo mata el proceso
                }
                if let Ok(mut t) = tail.lock() {
                    t.push(line);
                    let len = t.len();
                    if len > 40 { t.drain(0..len - 40); }
                }
            }
        });
    }
    let dump_stderr = || -> String {
        // Pequeña gracia para que el thread drene lo último del pipe tras el kill.
        thread::sleep(Duration::from_millis(200));
        stderr_tail.lock().map(|t| t.join("\n")).unwrap_or_default()
    };

    // Leer stdout esperando "GUARDIAN_READY pipe=<name>". Hacemos esto en un
    // thread con timeout vía mpsc: si el guardian se cuelga, no bloqueamos
    // el launch del usuario indefinidamente.
    let stdout = match child.stdout.take() {
        Some(s) => s,
        None => {
            glog!("[BIGOTES] sin stdout → mods se HORNEAN (fallback)");
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
    };

    use crate::bigotes_wait::{self, BigotesEvent, WaitConfig, WaitOutcome};
    let (tx, rx) = mpsc::channel::<BigotesEvent>();
    // El binario nuevo emite BIGOTES_READY; el histórico emitía GUARDIAN_READY.
    // Aceptamos AMBOS a propósito: aunque binario y launcher viajan siempre en el
    // mismo instalador (resources/), esto hace que el rebrand no dependa del orden
    // en que se recompilen las dos mitades, ni de que quede un binario viejo en un
    // build local. Cuando ya no exista ninguno, se puede quitar el token antiguo.
    const READY_TOKENS: [&str; 2] = ["BIGOTES_READY", "GUARDIAN_READY"];
    let expected_prefixes: Vec<String> = READY_TOKENS
        .iter()
        .map(|t| format!("{} pipe={}", t, pipe_name))
        .collect();
    thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            match line {
                Ok(s) => match bigotes_wait::parse_line(&s, &READY_TOKENS) {
                    Some(BigotesEvent::Ready(l)) => {
                        let _ = tx.send(BigotesEvent::Ready(l));
                        return;
                    }
                    // BIGOTES_PROGRESS / BIGOTES_PHASE: señales de vida del Bigotes.
                    Some(ev) => {
                        let _ = tx.send(ev);
                    }
                    // Otras líneas de stdout también las propagamos para debug.
                    None => println!("[bigotes/out] {}", s),
                },
                Err(e) => {
                    let _ = tx.send(BigotesEvent::Failed(e.to_string()));
                    return;
                }
            }
        }
        let _ = tx.send(BigotesEvent::Failed("EOF antes del token READY".to_string()));
    });

    // Plazo de INACTIVIDAD, no total. Antes eran 90 s en total desde el arranque, y esos 90 s cubren el POST /auth, la
    // descarga del bundle (~540 MB, hasta 1,8 GB), su escritura en la caché y el HMAC: con menos de ~60 Mbit/s la primera
    // descarga no cabía, el launcher mataba al Bigotes a mitad, no quedaba nada en caché y se repetía en cada arranque.
    // Ahora el Bigotes emite BIGOTES_PHASE y BIGOTES_PROGRESS por stdout y cada línea renueva los 90 s; solo se aborta si
    // pasan 90 s sin NINGUNA señal, si se llega a un tope absoluto de 60 min o si el usuario cancela el lanzamiento. Un
    // Bigotes antiguo, que no emite esas líneas, se comporta exactamente como antes.
    let mut last_bucket: i64 = -1; // para anotar el avance en el log cada 10 %
    let mut last_ui_step: i64 = -1; // para avisar a la interfaz cada 2 % (o cada 4 MiB si no se conoce el total)
    let mut last_phase = String::new(); // los latidos repiten la misma fase cada 5 s: se anota y se avisa solo al cambiar
    let outcome = bigotes_wait::wait_for_ready(
        &rx,
        &WaitConfig::production(),
        |ev| {
            let notify = match ev {
                BigotesEvent::Progress { bytes, total } => {
                    if *total > 0 {
                        let bucket = (*bytes * 10 / *total) as i64;
                        if bucket != last_bucket {
                            last_bucket = bucket;
                            glog!(" [BIGOTES] descargando el bundle de mods: {}% ({} de {} MB)", bucket * 10, *bytes >> 20, *total >> 20);
                        }
                    }
                    let step = if *total > 0 { (*bytes * 50 / *total) as i64 } else { (*bytes >> 22) as i64 };
                    let changed = step != last_ui_step;
                    last_ui_step = step;
                    changed
                }
                BigotesEvent::Phase(p) => {
                    let changed = *p != last_phase;
                    if changed {
                        last_phase = p.clone();
                        glog!(" [BIGOTES] fase: {}", p);
                    }
                    changed
                }
                _ => false,
            };
            if let (true, Some(f)) = (notify, opts.on_status) {
                f(ev);
            }
        },
        || crate::ABORT_FLAG.load(std::sync::atomic::Ordering::SeqCst),
    );

    match outcome {
        WaitOutcome::Ready(line) => {
            if !expected_prefixes.iter().any(|p| line.starts_with(p)) {
                let _ = child.kill();
                let _ = child.wait();
                glog!("[BIGOTES] línea READY inesperada: {:?} (esperaba una de {:?}) → mods se HORNEAN (fallback). Bigotes stderr:\n{}",
                      line, expected_prefixes, dump_stderr());
                return None;
            }
            glog!("[BIGOTES] activo ✓ → mods servidos a RAM por el pipe (NO se hornean)");
            crate::linux_debug::log(&format!("[bigotes] ready OK pipe={}", pipe_name));
            Some(BigotesHandle {
                child: Some(child),
                pipe_name,
                #[cfg(unix)]
                socket_path: Some(sock_guard.release()),
            })
        }
        WaitOutcome::Failed(e) => {
            let _ = child.kill();
            let _ = child.wait();
            glog!("[BIGOTES] el proceso terminó antes de estar listo ({}) → mods se HORNEAN (fallback). Bigotes stderr:\n{}",
                  e, dump_stderr());
            None
        }
        WaitOutcome::Disconnected => {
            let _ = child.kill();
            let _ = child.wait();
            glog!("[BIGOTES] el proceso terminó antes de estar listo (canal de lectura cerrado) → mods se HORNEAN (fallback). Bigotes stderr:\n{}",
                  dump_stderr());
            None
        }
        WaitOutcome::IdleTimeout(d) => {
            let _ = child.kill();
            let _ = child.wait();
            glog!("[BIGOTES] TIMEOUT (sin señales de vida durante {} s) esperando el token READY (última fase: {}) → mods se HORNEAN (fallback). Bigotes stderr:\n{}",
                  d.as_secs(), if last_phase.is_empty() { "ninguna" } else { last_phase.as_str() }, dump_stderr());
            None
        }
        WaitOutcome::CapReached(d) => {
            let _ = child.kill();
            let _ = child.wait();
            glog!("[BIGOTES] TIMEOUT (tope de {} min) esperando el token READY → mods se HORNEAN (fallback). Bigotes stderr:\n{}",
                  d.as_secs() / 60, dump_stderr());
            None
        }
        WaitOutcome::Aborted => {
            let _ = child.kill();
            let _ = child.wait();
            glog!("[BIGOTES] arranque cancelado por el usuario");
            None
        }
    }
}

/// Mata TODOS los procesos de Bigotes Anticheat por nombre de imagen (incluye huérfanos de
/// sesiones previas — p.ej. los "warm" que dejaba el pre-warm de versiones viejas,
/// que sobrevivían al `std::process::exit` del launcher). Hay que llamarla ANTES de
/// instalar una update: el instalador NSIS de Windows sobrescribe
/// `resources/bigotes/bigotes_anticheat.exe` y si el proceso sigue vivo el archivo
/// está bloqueado → "Error opening file for writing" (Abort/Retry/Ignore).
/// Idempotente: si no hay nada vivo, no pasa nada.
pub fn kill_all_bigotes() {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        for name in ["bigotes_anticheat.exe", "ethernal_guardian.exe"] {
            let _ = Command::new("taskkill")
                .args(["/F", "/T", "/IM", name]) // /T mata también procesos hijos
                .creation_flags(0x08000000)      // CREATE_NO_WINDOW (sin ventana CMD)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        for name in ["bigotes_anticheat", "ethernal_guardian"] {
            let _ = Command::new("pkill")
                .arg("-f")
                .arg(name)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    println!("[bigotes] kill_all_bigotes: taskkill/pkill por nombre");
}
