import re, sys, os
ROOT = os.environ.get("ETH_MCVERS", r"X:\DOWNLOADS\_mcvers")
VERS = "1.20.1 1.20.2 1.20.3 1.20.4 1.20.5 1.20.6 1.21 1.21.1 1.21.2 1.21.3 1.21.4 1.21.5 1.21.6 1.21.7 1.21.8 1.21.9 1.21.10 1.21.11".split()

def parse(ver):
    """clases: moj -> {'obf':..., 'methods':[(ret,name,args)], 'fields':[(type,name)]}"""
    cls = {}
    cur = None
    for line in open(os.path.join(ROOT, ver, "client_mappings.txt"), encoding="utf-8"):
        if line.startswith("#") or not line.strip():
            continue
        if not line.startswith(" "):
            m = re.match(r"(\S+) -> (\S+):", line)
            cur = {"obf": m.group(2), "methods": [], "fields": []}
            cls[m.group(1)] = cur
        else:
            s = line.strip()
            m = re.match(r"(?:\d+:\d+:)?(\S+) (\w+|<init>)\((.*)\)(?::\d+:\d+)? -> (\S+)", s)
            if m:
                cur["methods"].append((m.group(1), m.group(2), m.group(3)))
                continue
            m = re.match(r"(\S+) (\S+) -> (\S+)", s)
            if m:
                cur["fields"].append((m.group(1), m.group(2)))
    return cls

def show(cls, cname, pat):
    c = cls.get(cname)
    if not c:
        return ["(clase no existe)"]
    out = []
    for ret, name, args in c["methods"]:
        if re.search(pat, name):
            out.append("%s %s(%s)" % (ret.split(".")[-1], name, ",".join(a.split(".")[-1] for a in args.split(",") if a)))
    for t, n in c["fields"]:
        if re.search(pat, n):
            out.append("campo %s %s" % (t.split(".")[-1], n))
    return out or ["(sin coincidencias)"]

if __name__ == "__main__":
    cname, pat = sys.argv[1], sys.argv[2]
    prev = None
    for v in VERS:
        r = show(parse(v), cname, pat)
        key = "\n".join(sorted(r))
        if key == prev:
            print("%s = igual que antes" % v)
        else:
            print("%s:" % v)
            for l in r:
                print("    " + l)
        prev = key
