//! Política de singleplayer de una instancia (los dos switches del admin) hacia el agente de Bigotes.
//!
//! El API guarda por instancia `blockSingleplayer` (no dejar abrir mundos locales) y
//! `disableModsSingleplayer` (en un mundo local, los mods salvo la infraestructura no actúan). Aquí:
//!  1. se genera una clave aleatoria POR LANZAMIENTO y se le pasa a la JVM (`-Dethernal.sp.key`);
//!  2. la política se escribe en la carpeta de estado de la instancia (`sp-policy.json`) firmada con
//!     HMAC-SHA256 y con una revisión que solo sube; el agente descarta lo que no cuadre;
//!  3. mientras el juego corre se consulta el API cada pocos segundos y, si cambió, se reescribe: el
//!     agente lo aplica en vivo, sin reiniciar Minecraft.
//!
//! Si el API no responde al lanzar se usa la última política conocida (`sp-policy.cache.json`); sin
//! caché, todo permitido (una instancia sin switches no se restringe por un fallo de red).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use rand::RngCore;
use sha2::{Digest, Sha256};

const POLICY_FILE: &str = "sp-policy.json";
const CACHE_FILE: &str = "sp-policy.cache.json";
const POLL_SECS: u64 = 3;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct Policy {
    pub block: bool,
    pub mods: bool,
}

/// Escribe `sp-policy.json` firmado. Una instancia por lanzamiento: la clave no se reutiliza.
pub struct PolicyWriter {
    key: [u8; 32],
    instance: String,
    dir: PathBuf,
    rev: AtomicU64,
}

impl PolicyWriter {
    pub fn new(state_dir: &Path, instance: &str) -> Self {
        let mut key = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut key);
        PolicyWriter {
            key,
            instance: instance.to_string(),
            dir: state_dir.to_path_buf(),
            rev: AtomicU64::new(0),
        }
    }

    pub fn key_hex(&self) -> String {
        to_hex(&self.key)
    }

    /// Siguiente revisión: estrictamente creciente y nunca menor que la hora (así sobrevive a reinicios del launcher).
    fn next_rev(&self) -> u64 {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(1);
        loop {
            let prev = self.rev.load(Ordering::SeqCst);
            let next = std::cmp::max(prev + 1, now);
            if self
                .rev
                .compare_exchange(prev, next, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
            {
                return next;
            }
        }
    }

    /// Cuerpo JSON firmado de una política con una revisión dada.
    fn render(&self, p: Policy, rev: u64) -> String {
        let canonical = format!(
            "v=1;rev={};block={};mods={};inst={}",
            rev, p.block as u8, p.mods as u8, self.instance
        );
        let mac = to_hex(&hmac_sha256(&self.key, canonical.as_bytes()));
        format!(
            "{{\"v\":1,\"rev\":{},\"block\":{},\"mods\":{},\"inst\":\"{}\",\"mac\":\"{}\"}}",
            rev, p.block, p.mods, self.instance, mac
        )
    }

    /// Escritura atómica (temporal + renombrar): el agente nunca lee un archivo a medias.
    pub fn write(&self, p: Policy) -> std::io::Result<()> {
        let body = self.render(p, self.next_rev());
        let tmp = self.dir.join(format!("{}.tmp", POLICY_FILE));
        std::fs::write(&tmp, body)?;
        std::fs::rename(&tmp, self.dir.join(POLICY_FILE))
    }
}

/// Consulta la política de la instancia al API.
pub async fn fetch(instance_id: &str, username: &str) -> Result<Policy, String> {
    let url = format!(
        "{}/api/instances/{}/sp-policy",
        crate::get_server_url(),
        urlencoding::encode(instance_id)
    );
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = crate::with_auth_headers(client.get(url), username)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(Policy {
        block: v.get("blockSingleplayer").and_then(|x| x.as_bool()).unwrap_or(false),
        mods: v.get("disableModsSingleplayer").and_then(|x| x.as_bool()).unwrap_or(false),
    })
}

fn read_cache(state_dir: &Path) -> Option<Policy> {
    let text = std::fs::read_to_string(state_dir.join(CACHE_FILE)).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    Some(Policy {
        block: v.get("block")?.as_bool()?,
        mods: v.get("mods")?.as_bool()?,
    })
}

fn write_cache(state_dir: &Path, p: Policy) {
    let body = format!("{{\"block\":{},\"mods\":{}}}", p.block, p.mods);
    let _ = std::fs::write(state_dir.join(CACHE_FILE), body);
}

/// Política con la que arranca el juego: la del API; si falla, la última conocida; si no hay, todo permitido.
pub async fn initial(instance_id: &str, username: &str, state_dir: &Path) -> Policy {
    match fetch(instance_id, username).await {
        Ok(p) => {
            write_cache(state_dir, p);
            p
        }
        Err(e) => {
            let cached = read_cache(state_dir);
            println!(
                "[sp] no se pudo consultar la política de singleplayer ({}): se usa {}",
                e,
                if cached.is_some() { "la última conocida" } else { "'todo permitido'" }
            );
            cached.unwrap_or_default()
        }
    }
}

/// Mantiene la política al día mientras el juego corre: cada pocos segundos consulta el API y, si cambió,
/// reescribe el archivo firmado. Termina cuando `stop` se pone a true (el juego salió).
pub async fn sync_loop(
    writer: Arc<PolicyWriter>,
    instance_id: String,
    username: String,
    state_dir: PathBuf,
    mut current: Policy,
    stop: Arc<AtomicBool>,
) {
    loop {
        tokio::time::sleep(Duration::from_secs(POLL_SECS)).await;
        if stop.load(Ordering::SeqCst) {
            return;
        }
        match fetch(&instance_id, &username).await {
            Ok(p) if p != current => {
                println!(
                    "[sp] política de singleplayer cambió en {}: bloquear={} apagar mods={}",
                    instance_id, p.block, p.mods
                );
                if writer.write(p).is_ok() {
                    write_cache(&state_dir, p);
                    current = p;
                }
            }
            _ => {}
        }
    }
}

// ----------------------------------------------------------------------------- criptografía mínima

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

/// HMAC-SHA256 (RFC 2104) sobre `sha2`, para no añadir otra dependencia.
fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    const BLOCK: usize = 64;
    let mut k = [0u8; BLOCK];
    if key.len() > BLOCK {
        k[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(k.iter().map(|b| b ^ 0x36).collect::<Vec<u8>>());
    inner.update(msg);
    let inner = inner.finalize();
    let mut outer = Sha256::new();
    outer.update(k.iter().map(|b| b ^ 0x5c).collect::<Vec<u8>>());
    outer.update(inner);
    outer.finalize().into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hmac_coincide_con_el_vector_conocido() {
        // RFC 4231 / vector clásico de HMAC-SHA256.
        let mac = hmac_sha256(b"key", b"The quick brown fox jumps over the lazy dog");
        assert_eq!(
            to_hex(&mac),
            "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"
        );
    }

    #[test]
    fn hmac_con_clave_larga_se_reduce_con_sha256() {
        // RFC 4231, caso 6: clave de 131 bytes de 0xaa.
        let key = [0xaau8; 131];
        let mac = hmac_sha256(&key, b"Test Using Larger Than Block-Size Key - Hash Key First");
        assert_eq!(
            to_hex(&mac),
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
    }

    #[test]
    fn la_politica_firmada_tiene_el_formato_que_lee_el_agente() {
        let dir = std::env::temp_dir();
        let w = PolicyWriter {
            key: [7u8; 32],
            instance: "tests".to_string(),
            dir,
            rev: AtomicU64::new(0),
        };
        let json = w.render(Policy { block: true, mods: false }, 42);
        assert!(json.starts_with("{\"v\":1,\"rev\":42,\"block\":true,\"mods\":false,\"inst\":\"tests\",\"mac\":\""));
        let canonical = "v=1;rev=42;block=1;mods=0;inst=tests";
        let mac = to_hex(&hmac_sha256(&[7u8; 32], canonical.as_bytes()));
        assert!(json.contains(&mac));
    }

    #[test]
    fn la_revision_solo_sube() {
        let w = PolicyWriter::new(&std::env::temp_dir(), "x");
        let a = w.next_rev();
        let b = w.next_rev();
        let c = w.next_rev();
        assert!(a < b && b < c);
    }
}
