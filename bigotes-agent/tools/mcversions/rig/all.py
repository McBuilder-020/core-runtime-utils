import subprocess, json, sys, os, time, shutil

VERS = sys.argv[1:]
ROOT = os.environ.get("ETH_MCVERS", r"X:\DOWNLOADS\_mcvers")
OUT = os.path.join(ROOT, "rigs", "summary.jsonl")
HERE = os.path.dirname(os.path.abspath(__file__))

# copia fija del agente para toda la tanda: si se recompila el jar mientras corre, las JVM no pierden clases a medias
SRC = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "build", "libs", "bigotes-agent.jar"))
SNAP = os.path.join(ROOT, "rigs", "_agent", "agent-%d.jar" % int(time.time()))
os.makedirs(os.path.dirname(SNAP), exist_ok=True)
shutil.copy(SRC, SNAP)
os.environ["ETH_AGENT_JAR"] = SNAP
print("agente:", SNAP, flush=True)


def run(args):
    r = subprocess.run([sys.executable, os.path.join(HERE, "runrig.py")] + args, capture_output=True, text=True, timeout=600)
    try:
        return json.loads(r.stdout)
    except Exception:
        return {"error": (r.stdout + r.stderr)[-500:]}


def verdict(name, r):
    lines = " | ".join(r.get("agentLines", []))
    ok = bool(r.get("agentInstalled")) and r.get("exit") == 0 and not r.get("crashReports") and not r.get("javaErrors") and not r.get("forcedKill")
    if name == "off":
        ok = ok and r.get("started") and "modo estricto (datos" in lines and "mundo local cerrado" in lines and r.get("worldSaved")
    elif name == "hot":
        ok = ok and r.get("started") and "barrido en caliente" in lines and "mundo local cerrado" in lines
    elif name == "block":
        ok = bool(r.get("agentInstalled")) and "BLOQUEADO" in lines and not r.get("crashReports")
    elif name == "on":
        ok = ok and r.get("started") and "mundo local cerrado" in lines and "mods activos" in lines
    return bool(ok)


for ver in VERS:
    t0 = time.time()
    res = {"version": ver}
    pr = subprocess.run([sys.executable, os.path.join(HERE, "mkrig.py"), ver], capture_output=True, text=True, timeout=900)
    if pr.returncode != 0:
        res["mkrig"] = (pr.stdout + pr.stderr)[-400:]
        open(OUT, "a", encoding="utf-8").write(json.dumps(res, ensure_ascii=False) + "\n")
        print(ver, "MKRIG FALLA", flush=True)
        continue
    scen = {"off": ["--mods", "off", "--stay", "15"], "hot": ["--mods", "on", "--hot", "10", "--stay", "28"],
            "block": ["--block"], "on": ["--mods", "on", "--stay", "12"]}
    for name, extra in scen.items():
        r = run([ver] + extra)
        ok = verdict(name, r)
        res[name] = {"ok": ok, "exit": r.get("exit"), "errors": r.get("javaErrors"), "crash": r.get("crashReports"),
                     "forcedKill": r.get("forcedKill"), "lines": None if ok else r.get("agentLines"), "error": r.get("error")}
    res["secs"] = int(time.time() - t0)
    open(OUT, "a", encoding="utf-8").write(json.dumps(res, ensure_ascii=False) + "\n")
    print(ver, {k: v["ok"] for k, v in res.items() if isinstance(v, dict)}, flush=True)
