# Bigotes Anticheat

Proceso C++ nativo que sirve los mods cifrados al Fabric Loader fork por IPC.
Multi-plataforma (Windows / Linux / macOS).

Estado actual: **F1 — esqueleto funcional**.

- ✅ Build cross-platform con CMake + vcpkg
- ✅ Parsing de args (`--pipe-name`, `--auth-token`)
- ✅ Frame protocol (parse/serialize de mensajes binarios)
- ✅ Pipe server (Named Pipe en Windows / Unix Domain Socket en Linux/macOS)
- ✅ Eco PING → PONG funcional
- ⏳ HMAC del frame (F2)
- ⏳ Crypto AES-GCM / HKDF (F2)
- ⏳ Bundle `.ethmodpkg` (F2)
- ⏳ Loader fork talks to guardian (F3)
- ⏳ Anti-debug (F4)

---

## Build en Visual Studio

Asumiendo que ya tienes VS 2022 con:
- **Desktop development with C++**
- **vcpkg** (instalable desde el VS Installer → Individual components)
- **CMake tools for Windows**

### Opción A — Abrir como CMake folder (recomendado)

1. En VS: **File → Open → Folder…** → seleccionar `X:\DOWNLOADS\Ethernal-Client\guardian\`
2. VS detecta el `CMakeLists.txt` automáticamente.
3. Espera a que vcpkg descargue mbedTLS la primera vez (~2-5 min, una sola vez).
4. En la barra superior, asegúrate de que la configuración activa es **x64-Debug** o **x64-Release**.
5. **Build → Build All** (o `Ctrl+Shift+B`).
6. El binario sale en `out\build\<config>\bin\bigotes_anticheat.exe`.

### Opción B — Generar con CMake CLI + abrir el .sln

```powershell
cd X:\DOWNLOADS\Ethernal-Client\guardian
cmake -B build -G "Visual Studio 17 2022" -A x64
# CMake usa vcpkg si VCPKG_ROOT está seteado o si VS lo instaló
cmake --build build --config Release
# Resultado en build\bin\Release\bigotes_anticheat.exe
```

---

## Test manual del echo PING → PONG (F1)

Una vez compilado, arranca el guardian en una terminal:

```powershell
.\out\build\x64-Debug\bin\bigotes_anticheat.exe --pipe-name eth_test
```

Verás:
```
[bigote/info] Bigotes Anticheat 0.1.0 arrancando · pipe=eth_test
```

El pipe queda en `\\.\pipe\eth_test`. Para probar mandarle un PING manualmente
en otra terminal (PowerShell):

```powershell
$pipe = New-Object System.IO.Pipes.NamedPipeClientStream('.', 'eth_test', 'InOut')
$pipe.Connect(2000)
$bw = New-Object System.IO.BinaryWriter($pipe)
$br = New-Object System.IO.BinaryReader($pipe)

# Frame: magic "ETHC" + type 0x05 (PING) + flags 0x00 + length 0x00000000
$bw.Write([byte[]]@(0x45,0x54,0x48,0x43, 0x05, 0x00, 0x00,0x00,0x00,0x00))
$bw.Flush()

# Leer header de respuesta (10 bytes)
$resp = $br.ReadBytes(10)
$resp | ForEach-Object { '{0:X2}' -f $_ }
$pipe.Close()
```

Deberías ver `45 54 48 43 85 00 00 00 00 00` → magic "ETHC" + type `0x85` (PONG) +
flags `0x00` + length 0.

---

## Layout del repo

```
guardian/
├── CMakeLists.txt           ← build config
├── vcpkg.json               ← dependency manifest (mbedTLS)
├── README.md
├── include/eth/             ← public headers
│   ├── version.hpp
│   ├── log.hpp
│   └── ipc/
│       ├── frame.hpp
│       └── pipe_server.hpp
└── src/
    ├── main.cpp             ← entry point
    └── ipc/
        ├── frame.cpp        ← serialize/parse de frames
        └── pipe_server.cpp  ← Named Pipe (Win) / UDS (Linux/macOS)
```

Futuros directorios (F2/F3/F4):
```
src/
├── crypto/   ← HKDF, AES-GCM, HMAC
├── bundle/   ← .ethmodpkg reader, lazy decrypt
├── platform/ ← HWID, anti-debug
└── net/      ← HTTP client (libcurl o WinHTTP)
```

---

## CI

Por ahora, build manual local. En F5 integramos al workflow `.github/workflows/build.yml`
del launcher: matrix de 4 jobs (Win x64, Linux x64, macOS Intel, macOS ARM) que
buildean el guardian y lo cargan como artifact que el launcher consume en su
job de bundling.
