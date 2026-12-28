#!/usr/bin/env python3
"""Convert IMS composite radar PNGs into the light radar-frames feed.

The site reads this feed only when the oasis deck radar panel is opened:

  radar_live/frames/manifest.json
  radar_live/frames/YYYYMMDDHHMM.png

Each output PNG is Web Mercator, RGBA, with a transparent background.
The manifest lists frame times in UTC and the geographic bounds of the
overlay. It does not include rain amounts.

Example:

  python3 tools/radar_frames/convert_frames.py \
    --input /path/to/ims-frames \
    --output /path/to/radar_live/frames
"""

from __future__ import annotations

import argparse
import json
import math
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable

import numpy as np
from PIL import Image

FRAME_RE = re.compile(r"^radar280comp_(\d{12})\.png$")

# IMS composite grid: azimuthal equidistant, 1122x1122, corners from the product.
CENTER_LAT = 32.007
CENTER_LON = 34.81456
CORNERS = {
    "nw": (34.4878, 31.7504),
    "sw": (29.4373, 31.9347),
    "ne": (34.5078, 37.8574),
    "se": (29.4538, 37.7157),
}
BOUNDS = {
    "south": min(lat for lat, _lon in CORNERS.values()),
    "west": min(lon for _lat, lon in CORNERS.values()),
    "north": max(lat for lat, _lon in CORNERS.values()),
    "east": max(lon for _lat, lon in CORNERS.values()),
}


def aeqd(lat: np.ndarray, lon: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    lat_r = np.radians(lat)
    lon_r = np.radians(lon)
    lat0 = math.radians(CENTER_LAT)
    lon0 = math.radians(CENTER_LON)
    dlon = lon_r - lon0
    cos_c = np.sin(lat0) * np.sin(lat_r) + np.cos(lat0) * np.cos(lat_r) * np.cos(dlon)
    cos_c = np.clip(cos_c, -1.0, 1.0)
    c = np.arccos(cos_c)
    k = np.ones_like(c)
    moving = c > 1e-12
    k[moving] = c[moving] / np.sin(c[moving])
    x = k * np.cos(lat_r) * np.sin(dlon)
    y = k * (np.cos(lat0) * np.sin(lat_r) - np.sin(lat0) * np.cos(lat_r) * np.cos(dlon))
    return x, y


def mercator_y(lat: float) -> float:
    return math.log(math.tan(math.pi / 4.0 + math.radians(lat) / 2.0))


def corner_xy() -> dict[str, tuple[float, float]]:
    out: dict[str, tuple[float, float]] = {}
    for name, (lat, lon) in CORNERS.items():
        x, y = aeqd(np.array([lat]), np.array([lon]))
        out[name] = (float(x[0]), float(y[0]))
    return out


def source_pixels(x: np.ndarray, y: np.ndarray, width: int, height: int) -> tuple[np.ndarray, np.ndarray]:
    """Map azimuthal coordinates back to source pixels by inverting the corner quad."""
    corners = corner_xy()
    x00, y00 = corners["nw"]
    x10, y10 = corners["ne"]
    x01, y01 = corners["sw"]
    x11, y11 = corners["se"]
    u = np.clip((x - min(x00, x01)) / (max(x10, x11) - min(x00, x01)), 0.0, 1.0)
    v = np.clip((max(y00, y10) - y) / (max(y00, y10) - min(y01, y11)), 0.0, 1.0)
    for _ in range(6):
        dx_du = (1.0 - v) * (x10 - x00) + v * (x11 - x01)
        dx_dv = (1.0 - u) * (x01 - x00) + u * (x11 - x10)
        dy_du = (1.0 - v) * (y10 - y00) + v * (y11 - y01)
        dy_dv = (1.0 - u) * (y01 - y00) + u * (y11 - y10)
        fx = (1.0 - v) * ((1.0 - u) * x00 + u * x10) + v * ((1.0 - u) * x01 + u * x11) - x
        fy = (1.0 - v) * ((1.0 - u) * y00 + u * y10) + v * ((1.0 - u) * y01 + u * y11) - y
        det = dx_du * dy_dv - dx_dv * dy_du
        det = np.where(np.abs(det) < 1e-12, 1e-12, det)
        u = np.clip(u - (fx * dy_dv - fy * dx_dv) / det, 0.0, 1.0)
        v = np.clip(v - (fy * dx_du - fx * dy_du) / det, 0.0, 1.0)
    return u * (width - 1), v * (height - 1)


def sample_rgba(src: np.ndarray, px: np.ndarray, py: np.ndarray) -> np.ndarray:
    height, width, _channels = src.shape
    x0 = np.floor(px).astype(np.int32)
    y0 = np.floor(py).astype(np.int32)
    x1 = np.clip(x0 + 1, 0, width - 1)
    y1 = np.clip(y0 + 1, 0, height - 1)
    x0 = np.clip(x0, 0, width - 1)
    y0 = np.clip(y0, 0, height - 1)
    wx = (px - x0)[..., None]
    wy = (py - y0)[..., None]
    top = src[y0, x0] * (1.0 - wx) + src[y0, x1] * wx
    bot = src[y1, x0] * (1.0 - wx) + src[y1, x1] * wx
    return top * (1.0 - wy) + bot * wy


def reproject(src: Image.Image, size: int) -> Image.Image:
    rgba = np.asarray(src.convert("RGBA"), dtype=np.float32)
    src_h, src_w, _ = rgba.shape
    north_m = mercator_y(BOUNDS["north"])
    south_m = mercator_y(BOUNDS["south"])
    width = size
    height = max(1, round(size * (north_m - south_m) / math.radians(BOUNDS["east"] - BOUNDS["west"])))
    xs = BOUNDS["west"] + (np.arange(width) + 0.5) * (BOUNDS["east"] - BOUNDS["west"]) / width
    ys = north_m - (np.arange(height) + 0.5) * (north_m - south_m) / height
    lon = np.broadcast_to(xs, (height, width))
    lat = np.degrees(2.0 * np.arctan(np.exp(ys)) - math.pi / 2.0)[:, None]
    lat = np.broadcast_to(lat, (height, width))
    ax, ay = aeqd(lat, lon)
    px, py = source_pixels(ax, ay, src_w, src_h)
    inside = (px >= 0.0) & (px <= src_w - 1) & (py >= 0.0) & (py <= src_h - 1)
    sampled = sample_rgba(rgba, np.clip(px, 0, src_w - 1), np.clip(py, 0, src_h - 1))
    sampled[~inside] = 0
    return Image.fromarray(np.clip(np.rint(sampled), 0, 255).astype(np.uint8), "RGBA")


def frame_time(stamp: str) -> datetime:
    return datetime.strptime(stamp, "%Y%m%d%H%M").replace(tzinfo=timezone.utc)


def list_frames(folder: Path) -> list[tuple[datetime, Path]]:
    found: list[tuple[datetime, Path]] = []
    for path in folder.iterdir():
        match = FRAME_RE.match(path.name)
        if match:
            found.append((frame_time(match.group(1)), path))
    found.sort(key=lambda item: item[0])
    return found


def write_feed(frames: Iterable[tuple[datetime, Path]], output: Path, size: int) -> None:
    output.mkdir(parents=True, exist_ok=True)
    kept = list(frames)
    manifest_frames = []
    for when, path in kept:
        name = when.strftime("%Y%m%d%H%M") + ".png"
        image = reproject(Image.open(path), size)
        image.quantize(colors=48, method=Image.Quantize.FASTOCTREE).save(
            output / name, format="PNG", optimize=True, compress_level=9
        )
        manifest_frames.append({"utc": when.strftime("%Y-%m-%dT%H:%M:%SZ"), "file": name})
    latest = kept[-1][0]
    manifest = {
        "schema": 1,
        "source": "ims-composite",
        "updated_utc": latest.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "bounds": BOUNDS,
        "frames": manifest_frames,
    }
    (output / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    keep_names = {item["file"] for item in manifest_frames}
    for path in output.glob("*.png"):
        if path.name not in keep_names:
            path.unlink()


def main() -> None:
    parser = argparse.ArgumentParser(description="Convert IMS radar composites into the radar-frames feed.")
    parser.add_argument("--input", required=True, type=Path, help="Directory of radar280comp_YYYYMMDDHHMM.png files")
    parser.add_argument("--output", required=True, type=Path, help="Directory that will receive manifest.json and PNG frames")
    parser.add_argument("--keep", type=int, default=7, help="How many latest frames to publish, about one hour")
    parser.add_argument("--size", type=int, default=800, help="Output width in pixels")
    args = parser.parse_args()
    frames = list_frames(args.input)
    if not frames:
        raise SystemExit("no radar280comp_YYYYMMDDHHMM.png frames found")
    write_feed(frames[-max(1, args.keep):], args.output, args.size)
    print(f"wrote {min(len(frames), max(1, args.keep))} frames to {args.output}")


if __name__ == "__main__":
    main()
