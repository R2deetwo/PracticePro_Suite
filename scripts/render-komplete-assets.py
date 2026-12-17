#!/usr/bin/env python3
"""Unified Pass (2026-12-15), Part 5 — regenerate every Komplete raster
asset from the recoloured source SVG (amber left coin, royal-blue right
coin, blended lens):

  public/brand/komplete/favicon-48.png          (48px)
  public/brand/komplete/apple-touch-icon.png    (180px)
  public/brand/komplete/icon-192.png            (192px)
  public/brand/komplete/icon-512.png            (512px)
  public/brand/komplete/icon-maskable-192.png   (192px, ~80% inner safe zone)
  public/brand/komplete/icon-maskable-512.png   (512px, ~80% inner safe zone)

Usage: python3 scripts/render-komplete-assets.py
"""
import os

import cairosvg

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC = os.path.join(ROOT, "public", "brand", "komplete", "favicon.svg")
OUT = os.path.join(ROOT, "public", "brand", "komplete")

with open(SRC) as f:
    svg = f.read()

def render(name: str, size: int, maskable: bool = False):
    content = svg
    if maskable:
        # Maskable icons must keep the mark inside the safe zone (~80%):
        # wrap the original body (defs + art, sans root tag) in a scaled
        # group inside a fresh root.
        root_end = svg.index(">") + 1
        body = svg[root_end:].replace("</svg>", "").strip()
        content = (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">'
            '<g transform="translate(4.8,4.8) scale(0.8)">'
            + body
            + "</g></svg>"
        )
    out_path = os.path.join(OUT, name)
    cairosvg.svg2png(bytestring=content.encode(), write_to=out_path,
                     output_width=size, output_height=size)
    print("wrote", out_path, f"({size}px)")

render("favicon-48.png", 48)
render("apple-touch-icon.png", 180)
render("icon-192.png", 192)
render("icon-512.png", 512)
render("icon-maskable-192.png", 192, maskable=True)
render("icon-maskable-512.png", 512, maskable=True)
