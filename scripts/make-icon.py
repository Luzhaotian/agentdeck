#!/usr/bin/env python3
"""Generate the AgentDeck app icon (1024x1024 PNG) with no third-party deps."""
import math
import struct
import zlib

SIZE = 1024
RADIUS = 224.0

def smoothstep(edge0: float, edge1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)

def rounded_rect_sdf(px: float, py: float, cx: float, cy: float, hw: float, hh: float, r: float) -> float:
    qx = abs(px - cx) - (hw - r)
    qy = abs(py - cy) - (hh - r)
    ax = max(qx, 0.0)
    ay = max(qy, 0.0)
    return math.hypot(ax, ay) + min(max(qx, qy), 0.0) - r

def pill_sdf(px: float, py: float, cx: float, cy: float, hw: float, hh: float) -> float:
    qx = abs(px - cx) - (hw - hh)
    qy = abs(py - cy)
    ax = max(qx, 0.0)
    return math.hypot(ax, qy) - hh

def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))

bg_top = (34, 38, 72)
bg_bottom = (82, 56, 110)
glow = (86, 70, 150)
pill_colors = [(235, 239, 255), (170, 185, 255), (126, 224, 200)]

pills = [
    (512.0, 336.0, 268.0, 52.0),
    (512.0, 470.0, 208.0, 52.0),
    (512.0, 604.0, 140.0, 52.0),
]

rows = []
for y in range(SIZE):
    row = bytearray()
    row.append(0)
    for x in range(SIZE):
        px, py = x + 0.5, y + 0.5
        d = rounded_rect_sdf(px, py, 512.0, 512.0, 512.0, 512.0, RADIUS)
        cov = 1.0 - smoothstep(-1.0, 1.0, d)
        if cov <= 0.0:
            row.extend((0, 0, 0, 0))
            continue

        t = (px + py) / (2.0 * SIZE)
        color = mix(bg_top, bg_bottom, t)
        gd = math.hypot(px - 300.0, py - 260.0)
        g = max(0.0, 1.0 - gd / 760.0) ** 2
        color = mix(color, glow, 0.55 * g)

        for (cx, cy, hw, hh), pc in zip(pills, pill_colors):
            pd = pill_sdf(px, py, cx, cy, hw, hh)
            pcov = 1.0 - smoothstep(-1.0, 1.0, pd)
            if pcov > 0.0:
                shade = mix(pc, (255, 255, 255), 0.18 * max(0.0, 1.0 - (py - (cy - hh)) / (2 * hh)))
                color = mix(color, shade, pcov)

        # inner rim highlight
        rim = 1.0 - smoothstep(0.0, 1.6, abs(d + 1.0))
        if rim > 0.0:
            color = mix(color, (255, 255, 255), 0.10 * rim)

        row.extend((int(color[0]), int(color[1]), int(color[2]), int(round(cov * 255))))
    rows.append(bytes(row))

raw = b"".join(rows)
compressed = zlib.compress(raw, 9)

def chunk(tag: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

png = b"\x89PNG\r\n\x1a\n"
png += chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0))
png += chunk(b"IDAT", compressed)
png += chunk(b"IEND", b"")

with open("app-icon.png", "wb") as f:
    f.write(png)

print("wrote app-icon.png", len(png), "bytes")
