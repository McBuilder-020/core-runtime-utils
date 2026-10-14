import subprocess, json, sys, os, time, shutil

VERS = sys.argv[1:]
ROOT = os.environ.get("ETH_MCVERS", r"X:\DOWNLOADS\_mcvers")
RIGS = os.path.join(ROOT, "rigs")
OUT = os.path.join(RIGS, "summary_content.jsonl")
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "build", "libs", "bigotes-agent.jar"))
SNAP = os.path.join(RIGS, "_agent", "agent-%d.jar" % int(time.time()))
os.makedirs(os.path.dirname(SNAP), exist_ok=True)
shutil.copy(SRC, SNAP)
os.environ["ETH_AGENT_JAR"] = SNAP
print("agente:", SNAP, flush=True)


def py(script, *args, timeout=900):
    return subprocess.run([sys.executable, os.path.join(HERE, script)] + list(args), capture_output=True, text=True, timeout=timeout)


def run(args):
    r = py("runrig.py", *args, timeout=600)
    try:
        return json.loads(r.stdout)
    except Exception:
        return {"error": (r.stdout + r.stderr)[-500:]}


for ver in VERS:
    t0 = time.time()
    res = {"version": ver}
    if not os.path.exists(os.path.join(RIGS, ver, "meta.json")):
        pr = py("mkrig.py", ver)
        if pr.returncode != 0:
            res["mkrig"] = (pr.stdout + pr.stderr)[-300:]
            open(OUT, "a", encoding="utf-8").write(json.dumps(res, ensure_ascii=False) + "\n")
            print(ver, "MKRIG FALLA", flush=True)
            continue
    pc = py("mkcontent.py", ver)
    scan_path = os.path.join(RIGS, ver, "_content_scan.json")
    if pc.returncode != 0 or not os.path.exists(scan_path):
        res["mkcontent"] = (pc.stdout + pc.stderr)[-400:]
        open(OUT, "a", encoding="utf-8").write(json.dumps(res, ensure_ascii=False) + "\n")
        print(ver, "MKCONTENT FALLA", flush=True)
        continue
    pristine = json.load(open(scan_path))
    res["pristine"] = pristine
    scen = {
        "cstrict": ["--mods", "off", "--world", "ContentWorld", "--fresh", "--testhide", "--stay", "15"],
        "chot": ["--mods", "on", "--hot", "10", "--world", "ContentWorld", "--fresh", "--testhide", "--stay", "28"],
        "cnormal": ["--mods", "on", "--world", "ContentWorld", "--fresh", "--testhide", "--stay", "12"],
    }
    for name, extra in scen.items():
        r = run([ver] + extra)
        lines = " | ".join(r.get("agentLines", []))
        clean = bool(r.get("agentInstalled")) and r.get("exit") == 0 and not r.get("crashReports") and not r.get("javaErrors") and not r.get("forcedKill")
        scan = r.get("scan")
        if name == "cstrict":
            ok = clean and scan == {} and "modo estricto (datos" in lines
        elif name == "chot":
            ok = clean and scan == {} and "barrido en caliente" in lines
        else:
            ok = clean and scan == pristine
        res[name] = {"ok": bool(ok), "scan": scan, "exit": r.get("exit"), "errors": r.get("javaErrors"), "crash": r.get("crashReports"),
                     "lines": None if ok else r.get("agentLines"), "error": r.get("error")}
    res["secs"] = int(time.time() - t0)
    open(OUT, "a", encoding="utf-8").write(json.dumps(res, ensure_ascii=False) + "\n")
    print(ver, {k: v["ok"] for k, v in res.items() if isinstance(v, dict) and "ok" in v}, flush=True)
