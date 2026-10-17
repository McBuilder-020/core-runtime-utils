//! Discover local output folders. No temporary upload caches or cloud accounts are accessed.
use std::{
    fs,
    path::{Path, PathBuf},
};

pub fn discover(extra: &[String]) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(videos) = dirs::video_dir() {
        roots.extend([
            videos.clone(),
            videos.join("Captures"),
            videos.join("NVIDIA"),
        ]);
    }
    if let Some(pictures) = dirs::picture_dir() {
        roots.extend([
            pictures.join("Screenshots"),
            pictures.join("Captures"),
            pictures.join("Gyazo"),
        ]);
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(desktop) = dirs::desktop_dir() {
            roots.push(desktop);
        }
        if let Ok(output) = crate::capture_video::output_with_timeout(
            std::process::Command::new("defaults").args([
                "read",
                "com.apple.screencapture",
                "location",
            ]),
            None,
        ) {
            let value = String::from_utf8_lossy(&output);
            let value = value.trim();
            if !value.is_empty() {
                roots.push(expand_home(value));
            }
        }
    }
    // Known folders above respect OS redirection (including OneDrive/XDG).
    #[cfg(windows)]
    if let Some(captures) = registry_path(
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
        "{EDC0FE71-98D8-4F4A-B920-C8DC133CB165}",
    ) {
        roots.push(captures);
    }
    #[cfg(windows)]
    if let Some(screenshots) = registry_path(
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
        "{B7BEDE81-DF94-4682-A7D8-57A52620B86F}",
    ) {
        roots.push(screenshots);
    }
    let obs = if cfg!(target_os = "macos") {
        dirs::home_dir().map(|p| p.join("Library/Application Support/obs-studio"))
    } else {
        dirs::config_dir().map(|p| p.join("obs-studio"))
    };
    if let Some(obs) = obs {
        if let Ok(profiles) = fs::read_dir(obs.join("basic/profiles")) {
            for profile in profiles.flatten() {
                let path = profile.path().join("basic.ini");
                if fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && m.len() < 1024 * 1024) {
                    if let Ok(ini) = fs::read_to_string(path) {
                        roots.extend(obs_paths(&ini));
                    }
                }
            }
        }
    }
    roots.extend(
        extra
            .iter()
            .filter(|p| !p.trim().is_empty())
            .map(|p| expand_home(p.trim())),
    );
    roots.retain(|p| p.is_absolute());
    roots.sort();
    roots.dedup();
    roots
}

fn expand_home(value: &str) -> PathBuf {
    if let Some(rest) = value
        .strip_prefix("~/")
        .or_else(|| value.strip_prefix("~\\"))
    {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(value)
}

fn obs_paths(ini: &str) -> Vec<PathBuf> {
    let mut section = "";
    let mut result = Vec::new();
    for line in ini.lines().map(str::trim) {
        if line.starts_with('[') && line.ends_with(']') {
            section = &line[1..line.len() - 1];
        }
        if let Some((key, value)) = line.split_once('=') {
            if matches!(
                (section, key.trim()),
                ("SimpleOutput", "FilePath") | ("AdvOut", "RecFilePath" | "FFFilePath")
            ) {
                // OBS/Qt INI files escape Windows path separators as double backslashes.
                let decoded = value.trim().trim_matches('"').replace("\\\\", "\\");
                let path = expand_home(&decoded);
                if path.is_absolute() {
                    result.push(path);
                }
            }
        }
    }
    result
}

#[cfg(windows)]
fn registry_path(key: &str, value: &str) -> Option<PathBuf> {
    let bytes = crate::capture_video::output_with_timeout(
        std::process::Command::new("reg.exe").args(["query", key, "/v", value]),
        None,
    )
    .ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let line = text
        .lines()
        .find(|line| line.trim_start().starts_with(value))?;
    let raw = line
        .split_once("REG_EXPAND_SZ")
        .or_else(|| line.split_once("REG_SZ"))?
        .1
        .trim();
    let mut expanded = raw.to_string();
    for (key, value) in std::env::vars() {
        expanded = expanded.replace(&format!("%{key}%"), &value);
    }
    Some(PathBuf::from(expanded))
}

/// Bounded traversal: do not follow symlinks or descend into F2 output or app caches.
pub fn files(roots: &[PathBuf], excluded: &Path) -> Vec<PathBuf> {
    fn visit(
        path: &Path,
        excluded: &Path,
        depth: usize,
        result: &mut Vec<PathBuf>,
        budget: &mut usize,
    ) {
        if *budget == 0 || depth > 3 || path == excluded {
            return;
        }
        let Ok(entries) = fs::read_dir(path) else {
            return;
        };
        for entry in entries.flatten() {
            if *budget == 0 {
                break;
            }
            *budget -= 1;
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            if path
                .file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with(".ethmeta-"))
            {
                continue;
            }
            if kind.is_dir() {
                visit(&path, excluded, depth + 1, result, budget);
            } else if kind.is_file() && supported(&path) {
                result.push(path);
            }
        }
    }
    let excluded = excluded
        .canonicalize()
        .unwrap_or_else(|_| excluded.to_path_buf());
    let mut result = Vec::new();
    let mut budget = 20_000;
    for root in roots {
        let root = root.canonicalize().unwrap_or_else(|_| root.clone());
        visit(&root, &excluded, 0, &mut result, &mut budget);
    }
    result.sort();
    result.dedup();
    result
}

pub fn supported(path: &Path) -> bool {
    matches!(
        extension(path).as_str(),
        "png" | "jpg" | "jpeg" | "mp4" | "mov" | "mkv" | "webm"
    )
}

pub fn extension(path: &Path) -> String {
    path.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_only_obs_output_paths() {
        let path = std::env::temp_dir().join("OBS recordings");
        let ini = format!(
            "[SimpleOutput]\nFilePath={}\n[AdvOut]\nRecFilePath={}\n[Other]\nFilePath={}\n",
            path.display(),
            path.display(),
            path.display()
        );
        assert_eq!(obs_paths(&ini), vec![path.clone(), path]);
    }

    #[cfg(windows)]
    #[test]
    fn capture_obs_ini_decodes_escaped_windows_paths() {
        let ini = "[SimpleOutput]\nFilePath=C:\\\\Recordings\\\\Session\n";
        assert_eq!(
            obs_paths(ini),
            vec![PathBuf::from(r"C:\Recordings\Session")]
        );
    }

    #[test]
    fn capture_scan_excludes_f2_temporary_files_and_unsupported_formats() {
        let root = std::env::temp_dir().join(format!("eth-source-test-{}", rand::random::<u64>()));
        let excluded = root.join("screenshots");
        fs::create_dir_all(&excluded).unwrap();
        for name in [
            "new.PNG",
            "movie.mp4",
            ".ethmeta-in-progress.mp4",
            "notes.txt",
            "screenshots/f2.png",
        ] {
            fs::write(root.join(name), b"test").unwrap();
        }
        let found = files(&[root.clone()], &excluded);
        let mut names: Vec<_> = found
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, ["movie.mp4", "new.PNG"]);
        fs::remove_dir_all(root).unwrap();
    }
}
