"""Composicion de mapeos: nombres de Mojang <-> nombres de Fabric (intermediary) de una version de Minecraft.

Mojmap (proguard):  net.minecraft.X -> obf:   y miembros con tipos Mojang
Tiny v2 (Fabric):   c obf inter / m desc obf inter / f desc obf inter   (desc con tipos ofuscados)
"""
import os, re, zipfile

ROOT = os.environ.get("ETH_MCVERS", r"X:\DOWNLOADS\_mcvers")
PRIM = {"void": "V", "int": "I", "long": "J", "boolean": "Z", "byte": "B", "char": "C", "short": "S", "float": "F", "double": "D"}


class Mapping:
    def __init__(self, ver):
        self.ver = ver
        self.moj2obf = {}
        self.obf2moj = {}
        self.moj = {}      # mojClass -> {'obf':, 'methods': [(ret,name,[args],obfname)], 'fields': [(type,name,obfname)]}
        self.cls_i = {}    # obf -> inter
        self.cls_o = {}    # inter -> obf
        self.meth_i = {}   # (obfclass, obfname, obfdesc) -> internm
        self.field_i = {}  # (obfclass, obfname) -> internm
        self.by_sig = {}   # (obfname, obfdesc) -> {intermediary names}  (metodos heredados: el tiny solo los lista en la clase que los declara)
        self._load_moj()
        self._load_tiny()

    def _load_moj(self):
        cur = None
        for line in open(os.path.join(ROOT, self.ver, "client_mappings.txt"), encoding="utf-8"):
            if line.startswith("#") or not line.strip():
                continue
            if not line.startswith(" "):
                m = re.match(r"(\S+) -> (\S+):", line)
                cur = {"obf": m.group(2), "methods": [], "fields": []}
                self.moj[m.group(1)] = cur
                self.moj2obf[m.group(1)] = m.group(2)
                self.obf2moj[m.group(2)] = m.group(1)
                continue
            s = line.strip()
            m = re.match(r"(?:\d+:\d+:)?(\S+) (\w+|<init>|<clinit>)\((.*)\)(?::\d+:\d+)? -> (\S+)", s)
            if m:
                args = [a for a in m.group(3).split(",") if a]
                cur["methods"].append((m.group(1), m.group(2), args, m.group(4)))
                continue
            m = re.match(r"(\S+) (\S+) -> (\S+)", s)
            if m:
                cur["fields"].append((m.group(1), m.group(2), m.group(3)))

    def _load_tiny(self):
        z = zipfile.ZipFile(os.path.join(ROOT, self.ver, "intermediary-v2.jar"))
        cur = None
        for line in z.read("mappings/mappings.tiny").decode("utf-8").splitlines()[1:]:
            if line.startswith("c\t"):
                _, o, i = line.split("\t")[:3]
                self.cls_i[o] = i
                self.cls_o[i] = o
                cur = o
            elif line.startswith("\tm\t"):
                _, _, desc, o, i = line.split("\t")[:5]
                self.meth_i[(cur, o, desc)] = i
                self.by_sig.setdefault((o, desc), set()).add(i)
            elif line.startswith("\tf\t"):
                _, _, desc, o, i = line.split("\t")[:5]
                self.field_i[(cur, o)] = i

    # ---- tipos
    def obf_desc_type(self, t):
        """tipo Mojang -> descriptor ofuscado"""
        dims = 0
        while t.endswith("[]"):
            dims += 1
            t = t[:-2]
        if t in PRIM:
            d = PRIM[t]
        elif t in self.moj2obf:
            d = "L%s;" % self.moj2obf[t].replace(".", "/")
        else:
            d = "L%s;" % t.replace(".", "/")
        return "[" * dims + d

    def to_inter_desc(self, obf_desc):
        def conv(m):
            c = m.group(1)
            return "L%s;" % self.cls_i.get(c, c)
        return re.sub(r"L([^;]+);", conv, obf_desc)

    # ---- resolucion Mojang -> intermediary
    def cls(self, mojname):
        """nombre interno con '/' en intermediary de una clase Mojang"""
        obf = self.moj2obf.get(mojname)
        if obf is None:
            return None
        return self.cls_i.get(obf.replace(".", "/"), obf.replace(".", "/"))

    def method(self, mojclass, name, args=None, ret=None, hint=None):
        """Lista de (internm, desc_inter, argsMoj, retMoj) de los metodos Mojang de esa clase con ese nombre (filtrando por args/ret si se dan)."""
        c = self.moj.get(mojclass)
        if not c:
            return []
        obfc = c["obf"].replace(".", "/")
        out = []
        for r, n, a, on in c["methods"]:
            if n != name:
                continue
            if args is not None and [x.split(".")[-1] for x in a] != [x.split(".")[-1] for x in args]:
                continue
            if ret is not None and r.split(".")[-1] != ret:
                continue
            odesc = "(" + "".join(self.obf_desc_type(x) for x in a) + ")" + self.obf_desc_type(r)
            inter = self.meth_i.get((obfc, on, odesc))
            if inter is None:
                cand = self.by_sig.get((on, odesc), set())
                inter = next(iter(cand)) if len(cand) == 1 else (hint if hint in cand else on)
            out.append((inter, self.to_inter_desc(odesc), a, r))
        return out

    def field(self, mojclass, name):
        c = self.moj.get(mojclass)
        if not c:
            return None
        obfc = c["obf"].replace(".", "/")
        for t, n, on in c["fields"]:
            if n == name:
                return self.field_i.get((obfc, on), on)
        return None

    # ---- inverso: intermediary -> Mojang
    def moj_class(self, inter_internal):
        o = self.cls_o.get(inter_internal, inter_internal)
        return self.obf2moj.get(o.replace("/", "."), None)

    def moj_method(self, inter_cls, inter_name):
        o = self.cls_o.get(inter_cls, inter_cls)
        mc = self.obf2moj.get(o.replace("/", "."))
        if not mc:
            return None
        res = []
        for r, n, a, on in self.moj[mc]["methods"]:
            odesc = "(" + "".join(self.obf_desc_type(x) for x in a) + ")" + self.obf_desc_type(r)
            if self.meth_i.get((o, on, odesc), on) == inter_name:
                res.append("%s %s(%s)" % (r, n, ",".join(a)))
        return mc, res

    def moj_field(self, inter_cls, inter_name):
        o = self.cls_o.get(inter_cls, inter_cls)
        mc = self.obf2moj.get(o.replace("/", "."))
        if not mc:
            return None
        for t, n, on in self.moj[mc]["fields"]:
            if self.field_i.get((o, on), on) == inter_name:
                return mc, "%s %s" % (t, n)
        return mc, None
