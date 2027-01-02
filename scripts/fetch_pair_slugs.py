#!/usr/bin/env python3
"""What the apps on the pair pages can do, from Composio's public docs, into scripts/pages/pair_slugs.json.

build_pairs.py stops when a job names a trigger or an action that isn't in there. Run it after adding an app to
scripts/pages/pairs.py: python3 scripts/fetch_pair_slugs.py
"""
import json
import pathlib
import re
import urllib.request

from pages.pairs import APPS

out = {}
for kit in sorted({a["kit"] for a in APPS.values()}):
    req = urllib.request.Request(f"https://docs.composio.dev/toolkits/{kit}.md", headers={"User-Agent": "Mozilla/5.0"})
    text = urllib.request.urlopen(req, timeout=60).read().decode()
    actions, _, triggers = text.partition("\n## Triggers")
    slugs = lambda t: sorted(set(re.findall(r"^\*\*Slug:\*\* `(\w+)`", t, re.M)))
    out[kit] = {"triggers": slugs(triggers), "actions": slugs(actions)}
    assert out[kit]["actions"], f"{kit} has no actions in the docs"
pathlib.Path(__file__).with_name("pages").joinpath("pair_slugs.json").write_text(json.dumps(out, indent=1) + "\n")
print({k: (len(v["triggers"]), len(v["actions"])) for k, v in out.items()})
