//! Aplica dark title bar (y transparencia donde se pueda) a la ventana de
//! Minecraft después del spawn de Java.
//!
//! La ventana de Minecraft NO la dibuja Minecraft ni la JVM — la dibuja el OS.
//! Para "hacerla negra con transparencia" hay que hablar con APIs nativas del
//! sistema. Cada plataforma es distinta:
//!
//! - Windows 11/10: `DwmSetWindowAttribute(DWMWA_USE_IMMERSIVE_DARK_MODE)` →
//!   title bar dark inmediato. Para Win11 podemos sumar `DWMWA_SYSTEMBACKDROP_
//!   TYPE = MICA` para transparencia real estilo Acrylic. Buscamos el HWND de
//!   Minecraft via EnumWindows + GetWindowThreadProcessId(pid).
//!
//! - macOS: el title bar es de NSWindow. Para cambiar su appearance hay que
//!   correr código DENTRO del proceso (vía JNI/Cocoa). Desde fuera (launcher)
//!   solo podemos pasar JVM args que algunos backends LWJGL respetan
//!   (`apple.awt.application.appearance`). Es best-effort; con Minecraft puro
//!   GLFW probablemente no aplique. Lo seteamos en el Command env antes del
//!   spawn (NO en este módulo — lib.rs maneja el env del Command).
//!
//! - Linux: el WM (mutter / kwin / sway / etc) dibuja el title bar según el
//!   tema del usuario. NO hay forma de forzarlo desde la app sin permisos
//!   raros del WM. Best-effort: `GTK_THEME_VARIANT=dark` env var hace que
//!   algunos WMs (GNOME) usen variante oscura del tema. Lo seteamos en el
//!   Command env (NO en este módulo).
//!
//! Conclusión: este módulo solo tiene implementación REAL en Windows. Para
//! Mac/Linux el tweak se hace via env del spawn en lib.rs.

/// Lanza un thread daemon que espera a que la ventana de Minecraft aparezca
/// para el PID dado y aplica los atributos DWM (Windows). En Mac/Linux no
/// hace nada — el tweak best-effort se hace via env vars antes del spawn.
pub fn apply_after_spawn(_pid: u32) {
    #[cfg(windows)]
    {
        std::thread::spawn(move || apply_windows_loop(_pid));
    }
}

#[cfg(windows)]
fn apply_windows_loop(pid: u32) {
    // Probamos INMEDIATAMENTE — si la ventana ya está creada al llegar acá,
    // evitamos el delay de 1s del primer iter. Solo si falla entramos al poll.
    if apply_to_pid_once(pid) {
        return;
    }
    // Minecraft puede tardar varios segundos en crear su ventana visible
    // (carga LWJGL, GLFW, contexto OpenGL, splash). Reintentamos cada 1s
    // hasta 60s para no perder el applied en máquinas lentas.
    for _ in 0..60 {
        std::thread::sleep(std::time::Duration::from_secs(1));
        if apply_to_pid_once(pid) {
            // Aplicamos UNA VEZ y salimos. Si Minecraft crea ventanas extra
            // después (popup de crash, etc), no las tocamos.
            return;
        }
    }
    println!("[mc-window-style] no se encontró ventana GLFW del PID {} en 60s, salgo", pid);
}

// ============================================================================
// SetWindowCompositionAttribute (UNDOCUMENTED) — override para black+transparent
// ============================================================================
//
// El API DwmSetWindowAttribute documented NO permite "negro 100% + transparencia"
// simultáneo (caption_color opaco overridea el backdrop). La forma que usa
// PowerToys / FluentReveal / window-vibrancy para lograrlo es vía el API
// undocumented `SetWindowCompositionAttribute` de user32.dll, con un struct
// ACCENT_POLICY que SÍ acepta alpha channel en el color.
//
// Caveats honestos (del workflow research):
// - MS Learn declara "End of client support: Windows 7" → no es API estable
//   técnicamente, pero LLEVA funcionando desde Win10 1607 sin romperse.
// - En Win11 22H2+ requiere AccentFlags = 0x2 (ACCENT_FLAG_ENABLE_GRADIENT_COLOR)
//   o el tint negro se ignora.
// - GradientColor format: ABGR (0xAABBGGRR). Para "negro 50% alpha" = 0x80000000.
// - alpha = 0 desactiva el efecto. Mínimo 0x01.
// - Causa lag al mover/redimensionar la ventana (regresión MS desde Win10 1903).
// - Si Minecraft pintaba el title bar via OpenGL (lo que pasa con
//   DwmExtendFrame(-1,-1,-1,-1)), el effect queda invisible. Por eso este
//   módulo usa margins {0,0,0,0} → DwmExtendFrame es NO-OP y el title bar
//   queda en non-client area donde DWM SÍ puede pintar el acrylic.
//
// Si SetWindowCompositionAttribute falla (Win7 < 1607, OS futuro que lo
// quitó), GetProcAddress devuelve None y ESTE call es NO-OP → fallback al
// caption_color sólido que sigue seteado.
#[cfg(windows)]
unsafe fn apply_acrylic_accent_blackish(hwnd: windows::Win32::Foundation::HWND) {
    use core::ffi::c_void;
    use core::mem::{size_of, transmute};
    use windows::core::{s, w};
    use windows::Win32::Foundation::{BOOL, HWND};
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

    #[repr(C)]
    struct AccentPolicy {
        state: u32,
        flags: u32,
        gradient_color: u32, // ABGR (0xAABBGGRR), NO ARGB
        animation_id: u32,
    }

    #[repr(C)]
    struct WindowCompositionAttribData {
        attrib: u32,
        pv_data: *mut c_void,
        cb_data: usize,
    }

    type SwcaFn =
        unsafe extern "system" fn(HWND, *mut WindowCompositionAttribData) -> BOOL;

    let user32 = match LoadLibraryW(w!("user32.dll")) {
        Ok(h) => h,
        Err(e) => {
            println!("[mc-window-style] load user32.dll fail: {:?}", e);
            return;
        }
    };
    let proc = GetProcAddress(user32, s!("SetWindowCompositionAttribute"));
    let proc = match proc {
        Some(p) => p,
        None => {
            println!("[mc-window-style] SetWindowCompositionAttribute no exportado (Win7 < 1607 o build futuro lo quitó) → skip acrylic override");
            return;
        }
    };
    let swca: SwcaFn = transmute(proc);

    // ACCENT_ENABLE_ACRYLICBLURBEHIND = 4 — acrylic real con blur en tiempo real.
    // AccentFlags = 0x2 (ACCENT_FLAG_ENABLE_GRADIENT_COLOR) — REQUERIDO en Win11
    //   22H2+ para que el tint del GradientColor se respete (sin este bit el OS
    //   ignora el color y sale gris).
    // GradientColor = 0x80000000 — ABGR: A=0x80 (50% alpha), B=0x00, G=0x00,
    //   R=0x00 → negro a 50% transparente. Este es el sweet spot de
    //   electron-acrylic-window / window-vibrancy. Subirlo a 0x99 da más
    //   negro/menos transparencia; bajarlo a 0x66 da más transparencia.
    let mut accent = AccentPolicy {
        state: 4,
        flags: 2,
        gradient_color: 0x80000000,
        animation_id: 0,
    };
    let mut data = WindowCompositionAttribData {
        attrib: 19, // WCA_ACCENT_POLICY
        pv_data: &mut accent as *mut _ as *mut c_void,
        cb_data: size_of::<AccentPolicy>(),
    };
    let result = swca(hwnd, &mut data);
    if result.0 != 0 {
        println!(
            "[mc-window-style] SetWindowCompositionAttribute(ACRYLIC, alpha=0x80) OK HWND={:?}",
            hwnd.0
        );
    } else {
        println!(
            "[mc-window-style] SetWindowCompositionAttribute fail HWND={:?} (rare; OS rechazó)",
            hwnd.0
        );
    }
}

#[cfg(windows)]
fn apply_to_pid_once(pid: u32) -> bool {
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows::Win32::Graphics::Dwm::{
        DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMSBT_MAINWINDOW,
        DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_SYSTEMBACKDROP_TYPE,
        DWMWA_TEXT_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_WINDOW_CORNER_PREFERENCE,
        DWMWCP_ROUND,
    };
    use windows::Win32::UI::Controls::MARGINS;
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowTextW, GetWindowThreadProcessId,
        IsWindowVisible,
    };

    struct Ctx {
        target_pid: u32,
        hwnds: Vec<isize>,
    }

    unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut Ctx);
        // Solo ventanas visibles — Java spawnea ventanas invisibles para AWT
        // (Toolkit, etc.) que NO son la de Minecraft.
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut window_pid: u32 = 0;
        let _ = GetWindowThreadProcessId(hwnd, Some(&mut window_pid as *mut u32));
        if window_pid != ctx.target_pid {
            return BOOL(1);
        }

        // Filtramos por className — Minecraft (LWJGL/GLFW) usa "GLFW30".
        // Rechazamos las ventanas AWT/Swing/Toolkit que Java crea aparte
        // (SunAwtFrame, SunAwtWindow, etc.) que SÍ pueden estar visibles
        // momentáneamente y robarían el match.
        let mut class_buf = [0u16; 256];
        let class_len = GetClassNameW(hwnd, &mut class_buf);
        let class_name = String::from_utf16_lossy(&class_buf[..class_len as usize]);
        if class_name.starts_with("SunAwt") || class_name.contains("AwtWindow") {
            return BOOL(1);
        }

        // Doble check con título — la ventana real tiene título no vacío
        // ("Minecraft 1.x" / "En La Mira" / etc). Toolkit windows vienen sin
        // título → rechazar.
        let mut title_buf = [0u16; 512];
        let title_len = GetWindowTextW(hwnd, &mut title_buf);
        let title = String::from_utf16_lossy(&title_buf[..title_len as usize]);
        if title.is_empty() {
            return BOOL(1);
        }

        println!(
            "[mc-window-style] candidato HWND={:?} class='{}' title='{}'",
            hwnd.0, class_name, title
        );
        ctx.hwnds.push(hwnd.0 as isize);
        BOOL(1)
    }

    let mut ctx = Ctx {
        target_pid: pid,
        hwnds: Vec::new(),
    };
    unsafe {
        let _ = EnumWindows(Some(enum_cb), LPARAM(&mut ctx as *mut _ as isize));
    }

    if ctx.hwnds.is_empty() {
        return false;
    }

    // COLORREF format: 0x00BBGGRR (NO ARGB). Negro = 0x000000, Blanco = 0xFFFFFF.
    // DWMWA_COLOR_NONE = 0xFFFFFFFE (borderless), DWMWA_COLOR_DEFAULT = 0xFFFFFFFF.
    let dark_on: BOOL = BOOL(1);
    // CAPTION COLOR = DWMWA_COLOR_NONE (0xFFFFFFFE) — le decimos a DWM
    // "no pintes el caption color tuyo, deja que el backdrop / acrylic
    // accent muestre". Con caption_color = 0x000000 opaco (lo que teníamos)
    // tapábamos el SetWindowCompositionAttribute Acrylic y el efecto
    // black-with-transparency quedaba invisible. Ahora la transparencia
    // SÍ se ve. El "negro" sale del GradientColor=0x80000000 del Accent
    // policy (alpha 50% sobre negro) en vez de venir del caption_color.
    let caption_none: u32 = 0xFFFFFFFE;
    let text_white: u32 = 0x00FFFFFF;        // texto del título BLANCO sobre el acrylic
    let border_none: u32 = 0xFFFFFFFE;       // DWMWA_COLOR_NONE → sin borde visible
    // DWMSBT_MAINWINDOW = Mica. Microsoft lo recomienda para main windows
    // (Acrylic está explícitamente marcado solo para transient/popups). En
    // dark mode Mica da casi negro con un sutil tint del wallpaper. Es lo
    // MÁS cerca a "negro con transparencia" que el DWM permite para una
    // ventana opaca de OpenGL como Minecraft.
    let backdrop_mica: i32 = DWMSBT_MAINWINDOW.0;
    let corner_round: i32 = DWMWCP_ROUND.0;
    // MARGINS {0,0,0,0} — NO extender el frame. Con {-1,-1,-1,-1} el title bar
    // pasaba a ser parte del client area, y entonces el OpenGL framebuffer
    // de Minecraft (que pinta sobre TODO el client) tapaba también el
    // acrylic del title bar. Con {0,0,0,0} el title bar queda en non-client
    // area donde DWM SÍ puede pintar el acrylic del SetWindowComposition-
    // Attribute call y se ve la transparencia.
    let margins = MARGINS {
        cxLeftWidth: 0,
        cxRightWidth: 0,
        cyTopHeight: 0,
        cyBottomHeight: 0,
    };

    for raw_hwnd in &ctx.hwnds {
        let hwnd = HWND(*raw_hwnd as *mut std::ffi::c_void);
        unsafe {
            // 1) DARK MODE — PREREQ. Habilita el modo immersive que es
            //    requisito para que los caption/text/border color attrs
            //    se respeten. Win10 1809+ y Win11.
            if let Err(e) = DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE,
                &dark_on as *const _ as *const _,
                std::mem::size_of::<BOOL>() as u32,
            ) {
                println!("[mc-window-style] dark_mode fail HWND={:?}: {:?}", hwnd.0, e);
            }

            // 2) EXTEND FRAME — margins {0,0,0,0} (no-op explícito). Antes
            //    probé {-1,-1,-1,-1} para "extender frame" pero eso ponía el
            //    title bar dentro del client area donde el OpenGL de
            //    Minecraft lo tapaba. El no-op deja el title bar en non-
            //    client area donde DWM SÍ puede pintar el acrylic accent.
            if let Err(e) = DwmExtendFrameIntoClientArea(hwnd, &margins as *const _) {
                println!("[mc-window-style] extend_frame fail HWND={:?}: {:?}", hwnd.0, e);
            }

            // 2.5) ACRYLIC ACCENT vía SetWindowCompositionAttribute (UNDOCUMENTED).
            //      Este es el override del workflow — usa el API que PowerToys /
            //      FluentReveal usan para conseguir black-with-alpha real en el
            //      title bar. Pinta acrylic con alpha=0x80 sobre negro.
            //      Si SetWindowCompositionAttribute no está disponible (Win7
            //      pre-1607, build futuro que lo quitó), es NO-OP y caemos al
            //      caption_color = COLOR_NONE que deja el dark mode default.
            apply_acrylic_accent_blackish(hwnd);

            // 3) BACKDROP Mica — sutilmente translúcido con tint del wallpaper.
            //    Es la opción OFICIAL de MS para main windows; Acrylic estaba
            //    rejected silenciosamente para ventanas largas como Minecraft.
            //    Win10 / 21H2 (build < 22621) cae a E_INVALIDARG → solo queda
            //    el dark mode, que igual es mejor que nada.
            if let Err(e) = DwmSetWindowAttribute(
                hwnd,
                DWMWA_SYSTEMBACKDROP_TYPE,
                &backdrop_mica as *const _ as *const _,
                std::mem::size_of::<i32>() as u32,
            ) {
                println!("[mc-window-style] mica backdrop fail (probable Win10/21H2) HWND={:?}: {:?}", hwnd.0, e);
            } else {
                println!("[mc-window-style] mica backdrop OK HWND={:?} → si NO se ve translúcido, revisa Settings→Personalización→Colores→'Efectos de transparencia' ON, y Configuración→Sistema→Batería→Battery Saver OFF", hwnd.0);
            }

            // 4) CAPTION COLOR = COLOR_NONE (0xFFFFFFFE) — instruimos a DWM
            //    "no pintes tu propio caption color encima del acrylic". Sin
            //    esto, DWM pintaba el dark mode default (gris) sobre el
            //    acrylic accent y nos quedábamos sin transparencia. El
            //    "negro" del título ahora viene del Accent GradientColor
            //    (negro 50% alpha) en vez del caption_color opaco.
            if let Err(e) = DwmSetWindowAttribute(
                hwnd,
                DWMWA_CAPTION_COLOR,
                &caption_none as *const _ as *const _,
                std::mem::size_of::<u32>() as u32,
            ) {
                println!("[mc-window-style] caption_color fail (probable Win10) HWND={:?}: {:?}", hwnd.0, e);
            }

            // 5) TEXT COLOR BLANCO — CRÍTICO después de caption negro,
            //    si no el título queda negro sobre negro = invisible.
            if let Err(e) = DwmSetWindowAttribute(
                hwnd,
                DWMWA_TEXT_COLOR,
                &text_white as *const _ as *const _,
                std::mem::size_of::<u32>() as u32,
            ) {
                println!("[mc-window-style] text_color fail HWND={:?}: {:?}", hwnd.0, e);
            }

            // 6) BORDER sin color — look limpio sin marco sólido.
            if let Err(e) = DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                &border_none as *const _ as *const _,
                std::mem::size_of::<u32>() as u32,
            ) {
                println!("[mc-window-style] border_color fail HWND={:?}: {:?}", hwnd.0, e);
            }

            // 7) Esquinas redondeadas Win11 — toque Fluent. Best-effort.
            if let Err(e) = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &corner_round as *const _ as *const _,
                std::mem::size_of::<i32>() as u32,
            ) {
                println!("[mc-window-style] corner_round fail HWND={:?}: {:?}", hwnd.0, e);
            }

            println!(
                "[mc-window-style] applied dark+accent_acrylic_blackish+mica+text_white a HWND={:?}",
                hwnd.0
            );
        }
    }
    true
}
