"""Prepara un banco de pruebas de UNA version de Minecraft con Fabric: librerias, Fabric Loader, Fabric API, mundo vanilla.

Uso: python mkrig.py <version>
Deja X:\\DOWNLOADS\\_mcvers\\rigs\\<version>\\ con: classpath.txt, game\\ (mods, saves\\RigWorld), jvm.txt, meta.json
"""
import json, os, sys, urllib.request, subprocess, time, shutil, hashlib, urllib.parse

ROOT = os.environ.get("ETH_MCVERS", r"X:\DOWNLOADS\_mcvers")
RIGS = os.path.join(ROOT, "rigs")
LIBS = os.path.join(RIGS, "_libs")
UA = {"User-Agent": "ethernal-dev-tooling/1.0"}
LOADER = "0.19.3"
APPDATA = os.environ["APPDATA"]
JAVA21 = os.path.join(APPDATA, ".ethernalclient", "runtime", "java21")
JAVA25 = os.path.join(APPDATA, ".ethernalclient", "runtime", "java25")


def find_java(major):
    base = JAVA25 if major >= 25 else JAVA21
    for dp, dn, fn in os.walk(base):
        if "java.exe" in fn and dp.endswith("bin"):
            return os.path.join(dp, "java.exe")
    raise SystemExit("no hay Java %s en %s" % (major, base))


def http(url, dest=None, sha1=None):
    if dest and os.path.exists(dest) and os.path.getsize(dest) > 0:
        return dest
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=180) as r:
        data = r.read()
    if sha1 and hashlib.sha1(data).hexdigest() != sha1:
        raise RuntimeError("sha1 distinto: " + url)
    if dest:
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        open(dest, "wb").write(data)
        return dest
    return data


def jget(url):
    return json.loads(http(url))


def allowed(rules):
    if not rules:
        return True
    ok = False
    for r in rules:
        osn = (r.get("os") or {}).get("name")
        if "features" in r:
            continue
        if osn is None or osn == "windows":
            ok = r["action"] == "allow"
    return ok


def maven_path(name):
    parts = name.split(":")
    g, a, v = parts[0], parts[1], parts[2]
    cls = "-" + parts[3] if len(parts) > 3 else ""
    return "%s/%s/%s/%s-%s%s.jar" % (g.replace(".", "/"), a, v, a, v, cls)


def main(ver):
    rig = os.path.join(RIGS, ver)
    os.makedirs(rig, exist_ok=True)
    man = jget("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json")
    entry = next(v for v in man["versions"] if v["id"] == ver)
    vj = jget(entry["url"])
    java_major = vj.get("javaVersion", {}).get("majorVersion", 21)
    cp = []
    # --- librerias de Mojang
    for lib in vj["libraries"]:
        if not allowed(lib.get("rules")):
            continue
        art = lib.get("downloads", {}).get("artifact")
        if not art:
            continue
        dest = os.path.join(LIBS, art["path"])
        http(art["url"], dest, art.get("sha1"))
        cp.append(dest)
    # --- Fabric Loader (perfil)
    prof = jget("https://meta.fabricmc.net/v2/versions/loader/%s/%s/profile/json" % (ver, LOADER))
    for lib in prof["libraries"]:
        dest = os.path.join(LIBS, maven_path(lib["name"]))
        http(lib["url"].rstrip("/") + "/" + maven_path(lib["name"]), dest)
        # Las librerias de Fabric mandan sobre las de Mojang con el mismo artefacto (ASM duplicado: Knot lo rechaza)
        key = os.path.dirname(os.path.dirname(dest))
        cp[:] = [c for c in cp if os.path.dirname(os.path.dirname(c)) != key or c == dest]
        cp.append(dest)
    # --- cliente
    client = os.path.join(ROOT, ver, "client.jar")
    if not os.path.exists(client):
        http(vj["downloads"]["client"]["url"], client, vj["downloads"]["client"]["sha1"])
    cp.append(client)
    # --- assets: solo el indice (los objetos faltantes solo dan avisos)
    aidx = vj["assetIndex"]
    assets = os.path.join(RIGS, "_assets")
    idx_path = http(aidx["url"], os.path.join(assets, "indexes", aidx["id"] + ".json"))
    # Las versiones nuevas se quedan en la pantalla de carga si faltan assets (fuentes, idioma, packs incluidos): se bajan todos
    # menos los sonidos (la mayor parte del peso y no hacen falta)
    index = json.load(open(idx_path, encoding="utf-8"))
    todo = [(k, o["hash"]) for k, o in index["objects"].items() if not k.startswith("minecraft/sounds/")]
    from concurrent.futures import ThreadPoolExecutor

    def get_obj(kv):
        h = kv[1]
        dest = os.path.join(assets, "objects", h[:2], h)
        if os.path.exists(dest):
            return
        http("https://resources.download.minecraft.net/%s/%s" % (h[:2], h), dest, h)
    with ThreadPoolExecutor(16) as ex:
        list(ex.map(get_obj, todo))
    # --- Fabric API
    game = os.path.join(rig, "game")
    mods = os.path.join(game, "mods")
    os.makedirs(mods, exist_ok=True)
    if not any(f.startswith("fabric-api") for f in os.listdir(mods)):
        q = "https://api.modrinth.com/v2/project/P7dR8mSH/version?game_versions=%s&loaders=%s" % (
            urllib.parse.quote(json.dumps([ver])), urllib.parse.quote(json.dumps(["fabric"])))
        vers = jget(q)
        if not vers:
            raise SystemExit("Fabric API no tiene build para " + ver)
        f = next(x for x in vers[0]["files"] if x["primary"])
        http(f["url"], os.path.join(mods, f["filename"]), f["hashes"]["sha1"])
    # --- argumentos de JVM que pide Mojang (26.x anade algunos)
    jvm = []
    for a in vj.get("arguments", {}).get("jvm", []):
        if isinstance(a, str):
            val = [a]
        elif allowed(a.get("rules")):
            val = a["value"] if isinstance(a["value"], list) else [a["value"]]
        else:
            continue
        for v in val:
            if "${classpath}" in v or "${natives_directory}" in v or v == "-cp" or "launcher" in v:
                continue
            jvm.append(v)
    # --- mundo vanilla con el SERVIDOR de esa version
    world = os.path.join(game, "saves", "RigWorld")
    if not os.path.exists(os.path.join(world, "level.dat")):
        srv_dir = os.path.join(rig, "_server")
        os.makedirs(srv_dir, exist_ok=True)
        sj = os.path.join(srv_dir, "server.jar")
        http(vj["downloads"]["server"]["url"], sj, vj["downloads"]["server"]["sha1"])
        open(os.path.join(srv_dir, "eula.txt"), "w").write("eula=true\n")
        open(os.path.join(srv_dir, "server.properties"), "w").write(
            "level-name=world\nonline-mode=false\nmax-tick-time=-1\nspawn-protection=0\ngamemode=creative\nlevel-type=minecraft\\:flat\ngenerate-structures=false\nview-distance=4\nsimulation-distance=4\nallow-flight=true\n")
        open(os.path.join(srv_dir, "server.properties"), "a").write("server-port=%d\n" % (26000 + sum(map(ord, ver)) % 900))
        java = find_java(java_major)
        p = subprocess.Popen([java, "-Xmx1G", "-jar", sj, "nogui"], cwd=srv_dir, stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        t0 = time.time()
        done = False
        for line in p.stdout:
            if "Done (" in line:
                done = True
                p.stdin.write("stop\n")
                p.stdin.flush()
            if time.time() - t0 > 240:
                break
        p.wait(timeout=120)
        if not done:
            raise SystemExit("el servidor no genero el mundo")
        shutil.copytree(os.path.join(srv_dir, "world"), world)
    meta = {"version": ver, "java": find_java(java_major), "javaMajor": java_major, "classpath": cp, "jvm": jvm,
            "assetIndex": aidx["id"], "assets": assets, "game": game, "mainClass": prof["mainClass"]}
    json.dump(meta, open(os.path.join(rig, "meta.json"), "w"), indent=1)
    print(ver, "listo:", len(cp), "jars en el classpath · java", java_major, "· jvm extra:", jvm)


if __name__ == "__main__":
    main(sys.argv[1])
