#!/usr/bin/env python3
"""Saves the portraits in the sample screens (site/img/av1.webp to av12.webp). They're real photos from Unsplash, whose
license allows commercial use without credit. The names on the site are made up. Run by hand: python3 scripts/fetch_faces.py"""
import io
import pathlib
import urllib.request

from PIL import Image

# In the order of FACES in build_solutions.py.
PHOTOS = """1494790108377-be9c29b29330 1472099645785-5658abf4ff4e 1507003211169-0a1dd7228f2d 1573497019418-b400bb3ab074
1531427186611-ecfd6d936c79 1573497019940-1c28c88b4f3e 1580489944761-15a19d654956 1500648767791-00dcc994a43e
1508214751196-bcfd4ca60f91 1527980965255-d3b416303d12 1573496359142-b8d87734a5a2 1539571696357-5a69c17a67c6""".split()

for i, photo in enumerate(PHOTOS, 1):
    url = f"https://images.unsplash.com/photo-{photo}?w=160&h=160&fit=facearea&facepad=2.6&q=85&fm=jpg"
    with urllib.request.urlopen(url, timeout=30) as r:
        Image.open(io.BytesIO(r.read())).convert("RGB").save(pathlib.Path(__file__).parent.parent / f"site/img/av{i}.webp", quality=84)
