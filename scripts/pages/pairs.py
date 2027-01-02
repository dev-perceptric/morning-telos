"""Reads scripts/pages/pairs.txt, which explains itself at the top."""
import pathlib
import re


def curly(s):
    """Straight quotes are easier to type, and the pages use curly ones."""
    return re.sub(r'"([^"]*)"', "\u201c\\1\u201d", s).replace("'", "\u2019")


def step(s):
    """'Slack: Posts it [SEND_MESSAGE]' is the app, the words and the slug."""
    app, words, slug = re.fullmatch(r"(.+?): (.+) \[(\w+)\]", s).groups()
    return app, words, slug


def read(text):
    apps, pairs = {}, []
    for line in text[text.index("\n@ "):].splitlines():
        if not line:
            continue
        if line[0] == "@":
            now = apps[line[2:]] = {"when": [], "do": []}
            continue
        if line[0] == "#":
            now = {"apps": tuple(line[2:].split(" + ")), "jobs": [], "rows": []}
            pairs.append(now)
            continue
        key, rest = line.split(": ", 1)
        part = curly(rest).split(" | ")
        if key in ("when", "do"):
            label, words, slug = part
            now[key].append((label, words, slug))
        elif key in ("auto", "time", "chat"):
            title, message, steps = part
            now["jobs"].append((key, title, message, [step(s) for s in steps.split(" > ")]))
        elif key == "row":
            assert len(part) == 4, line
            now["rows"].append(tuple(part))
        elif key == "ask":
            now["ask"] = tuple(part)
        elif key == "change":
            title, lines, button = part
            now["change"] = (title, [tuple(x.split(" = ")) for x in lines.split("; ")], button)
        else:
            assert key in ("lead", "own", "tip"), line
            now[key] = curly(rest)
    return apps, pairs


APPS, PAIRS = read(pathlib.Path(__file__).with_name("pairs.txt").read_text())
