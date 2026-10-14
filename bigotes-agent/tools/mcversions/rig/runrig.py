"""Lanza el banco de una version con el agente y comprueba el ciclo de vida del mundo local.

Uso: python runrig.py <version> [--mods off|on] [--block] [--hot SEGS] [--stay SEGS] [--no-agent]
  --mods off : politica "apagar mods en singleplayer" activa desde el principio
  --hot S    : empieza con mods ON y a los S segundos de estar en el mundo apaga los mods
  --block    : politica "bloquear singleplayer"
"""
import hmac, hashlib, json, os, subprocess, sys, time, shutil, re, argparse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from anvil import scan_world

NEEDLES = ["minecraft:barrier", "minecraft:debug_stick", "minecraft:cow"]
TESTHIDE = ",".join(NEEDLES)

ROOT = os.environ.get("ETH_MCVERS", r"X:\DOWNLOADS\_mcvers")
KEY = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"
AGENT = os.environ.get("ETH_AGENT_JAR", os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "build", "libs", "bigotes-agent.jar")))
INSTANCE = "tests"


def write_policy(state, block, mods, rev):
    data = "v=1;rev=%d;block=%d;mods=%d;inst=%s" % (rev, block, mods, INSTANCE)
    mac = hmac.new(bytes.fromhex(KEY), data.encode(), hashlib.sha256).hexdigest()
    js = '{"v":1,"rev":%d,"block":%s,"mods":%s,"inst":"%s","mac":"%s"}' % (
        rev, "true" if block else "false", "true" if mods else "false", INSTANCE, mac)
    os.makedirs(state, exist_ok=True)
    tmp = os.path.join(state, "sp-policy.json.tmp")
    open(tmp, "w").write(js)
    os.replace(tmp, os.path.join(state, "sp-policy.json"))


def close_window(pid):
    subprocess.run(["powershell", "-NoProfile", "-Command",
                    "$p = Get-Process -Id %d -ErrorAction SilentlyContinue; if ($p) { [void]$p.CloseMainWindow() }" % pid],
                   capture_output=True)


def kill(pid):
    subprocess.run(["powershell", "-NoProfile", "-Command", "Stop-Process -Id %d -Force -ErrorAction SilentlyContinue" % pid], capture_output=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("version")
    ap.add_argument("--mods", default="on")
    ap.add_argument("--block", action="store_true")
    ap.add_argument("--hot", type=int, default=0)
    ap.add_argument("--stay", type=int, default=20)
    ap.add_argument("--no-agent", action="store_true")
    ap.add_argument("--world", default="RigWorld")
    ap.add_argument("--extra", default="")
    ap.add_argument("--testhide", action="store_true", help="trata glass/diamond/cow como contenido de un mod")
    ap.add_argument("--fresh", action="store_true", help="restaura el mundo desde _content_pristine antes de arrancar")
    a = ap.parse_args()
    rig = os.path.join(ROOT, "rigs", a.version)
    meta = json.load(open(os.path.join(rig, "meta.json")))
    state = os.path.join(rig, "state")
    log_agent = os.path.join(state, "bigotes-agent.log")
    os.makedirs(state, exist_ok=True)
    if os.path.exists(log_agent):
        os.remove(log_agent)
    rev = int(time.time() * 1000)
    write_policy(state, 1 if a.block else 0, 1 if (a.mods == "off" and not a.hot) else 0, rev)
    game = meta["game"]
    world_dir = os.path.join(game, "saves", a.world)
    if a.fresh:
        shutil.rmtree(world_dir, ignore_errors=True)
        shutil.copytree(os.path.join(rig, "_content_pristine"), world_dir)
    shutil.rmtree(os.path.join(game, "crash-reports"), ignore_errors=True)
    cmd = [meta["java"], "-Xmx2G"]
    if not a.no_agent:
        cmd += ["-javaagent:%s=%s" % (AGENT, state),
                "-Dethernal.sp.key=" + KEY, "-Dethernal.sp.instance=" + INSTANCE,
                "-Dethernal.mcversion=" + a.version, "-Dethernal.sp.experimental=true"]
    if a.testhide:
        cmd += ["-Dethernal.sp.testhide=" + TESTHIDE]
    cmd += a.extra.split() if a.extra else []
    cmd += ["-Dfabric.modsFolder=" + os.path.join(game, "mods")] + meta["jvm"]
    cmd += ["-cp", ";".join(meta["classpath"]), meta["mainClass"],
            "--username", "Dev", "--version", a.version, "--gameDir", game, "--assetsDir", meta["assets"],
            "--assetIndex", meta["assetIndex"], "--uuid", "00000000-0000-0000-0000-000000000001",
            "--accessToken", "0", "--userType", "legacy", "--width", "854", "--height", "480",
            "--quickPlaySingleplayer", a.world]
    out = open(os.path.join(rig, "run.log"), "w", encoding="utf-8", errors="replace")
    p = subprocess.Popen(cmd, cwd=game, stdout=out, stderr=subprocess.STDOUT)
    t0 = time.time()

    def agent_has(s):
        try:
            return s in open(log_agent, encoding="utf-8", errors="replace").read()
        except FileNotFoundError:
            return False

    started = False
    while time.time() - t0 < 240 and p.poll() is None:
        time.sleep(1)
        if agent_has("mundo local iniciado") or (a.block and agent_has("BLOQUEADO")):
            started = True
            break
    result = {"version": a.version, "started": started}
    if started and p.poll() is None:
        t1 = time.time()
        flipped = False
        while time.time() - t1 < a.stay and p.poll() is None:
            time.sleep(1)
            if a.hot and not flipped and time.time() - t1 >= a.hot:
                write_policy(state, 1 if a.block else 0, 1, rev + 1000)
                flipped = True
        if p.poll() is None:
            close_window(p.pid)
            for _ in range(90):
                if p.poll() is not None:
                    break
                time.sleep(1)
    if p.poll() is None:
        result["forcedKill"] = True
        kill(p.pid)
        p.wait(timeout=30)
    out.close()
    result["exit"] = p.returncode
    result["seconds"] = int(time.time() - t0)
    log = open(os.path.join(rig, "run.log"), encoding="utf-8", errors="replace").read()
    ag = open(log_agent, encoding="utf-8", errors="replace").read() if os.path.exists(log_agent) else ""
    result["crashReports"] = os.listdir(os.path.join(game, "crash-reports")) if os.path.isdir(os.path.join(game, "crash-reports")) else []
    result["agentInstalled"] = "control de singleplayer instalado" in ag
    result["agentLines"] = [l for l in ag.splitlines() if re.search(r"instalado|mundo|copia|quitad|barrido|BLOQUE|política|datos del|datapacks|no se pudo|falló|FALL|SIN |sin copia|cancelad|tabla|no tiene|no coincide|distinto", l)][:40]
    noise = ("Realms", "Error loading class", "authlib", "_assets", "InvalidCredentials", "MinecraftClientHttp", "Status: 401", "WindowsException", "sun.nio.fs", "at java.base", "at com.mojang.authlib", "at net.minecraft.client.multiplayer")
    result["javaErrors"] = [l[:200] for l in log.splitlines() if re.search(r"Exception|Game crashed|Failed to (start|load level)|VerifyError|NoSuchMethod|NoClassDef|AbstractMethodError", l)
                            and not any(n in l for n in noise) and not l.startswith("	at ")][:12]
    result["worldSaved"] = bool(re.search(r"All chunks are saved|Saving worlds|Saving chunks|All dimensions are saved", log))
    if a.testhide:
        result["scan"] = scan_world(world_dir, NEEDLES)
    print(json.dumps(result, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
