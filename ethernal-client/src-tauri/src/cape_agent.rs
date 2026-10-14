// Agente de capas (ethernal-cape-agent.jar): se carga con -javaagent en la JVM del juego y añade la
// capa Ethernal al resultado de authlib, sin ningún mod. Mismo patrón que el agente de Bigotes.
use std::path::{Path, PathBuf};

const JAR: &str = "ethernal-cape-agent.jar";

/// Resuelve el jar del agente. Orden: variable ETH_CAPES_AGENT_PATH, resource dir (con y sin
/// `resources/`), junto al ejecutable y, en `tauri dev`, `src-tauri/resources/capes/`.
pub fn locate_cape_agent(resource_dir: Option<&PathBuf>) -> Option<PathBuf> {
    if let Ok(p) = std::env::var("ETH_CAPES_AGENT_PATH") {
        let pb = PathBuf::from(p);
        if pb.is_file() {
            return Some(pb);
        }
    }

    if let Some(rd) = resource_dir {
        for base in [rd.clone(), rd.join("resources")] {
            let in_capes = base.join("capes").join(JAR);
            if in_capes.is_file() {
                return Some(in_capes);
            }
            let flat = base.join(JAR);
            if flat.is_file() {
                return Some(flat);
            }
        }
    }

    if let Ok(self_exe) = std::env::current_exe() {
        if let Some(parent) = self_exe.parent() {
            for c in [parent.join(JAR), parent.join("capes").join(JAR)] {
                if c.is_file() {
                    return Some(c);
                }
            }
            // tauri dev: src-tauri/target/debug/ → src-tauri/resources/capes/
            if let Some(src_tauri) = parent.parent().and_then(|t| t.parent()) {
                let c = src_tauri.join("resources").join("capes").join(JAR);
                if c.is_file() {
                    return Some(c);
                }
            }
        }
    }

    None
}

/// Argumento `-javaagent:` para la JVM. `resource_dir()` devuelve paths verbatim (`\\?\...`) en
/// Windows y el parser de -javaagent NO los acepta ("AddToSystemClassLoaderSearch error 103"),
/// así que se quita el prefijo.
pub fn javaagent_arg(jar: &Path) -> String {
    let raw = jar.display().to_string();
    let clean = raw.strip_prefix(r"\\?\").unwrap_or(raw.as_str());
    format!("-javaagent:{}", clean)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("eth-cape-agent-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn strips_windows_verbatim_prefix() {
        let arg = javaagent_arg(std::path::Path::new(r"\\?\C:\Program Files\Ethernal\resources\capes\ethernal-cape-agent.jar"));
        assert_eq!(arg, r"-javaagent:C:\Program Files\Ethernal\resources\capes\ethernal-cape-agent.jar");
    }

    #[test]
    fn keeps_normal_paths_untouched() {
        let arg = javaagent_arg(std::path::Path::new("/opt/ethernal/resources/capes/ethernal-cape-agent.jar"));
        assert_eq!(arg, "-javaagent:/opt/ethernal/resources/capes/ethernal-cape-agent.jar");
    }

    #[test]
    fn finds_the_jar_in_resource_dir_capes() {
        let rd = temp_dir("a");
        fs::create_dir_all(rd.join("capes")).unwrap();
        fs::write(rd.join("capes").join("ethernal-cape-agent.jar"), b"x").unwrap();
        assert_eq!(locate_cape_agent(Some(&rd)), Some(rd.join("capes").join("ethernal-cape-agent.jar")));
        let _ = fs::remove_dir_all(&rd);
    }

    #[test]
    fn finds_the_jar_under_a_nested_resources_dir() {
        let rd = temp_dir("b");
        fs::create_dir_all(rd.join("resources").join("capes")).unwrap();
        fs::write(rd.join("resources").join("capes").join("ethernal-cape-agent.jar"), b"x").unwrap();
        assert_eq!(locate_cape_agent(Some(&rd)), Some(rd.join("resources").join("capes").join("ethernal-cape-agent.jar")));
        let _ = fs::remove_dir_all(&rd);
    }

    #[test]
    fn returns_none_when_missing() {
        let rd = temp_dir("c");
        assert_eq!(locate_cape_agent(Some(&rd)), None);
        let _ = fs::remove_dir_all(&rd);
    }
}
