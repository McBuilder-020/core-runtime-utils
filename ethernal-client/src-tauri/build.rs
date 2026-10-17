use std::env;
use std::path::PathBuf;

fn main() {
    // Compile the Bigotes metadata writer into every launcher build. It has no multimedia
    // dependencies and must work even when the guardian executable is absent in local dev.
    let native_root =
        PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("Cargo manifest directory"))
            .join("../../bigotes");
    for source in [
        "include/eth/capture/metadata.hpp",
        "src/capture/metadata.cpp",
        "src/capture/ffi.cpp",
    ] {
        println!(
            "cargo:rerun-if-changed={}",
            native_root.join(source).display()
        );
    }
    cc::Build::new()
        .cpp(true)
        .std("c++20")
        .include(native_root.join("include"))
        .file(native_root.join("src/capture/metadata.cpp"))
        .file(native_root.join("src/capture/ffi.cpp"))
        .define("_CRT_SECURE_NO_WARNINGS", None)
        .flag_if_supported("/utf-8")
        .flag_if_supported("/EHsc")
        .compile("eth_capture_metadata");
    // Intentar cargar variables de entorno desde .env en varios lugares posibles
    let mut env_loaded = false;

    // 1. Intentar desde el directorio actual (donde se ejecuta cargo)
    if dotenvy::dotenv().is_ok() {
        println!("cargo:warning=Variables de entorno cargadas desde .env (directorio actual)");
        env_loaded = true;
    }

    // 2. Intentar desde el directorio del proyecto (src-tauri/../.env)
    if !env_loaded {
        let project_root = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap_or_default())
            .parent()
            .and_then(|p| p.parent())
            .map(|p| p.join(".env"));

        if let Some(env_path) = project_root {
            if env_path.exists() {
                if dotenvy::from_path(&env_path).is_ok() {
                    println!("cargo:warning=Variables de entorno cargadas desde .env (directorio del proyecto)");
                    env_loaded = true;
                }
            }
        }
    }

    // 3. Si no se cargó desde archivo, las variables de entorno del sistema ya están disponibles
    if !env_loaded {
        println!("cargo:warning=No se encontró .env, usando variables de entorno del sistema");
    }

    const DEFAULT_CLIENT_ID: &str = "e73d8948-dbe2-4350-bc62-e94aeefdf9d0";
    const PLACEHOLDER_CLIENT_ID: &str = "tu-client-id-de-microsoft";

    let client_id = env::var("MSA_CLIENT_ID").unwrap_or_else(|_| DEFAULT_CLIENT_ID.to_string());

    let client_id = if client_id.is_empty() || client_id == PLACEHOLDER_CLIENT_ID {
        DEFAULT_CLIENT_ID.to_string()
    } else {
        client_id
    };
    let tenant = env::var("MSA_TENANT").unwrap_or_else(|_| "consumers".to_string());
    let server_url = env::var("VITE_SERVER_URL")
        .unwrap_or_else(|_| "https://api.ethernalstudios.com".to_string());

    if client_id == PLACEHOLDER_CLIENT_ID || client_id.is_empty() {
        println!("cargo:warning=⚠️  MSA_CLIENT_ID no configurado, usando valor por defecto");
        println!(
            "cargo:warning=   Ejecuta 'npm run setup' para configurar un Client ID personalizado"
        );
    }

    println!("cargo:rustc-env=MSA_CLIENT_ID={}", client_id);
    println!("cargo:rustc-env=MSA_TENANT={}", tenant);
    println!("cargo:rustc-env=VITE_SERVER_URL={}", server_url);
    println!("cargo:rustc-env=ETHERNAL_SERVER_URL={}", server_url);

    tauri_build::build()
}
