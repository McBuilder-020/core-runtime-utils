"""Equivalente de mm.Mapping para las versiones SIN ofuscar (26.x): los nombres del jar ya son los de Mojang.

Lee las clases del client.jar con un lector minimo de .class y ofrece la misma interfaz que mm.Mapping (cls/method/field).
"""
import os, struct, zipfile

ROOT = os.environ.get("ETH_MCVERS", r"X:\DOWNLOADS\_mcvers")


def _u2(b, o):
    return struct.unpack(">H", b[o:o + 2])[0]


def _u4(b, o):
    return struct.unpack(">I", b[o:o + 4])[0]


def parse_class(b):
    assert _u4(b, 0) == 0xCAFEBABE
    n = _u2(b, 8)
    cp = [None] * n
    o = 10
    i = 1
    while i < n:
        t = b[o]
        if t == 1:
            ln = _u2(b, o + 1)
            cp[i] = ("u", b[o + 3:o + 3 + ln].decode("utf-8", "replace"))
            o += 3 + ln
        elif t in (3, 4):
            o += 5
        elif t in (5, 6):
            o += 9
            i += 1
        elif t in (7, 8, 16, 19, 20):
            cp[i] = ("r", _u2(b, o + 1))
            o += 3
        elif t in (9, 10, 11, 12, 17, 18):
            o += 5
        elif t == 15:
            o += 4
        else:
            raise ValueError("cp tag %d" % t)
        i += 1

    def utf(idx):
        return cp[idx][1]

    def cls(idx):
        return utf(cp[idx][1])
    access = _u2(b, o); o += 2
    this = cls(_u2(b, o)); o += 2
    sup = _u2(b, o); o += 2
    sup = cls(sup) if sup else None
    ni = _u2(b, o); o += 2
    ifs = []
    for _ in range(ni):
        ifs.append(cls(_u2(b, o))); o += 2

    def members(o):
        cnt = _u2(b, o); o += 2
        out = []
        for _ in range(cnt):
            acc = _u2(b, o); name = utf(_u2(b, o + 2)); desc = utf(_u2(b, o + 4)); ac = _u2(b, o + 6); o += 8
            for _ in range(ac):
                ln = _u4(b, o + 2); o += 6 + ln
            out.append((name, desc, acc))
        return out, o
    fields, o = members(o)
    methods, o = members(o)
    return {"name": this, "super": sup, "interfaces": ifs, "access": access, "fields": fields, "methods": methods}


def desc_types(desc):
    """descriptor -> (lista de tipos de argumento, tipo de retorno) con nombres tipo Mojang (con '.')"""
    def one(s, i):
        dims = 0
        while s[i] == "[":
            dims += 1; i += 1
        c = s[i]
        prim = {"V": "void", "I": "int", "J": "long", "Z": "boolean", "B": "byte", "C": "char", "S": "short", "F": "float", "D": "double"}
        if c in prim:
            t = prim[c]; i += 1
        else:
            j = s.index(";", i)
            t = s[i + 1:j].replace("/", "."); i = j + 1
        return t + "[]" * dims, i
    args = []
    i = 1
    while desc[i] != ")":
        t, i = one(desc, i)
        args.append(t)
    ret, _ = one(desc, i + 1)
    return args, ret


class Mapping26:
    def __init__(self, ver):
        self.ver = ver
        self.z = zipfile.ZipFile(os.path.join(ROOT, ver, "client.jar"))
        self.names = {n[:-6] for n in self.z.namelist() if n.endswith(".class")}
        self._cache = {}

    def _c(self, internal):
        if internal not in self.names:
            return None
        if internal not in self._cache:
            self._cache[internal] = parse_class(self.z.read(internal + ".class"))
        return self._cache[internal]

    def cls(self, mojname):
        internal = mojname.replace(".", "/")
        return internal if internal in self.names else None

    def _chain(self, internal):
        seen, order = set(), []
        def walk(n):
            if n is None or n in seen or n not in self.names:
                return
            seen.add(n); order.append(n)
            c = self._c(n)
            walk(c["super"])
            for i in c["interfaces"]:
                walk(i)
        walk(internal)
        return order

    def method(self, mojclass, name, args=None, ret=None, hint=None):
        internal = mojclass.replace(".", "/")
        out = []
        for owner in self._chain(internal):
            for mn, md, acc in self._c(owner)["methods"]:
                if mn != name:
                    continue
                a, r = desc_types(md)
                if args is not None and [x.split(".")[-1] for x in a] != [x.split(".")[-1] for x in args]:
                    continue
                if ret is not None and r.split(".")[-1] != ret:
                    continue
                if (mn, md) not in [(o[0], o[1]) for o in out]:
                    out.append((mn, md, a, r))
            if out:
                break   # el primero de la cadena (la clase mas especifica) que lo declara
        return out

    def field(self, mojclass, name):
        internal = mojclass.replace(".", "/")
        for owner in self._chain(internal):
            for fn, fd, acc in self._c(owner)["fields"]:
                if fn == name:
                    return fn
        return None

    def field_of_type(self, mojclass, mojtype):
        """nombre del campo de esa clase (o sus padres) cuyo tipo es mojtype"""
        want = "L" + mojtype.replace(".", "/") + ";"
        for owner in self._chain(mojclass.replace(".", "/")):
            for fn, fd, acc in self._c(owner)["fields"]:
                if fd == want:
                    return fn
        return None
