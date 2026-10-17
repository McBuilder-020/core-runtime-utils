#!/usr/bin/env python3
"""Hace que la WebKitGTK empaquetada en el AppImage lance SUS procesos auxiliares.

La libwebkit2gtk-4.1 que viaja en el AppImage es la de Ubuntu y lleva compilada la
ruta absoluta /usr/lib/x86_64-linux-gnu/webkit2gtk-4.1 para WebKitNetworkProcess,
WebKitWebProcess y el injected-bundle. Esa ruta solo existe en Debian/Ubuntu: en Arch,
Fedora, openSUSE... WebKit aborta al arrancar con "Unable to spawn a new child process"
y SIGTRAP. Si existe (Ubuntu con WebKit instalado), lanza los auxiliares DEL SISTEMA,
que pueden ser de otra versión que la librería empaquetada.

WEBKIT_EXEC_PATH no sirve: solo lo leen las builds de desarrollo de WebKit (la cadena
ni siquiera está en la librería). La técnica estándar de AppImage es cambiar "/usr" por
"././" (misma longitud, no mueve ningún offset del ELF): la ruta queda relativa y el
AppRun de AppImageKit (AppRun.wrapped) hace chdir("$APPDIR/usr") antes de lanzar el
launcher, así que resuelve a $APPDIR/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1, donde el
CI deja la carpeta entera de auxiliares. El launcher no cambia nunca de directorio.

Uso: patch-appimage-webkit.py <AppDir>   (falla con código != 0 si algo no cuadra)
"""
import sys
from pathlib import Path

OLD = b"/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1"
NEW = b"././/lib/x86_64-linux-gnu/webkit2gtk-4.1"
HELPERS = (
    "WebKitNetworkProcess",
    "WebKitWebProcess",
    "injected-bundle/libwebkit2gtkinjectedbundle.so",
)


def fail(message: str) -> None:
    print(f"ERROR: {message}", file=sys.stderr)
    sys.exit(1)


def main() -> None:
    if len(sys.argv) != 2:
        fail("uso: patch-appimage-webkit.py <AppDir>")
    assert len(OLD) == len(NEW)
    appdir = Path(sys.argv[1])

    libs = sorted(
        p for p in (appdir / "usr").rglob("libwebkit2gtk-4.1.so*")
        if p.is_file() and not p.is_symlink()
    )
    if not libs:
        fail(f"no hay libwebkit2gtk-4.1 en {appdir}/usr")

    for lib in libs:
        data = lib.read_bytes()
        found = data.count(OLD)
        if found == 0:
            if NEW in data:
                print(f"{lib}: ya estaba parcheada")
                continue
            fail(f"{lib}: no contiene {OLD.decode()}; ¿cambió la WebKit del runner?")
        patched = data.replace(OLD, NEW)
        if len(patched) != len(data) or OLD in patched:
            fail(f"{lib}: el parche no quedó limpio")
        lib.write_bytes(patched)
        print(f"{lib}: {found} rutas cambiadas a relativas ({NEW.decode()})")

    helpers_dir = appdir / "usr/lib/x86_64-linux-gnu/webkit2gtk-4.1"
    for name in HELPERS:
        helper = helpers_dir / name
        if not helper.is_file():
            fail(f"falta {helper}: la ruta parcheada no lo encontraría")
    print(f"auxiliares de WebKit presentes en {helpers_dir}")


if __name__ == "__main__":
    main()
