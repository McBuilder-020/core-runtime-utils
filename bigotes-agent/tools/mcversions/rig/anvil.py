"""Lectura minima de regiones Anvil (.mca): cuenta apariciones de cadenas en los chunks descomprimidos."""
import glob, os, struct, zlib, gzip


def scan_region_file(path, needles):
    out = {}
    d = open(path, "rb").read()
    if len(d) < 8192:
        return out
    for i in range(1024):
        off = struct.unpack(">I", b"\0" + d[i * 4:i * 4 + 3])[0]
        if off == 0:
            continue
        pos = off * 4096
        if pos + 5 > len(d):
            continue
        ln = struct.unpack(">I", d[pos:pos + 4])[0]
        comp = d[pos + 4]
        raw = d[pos + 5:pos + 4 + ln]
        try:
            if comp == 2:
                nbt = zlib.decompress(raw)
            elif comp == 1:
                nbt = gzip.decompress(raw)
            elif comp == 3:
                nbt = raw
            else:
                continue   # lz4 y otros: no se usan en mundos por defecto
        except Exception:
            continue
        for n in needles:
            c = nbt.count(n.encode())
            if c:
                out[n] = out.get(n, 0) + c
    return out


def scan_world(world, needles):
    """{cadena: apariciones} en TODAS las regiones del mundo (region/, entities/, poi no cuenta, dimensiones...)."""
    total = {}
    for dp, dn, fn in os.walk(world):
        base = os.path.basename(dp)
        if base == "poi":
            continue
        for f in fn:
            if f.endswith(".mca") and (base in ("region", "entities")):
                for k, v in scan_region_file(os.path.join(dp, f), needles).items():
                    total[k] = total.get(k, 0) + v
    return total
