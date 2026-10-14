"""Crea en el banco de una version un mundo "ContentWorld" con contenido vanilla que el agente tratara como de un mod
(-Dethernal.sp.testhide=minecraft:barrier,minecraft:debug_stick,minecraft:cow): bloques, un cofre con items y una entidad.

Usa el SERVIDOR de esa version por consola (mismos comandos en 1.20.1 .. 26.3).
Uso: python mkcontent.py <version>
"""
import json, os, shutil, subprocess, sys, time

ROOT = os.environ.get("ETH_MCVERS", r"X:\DOWNLOADS\_mcvers")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from anvil import scan_world

COMMANDS = [
    "forceload add 0 0 16 16",
    "fill 2 -60 2 4 -60 4 minecraft:barrier",
    "setblock 6 -60 6 minecraft:chest",
    "item replace block 6 -60 6 container.0 with minecraft:debug_stick",
    "summon minecraft:cow 8 -60 8 {NoAI:1b,PersistenceRequired:1b}",
]
NEEDLES = ["minecraft:barrier", "minecraft:debug_stick", "minecraft:cow"]


def main(ver):
    rig = os.path.join(ROOT, "rigs", ver)
    meta = json.load(open(os.path.join(rig, "meta.json")))
    sj = os.path.join(rig, "_server", "server.jar")
    d = os.path.join(rig, "_server_content")
    shutil.rmtree(d, ignore_errors=True)
    os.makedirs(d)
    open(os.path.join(d, "eula.txt"), "w").write("eula=true\n")
    open(os.path.join(d, "server.properties"), "w").write(
        "level-name=world\nonline-mode=false\nmax-tick-time=-1\nspawn-protection=0\ngamemode=creative\nlevel-type=minecraft\\:flat\n"
        "generate-structures=false\nview-distance=4\nsimulation-distance=4\nspawn-monsters=false\nspawn-animals=true\n")
    open(os.path.join(d, "server.properties"), "a").write("server-port=%d\n" % (27000 + sum(map(ord, ver)) % 900))
    p = subprocess.Popen([meta["java"], "-Xmx1G", "-jar", sj, "nogui"], cwd=d, stdin=subprocess.PIPE,
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
    log = []
    state = {"done": False, "saved": False}
    import threading

    def reader():
        for line in p.stdout:
            log.append(line)
            if "Done (" in line:
                state["done"] = True
            if "Saved the game" in line or "Saved the world" in line:
                state["saved"] = True
    th = threading.Thread(target=reader, daemon=True)
    th.start()
    t0 = time.time()
    while not state["done"] and time.time() - t0 < 240 and p.poll() is None:
        time.sleep(1)
    if not state["done"]:
        raise SystemExit("el servidor no arranco")
    time.sleep(2)
    for c in COMMANDS:
        p.stdin.write(c + "\n"); p.stdin.flush()
        time.sleep(3 if c.startswith("forceload") else 1.5)
    time.sleep(2)
    p.stdin.write("save-all flush\n"); p.stdin.flush()
    t1 = time.time()
    while not state["saved"] and time.time() - t1 < 60:
        time.sleep(1)
    p.stdin.write("stop\n"); p.stdin.flush()
    p.wait(timeout=120)
    th.join(timeout=5)
    dest = os.path.join(rig, "game", "saves", "ContentWorld")
    shutil.rmtree(dest, ignore_errors=True)
    shutil.copytree(os.path.join(d, "world"), dest)
    pristine = os.path.join(rig, "_content_pristine")
    shutil.rmtree(pristine, ignore_errors=True)
    shutil.copytree(os.path.join(d, "world"), pristine)
    found = scan_world(dest, NEEDLES)
    json.dump(found, open(os.path.join(rig, "_content_scan.json"), "w"))
    print(ver, "ContentWorld listo. Contenido encontrado en el disco:", found)
    missing = [n for n in NEEDLES if n not in found]
    if missing:
        print("FALTAN en el mundo:", missing)
        print("".join(log[-25:]))
        sys.exit(2)


if __name__ == "__main__":
    main(sys.argv[1])
