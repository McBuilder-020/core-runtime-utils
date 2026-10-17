//! Statically links the Bigotes metadata writer: no optional executable or runtime downloads.
use std::{
    ffi::{c_char, c_void, CStr, CString},
    fs,
    io::{Read, Seek, SeekFrom},
    path::Path,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

extern "C" {
    fn eth_capture_tag(
        input: *const c_char,
        output: *const c_char,
        player: *const c_char,
        metadata: *const c_char,
        error: *mut c_char,
        capacity: usize,
        cancelled: extern "C" fn(*mut c_void) -> i32,
        context: *mut c_void,
    ) -> i32;
}

// Redirect to a local temporary file to avoid pipe deadlocks and unbounded captured output.
pub fn output_with_timeout(
    command: &mut Command,
    cancelled: Option<&dyn Fn() -> bool>,
) -> Result<Vec<u8>, String> {
    let path = std::env::temp_dir().join(format!("eth-command-{}.tmp", rand::random::<u64>()));
    let file = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    let error_path = path.with_extension("stderr");
    let error_file = match fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .open(&error_path)
    {
        Ok(file) => file,
        Err(error) => {
            drop(file);
            let _ = fs::remove_file(&path);
            return Err(error.to_string());
        }
    };
    let result = (|| {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut child = command
            .stdin(Stdio::null())
            .stdout(file.try_clone().map_err(|e| e.to_string())?)
            .stderr(error_file.try_clone().map_err(|e| e.to_string())?)
            .spawn()
            .map_err(|e| e.to_string())?;
        let start = Instant::now();
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {}
                Err(error) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(error.to_string());
                }
            }
            let timeout = if cancelled.is_some() { 120 } else { 5 };
            if start.elapsed() > Duration::from_secs(timeout) || cancelled.is_some_and(|f| f()) {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Command cancelled or timed out".into());
            }
            std::thread::sleep(Duration::from_millis(100));
        };
        let mut reader = &file;
        reader.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
        let mut bytes = Vec::new();
        reader
            .take(1024 * 1024)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if status.success() {
            Ok(bytes)
        } else {
            let mut errors = Vec::new();
            let mut reader = &error_file;
            reader.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
            reader
                .take(64 * 1024)
                .read_to_end(&mut errors)
                .map_err(|e| e.to_string())?;
            Err(format!(
                "Command failed ({}): {}",
                status.code().unwrap_or(-1),
                String::from_utf8_lossy(&errors).trim()
            ))
        }
    })();
    drop(file);
    drop(error_file);
    let _ = fs::remove_file(path);
    let _ = fs::remove_file(error_path);
    result
}

/// Windows refuses files with an active writer. On Unix, the native parser also
/// requires a finalized, finite container; the watcher verifies file stability.
pub fn idle_file(path: &Path) -> Result<fs::File, String> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1);
    }
    options.open(path).map_err(|e| e.to_string())
}

pub fn write_metadata(
    input: &Path,
    output: &Path,
    player: &str,
    metadata: &str,
    cancelled: &dyn Fn() -> bool,
) -> Result<(), String> {
    if cancelled() {
        return Err("Metadata disabled".into());
    }
    let encode = |value: &str| {
        CString::new(value).map_err(|_| "Invalid null byte in capture metadata".to_string())
    };
    let input = encode(input.to_str().ok_or("Non-UTF-8 capture path")?)?;
    let output_arg = encode(output.to_str().ok_or("Non-UTF-8 output path")?)?;
    let player = encode(player)?;
    let metadata = encode(metadata)?;
    struct Cancellation<'a>(&'a dyn Fn() -> bool);
    extern "C" fn check(context: *mut c_void) -> i32 {
        // C++ invokes this synchronously and never retains the borrowed context.
        let request = unsafe { &*(context as *const Cancellation<'_>) };
        i32::from(
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| (request.0)()))
                .unwrap_or(true),
        )
    }
    let request = Cancellation(cancelled);
    let mut error = [0 as c_char; 4096];
    // All input strings and the error buffer remain valid until the synchronous native call
    // returns. The C++ boundary catches every exception; the callback catches Rust panics.
    let code = unsafe {
        eth_capture_tag(
            input.as_ptr(),
            output_arg.as_ptr(),
            player.as_ptr(),
            metadata.as_ptr(),
            error.as_mut_ptr(),
            error.len(),
            check,
            &request as *const Cancellation<'_> as *mut c_void,
        )
    };
    if code != 0 {
        return Err(unsafe { CStr::from_ptr(error.as_ptr()) }
            .to_string_lossy()
            .into_owned());
    }
    if cancelled() {
        let _ = fs::remove_file(output);
        return Err("Metadata disabled".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn capture_invalid_video_keeps_original_and_no_output() {
        let directory =
            std::env::temp_dir().join(format!("eth-native-invalid-{}", rand::random::<u64>()));
        fs::create_dir_all(&directory).unwrap();
        let input = directory.join("source.mp4");
        let output = directory.join("output.mp4");
        fs::write(&input, b"original").unwrap();
        assert!(write_metadata(
            &input,
            &output,
            "Player",
            r#"{"session_player":"Player"}"#,
            &|| false
        )
        .is_err());
        assert_eq!(fs::read(&input).unwrap(), b"original");
        assert_eq!(fs::read_dir(&directory).unwrap().count(), 1);
        fs::remove_dir_all(directory).unwrap();
    }
    #[test]
    fn capture_compiled_native_writer_and_cancellation() {
        let directory =
            std::env::temp_dir().join(format!("eth-capture-José-{}", rand::random::<u64>()));
        fs::create_dir_all(&directory).unwrap();
        let input = directory.join("juego.mp4");
        let output = directory.join(".ethmeta-salida.mp4");
        // Minimal complete MP4 layout: native metadata edits must keep mdat and offsets intact.
        fn atom(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
            let mut data = ((body.len() + 8) as u32).to_be_bytes().to_vec();
            data.extend_from_slice(kind);
            data.extend_from_slice(body);
            data
        }
        let mut original = atom(b"ftyp", b"isom\0\0\0\0isom");
        original.extend(atom(b"mdat", b"media bytes"));
        original.extend(atom(b"moov", &atom(b"udta", &[])));
        fs::write(&input, &original).unwrap();
        let metadata = r#"{"session_player":"José","instance_id":"test","minecraft_uuid":"uuid"}"#;
        write_metadata(&input, &output, "José", metadata, &|| false).unwrap();
        assert_eq!(fs::read(&input).unwrap(), original);
        let tagged = fs::read(&output).unwrap();
        assert!(tagged
            .windows(metadata.len())
            .any(|window| window == metadata.as_bytes()));
        assert_eq!(fs::read_dir(&directory).unwrap().count(), 2);
        let cancelled = directory.join("cancelled.mp4");
        let calls = std::cell::Cell::new(0);
        assert!(write_metadata(&input, &cancelled, "José", metadata, &|| {
            calls.set(calls.get() + 1);
            calls.get() >= 3
        })
        .is_err());
        assert!(!cancelled.exists());
        fs::remove_dir_all(directory).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn capture_refuses_files_with_an_active_writer() {
        let path =
            std::env::temp_dir().join(format!("eth-open-video-{}.mp4", rand::random::<u64>()));
        let writer = fs::File::create(&path).unwrap();
        assert!(idle_file(&path).is_err());
        drop(writer);
        assert!(idle_file(&path).is_ok());
        fs::remove_file(path).unwrap();
    }
}
