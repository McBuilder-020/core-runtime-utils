import json, os, sys, urllib.request, concurrent.futures, hashlib

ROOT = os.environ.get("ETH_MCVERS", r"X:\DOWNLOADS\_mcvers")
os.makedirs(ROOT, exist_ok=True)
UA = {"User-Agent": "ethernal-dev-tooling/1.0"}

def get(url, dest, expect_sha1=None):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return "cached"
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".part"
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as f:
        h = hashlib.sha1()
        while True:
            b = r.read(1 << 20)
            if not b: break
            f.write(b); h.update(b)
    if expect_sha1 and h.hexdigest() != expect_sha1:
        os.remove(tmp)
        raise RuntimeError("sha1 distinto en " + url)
    os.replace(tmp, dest)
    return "ok"

def try_get(url, dest):
    try:
        return get(url, dest)
    except Exception as e:
        return "NO (%s)" % e

man = json.load(urllib.request.urlopen(urllib.request.Request("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json", headers=UA), timeout=60))
byid = {v["id"]: v for v in man["versions"]}
rel = [v["id"] for v in man["versions"] if v["type"] == "release"]
versions = rel[: rel.index("1.20.1") + 1][::-1]

def one(ver):
    out = []
    meta = json.load(urllib.request.urlopen(urllib.request.Request(byid[ver]["url"], headers=UA), timeout=60))
    d = meta["downloads"]
    c = d["client"]
    out.append("client:" + get(c["url"], os.path.join(ROOT, ver, "client.jar"), c["sha1"]))
    if "client_mappings" in d:
        m = d["client_mappings"]
        out.append("mojmap:" + get(m["url"], os.path.join(ROOT, ver, "client_mappings.txt"), m["sha1"]))
    else:
        out.append("mojmap:(no hay: sin ofuscar)")
    out.append("java:" + str(meta.get("javaVersion", {}).get("majorVersion")))
    out.append("inter:" + try_get("https://maven.fabricmc.net/net/fabricmc/intermediary/%s/intermediary-%s-v2.jar" % (ver, ver),
                                  os.path.join(ROOT, ver, "intermediary-v2.jar")))
    return ver, out

with concurrent.futures.ThreadPoolExecutor(4) as ex:
    for ver, out in ex.map(one, versions):
        print(ver, " | ".join(out), flush=True)

print(try_get("https://maven.fabricmc.net/net/fabricmc/tiny-remapper/0.10.4/tiny-remapper-0.10.4-fat.jar",
              os.path.join(ROOT, "tools", "tiny-remapper-fat.jar")))
