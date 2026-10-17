//! Local attribution of external capture files during a launched game session.
use crate::{capture_sources, capture_video, config::AdvancedConfig};
use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    time::{Duration, Instant, SystemTime},
};

const SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";
const KEYWORD: &[u8] = b"Ethernal Capture";
const MAX_BYTES: u64 = 128 * 1024 * 1024;
static ACTIVE_SESSIONS: AtomicUsize = AtomicUsize::new(0);

#[derive(Clone, Debug, PartialEq)]
struct Stamp {
    len: u64,
    modified: SystemTime,
}
fn stamp(path: &Path) -> Option<Stamp> {
    let m = fs::symlink_metadata(path).ok()?;
    if !m.is_file() {
        return None;
    }
    Some(Stamp {
        len: m.len(),
        modified: m.modified().ok()?,
    })
}
struct Pending {
    stamp: Stamp,
    stable_since: Instant,
    attempts: u8,
}

pub struct Watcher {
    roots: Vec<PathBuf>,
    excluded: PathBuf,
    seen: HashMap<PathBuf, Stamp>,
    pending: HashMap<PathBuf, Pending>,
    player: String,
    uuid: String,
    instance: String,
    started: SystemTime,
    enabled: Arc<AtomicBool>,
}

impl Watcher {
    pub fn prepare(
        config: &AdvancedConfig,
        excluded: PathBuf,
        player: &str,
        uuid: &str,
        instance: &str,
        enabled: Arc<AtomicBool>,
    ) -> Self {
        let roots = capture_sources::discover(&config.capture_directories);
        let seen = capture_sources::files(&roots, &excluded)
            .into_iter()
            .filter_map(|path| stamp(&path).map(|state| (path, state)))
            .collect();
        Self {
            roots,
            excluded,
            seen,
            pending: HashMap::new(),
            player: player.into(),
            uuid: uuid.into(),
            instance: instance.into(),
            started: SystemTime::now(),
            enabled,
        }
    }

    pub fn start(mut self, stop: Arc<AtomicBool>) {
        if let Err(error) = std::thread::Builder::new()
            .name("capture-metadata".into())
            .spawn(move || {
                ACTIVE_SESSIONS.fetch_add(1, Ordering::SeqCst);
                struct Session;
                impl Drop for Session {
                    fn drop(&mut self) {
                        ACTIVE_SESSIONS.fetch_sub(1, Ordering::SeqCst);
                    }
                }
                let _session = Session;
                loop {
                    self.scan(true);
                    if stop.load(Ordering::SeqCst) {
                        break;
                    }
                    std::thread::sleep(Duration::from_secs(2));
                }
                // Only finish already-discovered files after Java exits, for at most 30 seconds.
                for _ in 0..15 {
                    if self.pending.is_empty() {
                        break;
                    }
                    std::thread::sleep(Duration::from_secs(2));
                    self.scan(false);
                }
            })
        {
            eprintln!("[captures] Cannot start watcher: {error}");
        }
    }

    fn scan(&mut self, discover: bool) {
        let allowed =
            self.enabled.load(Ordering::SeqCst) && ACTIVE_SESSIONS.load(Ordering::SeqCst) <= 1;
        self.scan_allowed(discover, allowed);
    }

    fn scan_allowed(&mut self, discover: bool, allowed: bool) {
        let paths = if discover {
            capture_sources::files(&self.roots, &self.excluded)
        } else {
            self.pending.keys().cloned().collect()
        };
        for path in paths {
            let Some(current) = stamp(&path) else {
                self.pending.remove(&path);
                continue;
            };
            // OBS may already be recording when Java starts. Compare state rather than
            // permanently skipping an existing filename; unchanged historical files stay untouched.
            if self
                .seen
                .get(&path)
                .is_some_and(|previous| *previous == current)
            {
                continue;
            }
            if !allowed || current.modified < self.started {
                self.seen.insert(path.clone(), current);
                self.pending.remove(&path);
                continue;
            }
            let pending = self.pending.entry(path.clone()).or_insert_with(|| Pending {
                stamp: current.clone(),
                stable_since: Instant::now(),
                attempts: 0,
            });
            if pending.stamp != current {
                pending.stamp = current.clone();
                pending.stable_since = Instant::now();
                pending.attempts = 0;
                continue;
            }
            let ext = capture_sources::extension(&path);
            let video = matches!(ext.as_str(), "mp4" | "mov" | "mkv" | "webm");
            let quiet = if video { 15 } else { 2 };
            if pending.stable_since.elapsed() < Duration::from_secs(quiet) {
                continue;
            }
            if !video && current.len > MAX_BYTES {
                self.seen.insert(path.clone(), current);
                self.pending.remove(&path);
                continue;
            }
            // A writer still holding the file prevents video remuxing; retry when it closes.
            let guard = if video {
                match capture_video::idle_file(&path) {
                    Ok(file) => Some(file),
                    Err(_) => continue,
                }
            } else {
                None
            };
            let metadata = serde_json::json!({
                "schema": 1, "software": "Ethernal Client",
                "session_player": self.player, "minecraft_uuid": self.uuid,
                "instance_id": self.instance,
                "session_started_utc": chrono::DateTime::<chrono::Utc>::from(self.started).to_rfc3339(),
                "attributed_at_utc": chrono::Utc::now().to_rfc3339(),
                "attribution": "local_file_created_during_game_session"
            }).to_string();
            let temporary =
                path.with_file_name(format!(".ethmeta-{}.{}", rand::random::<u64>(), ext));
            let cancelled = || {
                !self.enabled.load(Ordering::SeqCst) || ACTIVE_SESSIONS.load(Ordering::SeqCst) > 1
            };
            let result = if video {
                capture_video::write_metadata(
                    &path,
                    &temporary,
                    &self.player,
                    &metadata,
                    &cancelled,
                )
            } else {
                annotate_image(&path, &temporary, &ext, &metadata)
            };
            drop(guard);
            let unchanged = stamp(&path).is_some_and(|s| s == current);
            let replaced = result.is_ok()
                && unchanged
                && !cancelled()
                && fs::metadata(&path)
                    .and_then(|m| fs::set_permissions(&temporary, m.permissions()))
                    .is_ok()
                && fs::rename(&temporary, &path).is_ok();
            let _ = fs::remove_file(&temporary);
            if replaced {
                self.seen
                    .insert(path.clone(), stamp(&path).unwrap_or(current));
                self.pending.remove(&path);
            } else if let Some(pending) = self.pending.get_mut(&path) {
                if pending.attempts == 0 {
                    eprintln!(
                        "[captures] Could not tag {}: {}",
                        path.display(),
                        result
                            .err()
                            .unwrap_or_else(|| "source changed or replacement failed".into())
                    );
                }
                pending.attempts += 1;
                pending.stable_since = Instant::now();
                if pending.attempts >= 3 {
                    eprintln!(
                        "[captures] Could not tag local capture after three attempts: {}",
                        path.display()
                    );
                    self.seen.insert(path.clone(), current);
                    self.pending.remove(&path);
                }
            }
        }
        // Bound state to files still present; no persistent media index is kept.
        if self.seen.len() > 20_000 {
            self.seen.retain(|p, _| p.exists());
        }
    }
}

fn annotate_image(input: &Path, output: &Path, ext: &str, metadata: &str) -> Result<(), String> {
    let mut bytes = Vec::new();
    fs::File::open(input)
        .map_err(|e| e.to_string())?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    let updated = if ext == "png" {
        // Preserve existing attribution from any previous Ethernal processing.
        annotate_png(&bytes, metadata)
            .map_err(str::to_string)?
            .unwrap_or(bytes)
    } else {
        annotate_jpeg(&bytes, metadata)?
    };
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(output)
        .map_err(|e| e.to_string())?;
    file.write_all(&updated)
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())
}

fn annotate_jpeg(bytes: &[u8], metadata: &str) -> Result<Vec<u8>, String> {
    if bytes.len() as u64 > MAX_BYTES
        || !bytes.starts_with(&[0xff, 0xd8])
        || !bytes.ends_with(&[0xff, 0xd9])
    {
        return Err("Incomplete JPEG".into());
    }
    // Standard JPEG Comment metadata; preserve existing EXIF/XMP/ICC packets verbatim.
    let payload = metadata.as_bytes();
    let length = u16::try_from(payload.len() + 2).map_err(|_| "Metadata too large")?;
    let mut result = bytes[..2].to_vec();
    result.extend_from_slice(&[0xff, 0xfe]);
    result.extend_from_slice(&length.to_be_bytes());
    result.extend_from_slice(&payload);
    result.extend_from_slice(&bytes[2..]);
    Ok(result)
}

// Insert UTF-8 iTXt before IEND without decoding/re-encoding any pixels or existing chunks.
fn annotate_png(bytes: &[u8], metadata: &str) -> Result<Option<Vec<u8>>, &'static str> {
    if bytes.len() as u64 > MAX_BYTES || !bytes.starts_with(SIGNATURE) {
        return Err("Invalid PNG");
    }
    let mut offset = SIGNATURE.len();
    let mut attributed = false;
    while offset + 12 <= bytes.len() {
        let length = u32::from_be_bytes(bytes[offset..offset + 4].try_into().unwrap()) as usize;
        let end = offset
            .checked_add(12)
            .and_then(|n| n.checked_add(length))
            .ok_or("Invalid length")?;
        if end > bytes.len() {
            return Err("Incomplete PNG");
        }
        let kind = &bytes[offset + 4..offset + 8];
        let data = &bytes[offset + 8..end - 4];
        let expected = u32::from_be_bytes(bytes[end - 4..end].try_into().unwrap());
        if crc32fast::hash(&bytes[offset + 4..end - 4]) != expected {
            return Err("Invalid CRC");
        }
        if offset == 8 && (kind != b"IHDR" || length != 13) {
            return Err("Missing IHDR");
        }
        if [b"iTXt", b"tEXt", b"zTXt"].contains(&kind.try_into().map_err(|_| "Invalid chunk")?)
            && data.starts_with(KEYWORD)
            && data.get(KEYWORD.len()) == Some(&0)
        {
            attributed = true;
        }
        if kind == b"IEND" {
            if length != 0 || end != bytes.len() {
                return Err("Invalid IEND");
            }
            if attributed {
                return Ok(None);
            }
            let mut payload = KEYWORD.to_vec();
            // keyword terminator, compression flag/method, empty language and translated keyword.
            payload.extend_from_slice(&[0, 0, 0, 0, 0]);
            payload.extend_from_slice(metadata.as_bytes());
            let mut result = bytes[..offset].to_vec();
            result.extend_from_slice(&(payload.len() as u32).to_be_bytes());
            let crc_start = result.len();
            result.extend_from_slice(b"iTXt");
            result.extend_from_slice(&payload);
            let crc = crc32fast::hash(&result[crc_start..]);
            result.extend_from_slice(&crc.to_be_bytes());
            result.extend_from_slice(&bytes[offset..]);
            return Ok(Some(result));
        }
        offset = end;
    }
    Err("Missing IEND")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png() -> Vec<u8> {
        let mut bytes = Vec::new();
        image::DynamicImage::new_rgba8(2, 2)
            .write_to(
                &mut std::io::Cursor::new(&mut bytes),
                image::ImageOutputFormat::Png,
            )
            .unwrap();
        bytes
    }

    #[test]
    fn preserves_pixels_chunks_and_utf8_and_does_not_reattribute() {
        let original = png();
        let metadata = r#"{"player":"José","minecraft_uuid":"abc"}"#;
        let tagged = annotate_png(&original, metadata).unwrap().unwrap();
        assert_eq!(
            &tagged[..original.len() - 12],
            &original[..original.len() - 12]
        );
        assert!(tagged
            .windows(metadata.len())
            .any(|w| w == metadata.as_bytes()));
        assert_eq!(
            image::load_from_memory(&original).unwrap().to_rgba8(),
            image::load_from_memory(&tagged).unwrap().to_rgba8()
        );
        assert!(annotate_png(&tagged, "different user").unwrap().is_none());
    }

    #[test]
    fn rejects_partial_and_corrupt_captures() {
        let bytes = png();
        for end in 0..bytes.len() {
            assert!(annotate_png(&bytes[..end], "{}").is_err());
        }
        let mut corrupt = bytes;
        corrupt[20] ^= 1;
        assert!(annotate_png(&corrupt, "{}").is_err());
    }

    #[test]
    fn tags_only_new_files_and_retries_unfinished_writes() {
        let dir = std::env::temp_dir().join(format!("eth-capture-test-{}", rand::random::<u64>()));
        fs::create_dir_all(&dir).unwrap();
        let old = dir.join("old.png");
        let new = dir.join("new.png");
        let original = png();
        fs::write(&old, &original).unwrap();
        let config = AdvancedConfig {
            capture_directories: vec![dir.to_string_lossy().into()],
            ..AdvancedConfig::default()
        };
        let mut watcher = Watcher::prepare(
            &config,
            dir.join("screenshots"),
            "Player",
            "uuid",
            "instance",
            Arc::new(AtomicBool::new(true)),
        );
        // Keep this test isolated from the user's real capture folders.
        watcher.roots = vec![dir.clone()];
        watcher.started = SystemTime::UNIX_EPOCH;
        fs::write(&new, &original[..20]).unwrap();
        watcher.scan(true);
        assert_eq!(fs::read(&new).unwrap(), &original[..20]);
        fs::write(&new, &original).unwrap();
        watcher.scan(true);
        for pending in watcher.pending.values_mut() {
            pending.stable_since = Instant::now() - Duration::from_secs(3);
        }
        watcher.scan(true);
        assert_eq!(fs::read(&old).unwrap(), original);
        let tagged = fs::read(&new).unwrap();
        assert!(annotate_png(&tagged, "other").unwrap().is_none());
        watcher.scan(true);
        assert_eq!(fs::read(&new).unwrap(), tagged);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn jpeg_metadata_preserves_compressed_pixels_and_utf8() {
        let mut original = Vec::new();
        image::DynamicImage::new_rgb8(2, 2)
            .write_to(
                &mut std::io::Cursor::new(&mut original),
                image::ImageOutputFormat::Jpeg(90),
            )
            .unwrap();
        let metadata = r#"{"session_player":"José & Player"}"#;
        let updated = annotate_jpeg(&original, metadata).unwrap();
        assert_eq!(
            image::load_from_memory(&original).unwrap().to_rgb8(),
            image::load_from_memory(&updated).unwrap().to_rgb8()
        );
        assert!(updated
            .windows(metadata.len())
            .any(|w| w == metadata.as_bytes()));
        assert!(updated.ends_with(&original[2..]));
        assert!(annotate_jpeg(&original[..original.len() - 2], "{}").is_err());
    }

    #[test]
    fn capture_already_started_before_launch_is_detected_when_finished() {
        let root = std::env::temp_dir().join(format!(
            "eth-recording-before-launch-{}",
            rand::random::<u64>()
        ));
        fs::create_dir_all(&root).unwrap();
        let file = root.join("recording.png");
        let complete = png();
        fs::write(&file, &complete[..20]).unwrap();
        let config = AdvancedConfig {
            capture_directories: vec![root.to_string_lossy().into()],
            ..AdvancedConfig::default()
        };
        let mut watcher = Watcher::prepare(
            &config,
            root.join("screenshots"),
            "Player",
            "uuid",
            "test",
            Arc::new(AtomicBool::new(true)),
        );
        watcher.roots = vec![root.clone()];
        watcher.started = SystemTime::UNIX_EPOCH;
        fs::write(&file, &complete).unwrap();
        watcher.scan(true);
        assert_eq!(watcher.pending.len(), 1);
        for pending in watcher.pending.values_mut() {
            pending.stable_since = Instant::now() - Duration::from_secs(3);
        }
        watcher.scan(true);
        let tagged = fs::read(&file).unwrap();
        assert!(annotate_png(&tagged, "other").unwrap().is_none());
        watcher.scan(true);
        assert!(watcher.pending.is_empty());
        assert_eq!(fs::read(&file).unwrap(), tagged);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn capture_obs_fixture_is_tagged_by_the_default_watcher() {
        let Ok(fixture) = std::env::var("ETH_CAPTURE_OBS_FIXTURE") else {
            return;
        };
        let output_root = std::env::var("ETH_CAPTURE_OBS_OUTPUT_DIR").ok();
        let root = output_root.as_ref().map(PathBuf::from).unwrap_or_else(|| {
            std::env::temp_dir().join(format!("eth-obs-smoke-{}", rand::random::<u64>()))
        });
        fs::create_dir_all(&root).unwrap();
        let mut watcher = Watcher::prepare(
            &AdvancedConfig::default(),
            root.join("screenshots"),
            "PruebaOBS",
            "test-uuid",
            "obs-smoke",
            Arc::new(AtomicBool::new(
                crate::sp_policy::Policy::default().capture_metadata,
            )),
        );
        watcher.roots = vec![root.clone()];
        watcher.started = SystemTime::UNIX_EPOCH;
        let output = root.join(format!("obs-watcher-{}.mp4", rand::random::<u64>()));
        fs::copy(&fixture, &output).unwrap();
        watcher.scan(true);
        for pending in watcher.pending.values_mut() {
            pending.stable_since = Instant::now() - Duration::from_secs(16);
        }
        watcher.scan(true);
        let tagged = fs::read(&output).unwrap();
        assert!(tagged
            .windows(b"PruebaOBS".len())
            .any(|value| value == b"PruebaOBS"));
        assert!(tagged
            .windows(b"session_player".len())
            .any(|value| value == b"session_player"));
        if output_root.is_some() {
            fs::write(
                root.join("last-output.txt"),
                output.to_string_lossy().as_bytes(),
            )
            .unwrap();
        } else {
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn capture_config_ignores_obsolete_global_switch() {
        let mut value = serde_json::to_value(AdvancedConfig::default()).unwrap();
        let fields = value.as_object_mut().unwrap();
        fields.insert("capture_metadata".into(), serde_json::json!(false));
        fields.remove("capture_directories");
        fields.insert(
            "capture_ffmpeg_path".into(),
            serde_json::json!("obsolete-tool"),
        );
        let config: AdvancedConfig = serde_json::from_value(value).unwrap();
        assert!(config.capture_directories.is_empty());
        let saved = serde_json::to_value(config).unwrap();
        assert!(saved.get("capture_metadata").is_none());
        assert!(saved.get("capture_ffmpeg_path").is_none());
    }

    #[test]
    fn disabled_or_ambiguous_session_leaves_captures_untouched() {
        let dir =
            std::env::temp_dir().join(format!("eth-disabled-capture-{}", rand::random::<u64>()));
        fs::create_dir_all(&dir).unwrap();
        let config = AdvancedConfig::default();
        let enabled = Arc::new(AtomicBool::new(false));
        let mut watcher = Watcher::prepare(
            &config,
            dir.join("screenshots"),
            "Player",
            "uuid",
            "instance",
            enabled.clone(),
        );
        watcher.roots = vec![dir.clone()];
        watcher.started = SystemTime::UNIX_EPOCH;
        let new = dir.join("new.png");
        let original = png();
        fs::write(&new, &original).unwrap();
        watcher.scan(true);
        assert!(watcher.pending.is_empty());
        enabled.store(true, Ordering::SeqCst);
        watcher.scan(true);
        assert!(watcher.pending.is_empty());
        assert_eq!(fs::read(&new).unwrap(), original);
        fs::remove_dir_all(dir).unwrap();
    }
}
