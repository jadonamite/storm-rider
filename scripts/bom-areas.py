#!/usr/bin/env python3
"""Builds data/bom-areas.json from the Bureau of Meteorology's district shapefiles.

Usage: python3 scripts/bom-areas.py <folder with IDM00001, IDM00007, IDM00014 .shp and .dbf>
Source: ftp://ftp.bom.gov.au/anon/home/adfd/spatial/
"""
import json, struct, sys, pathlib

TOLERANCE = 0.01  # degrees, about 1 km

def records(dbf):
    b = dbf.read_bytes()
    n, head, size = struct.unpack("<IHH", b[4:12])
    fields, o = [], 32
    while b[o] != 13:
        fields.append((b[o:o + 11].split(b"\0")[0].decode(), b[o + 16])); o += 32
    for i in range(n):
        rec, p, row = b[head + i * size:head + (i + 1) * size], 1, {}
        for name, length in fields:
            row[name] = rec[p:p + length].decode("latin1").strip(); p += length
        yield row

def shapes(shp):
    b, o = shp.read_bytes(), 100
    while o < len(b):
        length = struct.unpack(">I", b[o + 4:o + 8])[0] * 2
        c, o = b[o + 8:o + 8 + length], o + 8 + length
        if struct.unpack("<I", c[:4])[0] == 0:
            yield []; continue
        parts, points = struct.unpack("<II", c[36:44])
        starts = list(struct.unpack(f"<{parts}I", c[44:44 + 4 * parts])) + [points]
        base = 44 + 4 * parts
        xy = struct.unpack(f"<{2 * points}d", c[base:base + 16 * points])
        yield [[(xy[2 * i], xy[2 * i + 1]) for i in range(starts[k], starts[k + 1])] for k in range(parts)]

def simplify(pts, tol):
    keep = {0, len(pts) - 1}
    stack = [(0, len(pts) - 1)]
    while stack:
        a, z = stack.pop()
        (ax, ay), (zx, zy) = pts[a], pts[z]
        dx, dy = zx - ax, zy - ay
        L = dx * dx + dy * dy
        best, at = 0, None
        for i in range(a + 1, z):
            px, py = pts[i]
            t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L)) if L else 0
            d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if d > best:
                best, at = d, i
        if at is not None and best > tol * tol:
            keep.add(at); stack += [(a, at), (at, z)]
    return [pts[i] for i in sorted(keep)]

src = pathlib.Path(sys.argv[1])
areas = {}
for name in ("IDM00001", "IDM00007", "IDM00014"):
    for row, rings in zip(records(src / f"{name}.dbf"), shapes(src / f"{name}.shp")):
        for ring in rings:
            s = simplify(ring, TOLERANCE)
            if len(s) >= 4:
                areas.setdefault(row["AAC"], []).append([[round(x, 3), round(y, 3)] for x, y in s])
out = pathlib.Path(__file__).resolve().parent.parent / "data" / "bom-areas.json"
out.write_text(json.dumps(areas, separators=(",", ":")))
print(len(areas), "areas,", out.stat().st_size // 1024, "KB")
