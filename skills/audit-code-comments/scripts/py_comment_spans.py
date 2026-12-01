"""List and safely remove '#' comments in Python files with the standard tokenize module.

Usage:
  python -I py_comment_spans.py list <file>... [--files-from LIST] [--summary] [--markers a,b] [--repo DIR]
  python -I py_comment_spans.py remove <file> --at LINE:COL[,LINE:COL...] [--check] [--keep-empty-lines] [--out FILE] [--markers a,b] [--repo DIR]
  python -I py_comment_spans.py --self-test

Options may come in any order. Docstrings are string literals, not comments,
and are never touched. list prints JSON {"comments": [...]} (or counts only
with --summary). remove blanks each selected comment (and the spaces before
it), keeps every line ending, the file's encoding and any BOM, and writes only
when the token stream without comments and blank-line tokens is unchanged and
every comment that was not selected is still there, unchanged. Protected
comments are refused. A line left blank that held text before is dropped;
--keep-empty-lines keeps it. The guard runs on the result. Markers come from --markers and from the "markers" list
in .comment-ratchet.json in --repo (default: the current directory).
Only .py and .pyi files are accepted.
"""
import io
import json
import os
import re
import sys
import tokenize

I = re.IGNORECASE
# (pattern, key, may appear after other text on the same comment)
PROTECTED = [
    (re.compile(r"#!"), "shebang", False),
    (re.compile(r"#.*coding[:=]", I), "encoding", False),
    (re.compile(r"#\s*flake8:\s*noqa\b", I), "noqa", False),
    (re.compile(r"#\s*noqa\b", I), "noqa", True),
    (re.compile(r"#\s*type:\s*ignore\b"), "type: ignore", True),
    (re.compile(r"#\s*type:"), "type comment", False),
    (re.compile(r"#\s*pragma:", I), "pragma", True),
    (re.compile(r"#\s*pylint:"), "pylint", True),
    (re.compile(r"#\s*fmt:\s*(off|on|skip)\b"), "fmt", True),
    (re.compile(r"#\s*(pyright|basedpyright|mypy|ruff|isort|ty):"), "checker", True),
    (re.compile(r"#\s*pyre-(ignore|fixme|strict|unsafe)\b"), "pyre", True),
    (re.compile(r"#\s*pytype:"), "pytype", True),
    (re.compile(r"#\s*nosec\b", I), "nosec", True),
    (re.compile(r"#\s*nosemgrep\b"), "nosemgrep", True),
    (re.compile(r"#\s*yapf:\s*(disable|enable)\b"), "yapf", True),
    (re.compile(r"#\s*SPDX-License-Identifier:"), "license", True),
    (re.compile(r"#:"), "doc comment", False),
    (re.compile(r"#\s*%%"), "cell marker", False),
    (re.compile(r"#\s*Translators:"), "translators", False),
]
LICENSE = re.compile(r"copyright|\(c\)|©|licensed under|all rights reserved|SPDX-License-Identifier", I)
GENERATED = re.compile(r"\bgenerated\b", I)
DO_NOT_EDIT = re.compile(r"\bdo not edit\b|\bdon't edit\b", I)
# PEP 723 reference regex, applied to the source with every line ending as \n.
PEP723 = re.compile(r"(?m)^# /// (?P<type>[a-zA-Z0-9-]+)$\s(?P<content>(^#(| .*)$\s)+)^# ///$")
LINE_SPLIT = re.compile(r"\r\n|\n|\r")


class Refused(Exception):
    pass


def split_lines(src):
    """Physical lines the way tokenize sees them: only \\r\\n, \\n and \\r end a line."""
    out, pos = [], 0
    for m in LINE_SPLIT.finditer(src):
        out.append(src[pos:m.end()])
        pos = m.end()
    if pos < len(src):
        out.append(src[pos:])
    return out


def tokens(src):
    it = iter(split_lines(src))
    try:
        return list(tokenize.generate_tokens(lambda: next(it, "")))
    except (tokenize.TokenError, SyntaxError) as e:
        raise Refused(f"cannot tokenize: {e}")


def pep723_lines(src):
    norm = LINE_SPLIT.sub("\n", src)
    lines = set()
    for m in PEP723.finditer(norm):
        first = norm.count("\n", 0, m.start()) + 1
        last = norm.count("\n", 0, m.end()) + 1
        lines.update(range(first, last + 1))
    return lines


def protected(text, line, markers):
    for rx, key, anywhere in PROTECTED:
        if rx.match(text) or (anywhere and rx.search(text)):
            if key in ("shebang", "encoding") and line > 2:
                continue
            return key
    if GENERATED.search(text) and DO_NOT_EDIT.search(text):
        return "generated"
    for m in markers:
        if re.search(r"(?<![\w-])" + re.escape(m) + r"(?![\w-])", text):
            return "marker:" + m
    return None


def comments(src, markers=()):
    toks = tokens(src)
    block = pep723_lines(src)
    first_code = next((t.start[0] for t in toks if t.type not in (tokenize.COMMENT, tokenize.NL, tokenize.NEWLINE, tokenize.ENCODING, tokenize.ENDMARKER)), None)
    out = []
    for tok in toks:
        if tok.type != tokenize.COMMENT:
            continue
        line = tok.start[0]
        key = "pep723" if line in block else protected(tok.string, line, markers)
        out.append({"line": line, "col": tok.start[1], "text": tok.string, "protected": key, "lead": first_code is None or line < first_code})
    # License header: the first contiguous run of leading comments, when it reads like one.
    run = []
    for c in out:
        if not c["lead"]:
            break
        if not run and c["protected"] in ("shebang", "encoding"):
            continue
        if run and c["line"] > run[-1]["line"] + 1:
            break
        run.append(c)
    if any(LICENSE.search(c["text"]) for c in run):
        for c in run:
            c["protected"] = c["protected"] or "license"
    for c in out:
        del c["lead"]
    return out


def shape(src):
    skip = (tokenize.COMMENT, tokenize.NL)
    return [(t.type, t.string) for t in tokens(src) if t.type not in skip]


def remove(src, picks, found):
    lines = split_lines(src)
    for line, col in sorted(picks, reverse=True):
        row = lines[line - 1]
        text = found[(line, col)]["text"]
        if row[col:col + len(text)] != text:
            raise Refused(f"line {line} does not hold the listed comment at column {col}")
        body = row.rstrip("\r\n")
        lines[line - 1] = body[:col].rstrip(" \t") + row[len(body):]
    return "".join(lines)


def drop_emptied(before, after):
    """Drop each line the edit emptied: blank now, text before. Lines keep their own endings."""
    a, b = split_lines(before), split_lines(after)
    if len(a) != len(b):
        return after
    return "".join(y for x, y in zip(a, b) if y.strip() or not x.strip())


def guard(before, after, picks=(), markers=()):
    if shape(before) != shape(after):
        return "token stream changed"
    want = [c["text"] for c in comments(before, markers) if (c["line"], c["col"]) not in set(picks)]
    got = [c["text"] for c in comments(after, markers)]
    if want != got:
        return "a comment that was not selected changed or disappeared"
    return None


def read(path):
    with open(path, "rb") as fh:
        raw = fh.read()
    enc, _ = tokenize.detect_encoding(io.BytesIO(raw).readline)
    try:
        return raw.decode(enc), enc
    except UnicodeDecodeError as e:
        raise Refused(f"{path} is not valid {enc}: {e}")


def load_markers(opts):
    markers = [m for m in (opts.get("--markers") or "").split(",") if m]
    cfg = os.path.join(opts.get("--repo") or os.getcwd(), ".comment-ratchet.json")
    if os.path.exists(cfg):
        try:
            with open(cfg, encoding="utf-8") as fh:
                extra = json.load(fh).get("markers", [])
        except (ValueError, OSError) as e:
            raise Refused(f".comment-ratchet.json is not valid JSON: {e}")
        if not isinstance(extra, list):
            raise Refused('"markers" in .comment-ratchet.json must be a list')
        markers += [m for m in extra if m not in markers]
    return markers


VALUED = ("--at", "--out", "--markers", "--repo", "--files-from")


def parse(argv):
    opts, pos = {}, []
    k = 0
    while k < len(argv):
        a = argv[k]
        if a in VALUED:
            if a in opts or k + 1 >= len(argv):
                raise Refused(f"{a} needs exactly one value")
            opts[a] = argv[k + 1]
            k += 2
            continue
        if a.startswith("--"):
            if a not in ("--check", "--summary", "--self-test", "--help", "--keep-empty-lines"):
                raise Refused(f"unknown option {a}")
            opts[a] = True
        else:
            pos.append(a)
        k += 1
    return opts, pos


def check_ext(path):
    if os.path.splitext(path)[1].lower() not in (".py", ".pyi"):
        raise Refused(f"{path} is not a .py or .pyi file")


def run(argv):
    opts, pos = parse(argv)
    if not pos or opts.get("--help"):
        print(__doc__)
        return 0
    cmd, rest = pos[0], pos[1:]
    markers = load_markers(opts)
    print("Markers: " + (", ".join(markers) or "none") + ".", file=sys.stderr)
    if cmd == "list":
        files = list(rest)
        if opts.get("--files-from"):
            with open(opts["--files-from"], encoding="utf-8") as fh:
                files += [ln.strip() for ln in fh if ln.strip()]
        out, summary = [], {"files": 0, "filesWithComments": 0, "comments": 0, "protected": 0}
        for path in files:
            check_ext(path)
            src, _ = read(path)
            cs = comments(src, markers)
            summary["files"] += 1
            summary["filesWithComments"] += 1 if cs else 0
            summary["comments"] += len(cs)
            summary["protected"] += sum(1 for c in cs if c["protected"])
            out += [dict(path=path.replace("\\", "/"), **c) for c in cs]
        print(json.dumps(dict(markers=markers, **summary) if opts.get("--summary") else {"markers": markers, "comments": out}, indent=2, ensure_ascii=False))
        return 0
    if cmd == "remove":
        if len(rest) != 1 or not opts.get("--at"):
            raise Refused("remove takes one file and --at LINE:COL[,LINE:COL...]")
        path = rest[0]
        check_ext(path)
        src, enc = read(path)
        found = {(c["line"], c["col"]): c for c in comments(src, markers)}
        picks = []
        for item in opts["--at"].split(","):
            m = re.fullmatch(r"\s*(\d+):(\d+)\s*", item)
            if not m:
                raise Refused(f"--at takes LINE:COL pairs, got {item!r}")
            key = (int(m.group(1)), int(m.group(2)))
            c = found.get(key)
            if not c:
                raise Refused(f"no comment at {key[0]}:{key[1]} in {path}; re-run list")
            if c["protected"]:
                raise Refused(f"the comment at {key[0]}:{key[1]} is protected ({c['protected']})")
            if key in picks:
                raise Refused(f"{key[0]}:{key[1]} is listed twice")
            picks.append(key)
        out = remove(src, picks, found)
        if not opts.get("--keep-empty-lines"):
            out = drop_emptied(src, out)
        why = guard(src, out, picks, markers)
        if why:
            print(f"Refusing to write {path}: {why}.", file=sys.stderr)
            return 1
        if opts.get("--check"):
            print(f"Guard passed for {path}; nothing written (--check).")
            return 0
        with open(opts.get("--out") or path, "wb") as fh:
            fh.write(out.encode(enc))
        print(f"Removed {len(picks)} comments from {path}; tokens and the other comments unchanged.")
        return 0
    raise Refused(f"unknown command {cmd}")


def main(argv):
    if argv[:1] == ["--self-test"]:
        return self_test()
    try:
        return run(argv)
    except Refused as e:
        print(f"Refusing: {e}.", file=sys.stderr)
        return 2


def self_test():
    src = (
        "#!/usr/bin/env python3\n"
        "# /// script\n"
        "# dependencies = []\n"
        "# ///\n"
        "x = 1  # set x\r\n"
        "s = '# not a comment'\n"
        "def f():\n"
        "    \"\"\"Docstring # stays.\"\"\"\n"
        "    # explain\n"
        "    return x  # noqa: E501\n"
    )
    bad = 0

    def check(name, ok):
        nonlocal bad
        bad += 0 if ok else 1
        print(("ok   " if ok else "FAIL ") + name)

    def prot(s, markers=()):
        return [c["protected"] for c in comments(s, markers)]

    cs = comments(src)
    free = [(c["line"], c["col"]) for c in cs if not c["protected"]]
    found = {(c["line"], c["col"]): c for c in cs}
    check("finds 2 removable comments", len(free) == 2)
    check("protects shebang, PEP 723 block and noqa", sum(1 for c in cs if c["protected"]) == 5)
    out = remove(src, free, found)
    check("good edit passes the guard", guard(src, out, free) is None)
    check("line endings kept", out.count("\n") == src.count("\n") and out.count("\r\n") == 1)
    check("docstring and string untouched", "Docstring # stays." in out and "'# not a comment'" in out)
    broken = src.replace("x = 1  # set x", "x = ")
    check("bad edit is refused", guard(src, broken) is not None)
    ff = "x = 1\f\n# SPDX-License-Identifier: MIT\n# ordinary\n"
    ffc = {(c["line"], c["col"]): c for c in comments(ff)}
    check("form feed does not shift lines", (3, 0) in ffc and "SPDX" in remove(ff, [(3, 0)], ffc))
    cr = comments("x = 1 # c1\ry = 2 # c2\r")
    check("CR-only files get one line per CR", [c["line"] for c in cr] == [1, 2])
    check("markers are protected", prot("x = 1  # i18n-measure\n", ["i18n-measure"]) == ["marker:i18n-measure"])
    check("pyre, pytype, NOQA, chained fmt and pyright, flake8, nosemgrep are protected", all(prot(
        "x = 1  # pyre-ignore[7]\ny = 2  # pytype: disable=attribute-error\nz = 3  # NOQA: E501\n"
        "w = 4  # keep aligned  # fmt: skip\n# flake8: noqa\nv = 5  # nosemgrep: rule\nu = 6  # explain  # pyright: ignore[x]\n")))
    check("copyright header is protected, later comment is not", prot("# Copyright 2026 Acme\nx = 1  # note\n") == ["license", None])
    check("stray '# ///' is not protected", prot("x = 1\n# ///\ny = 2  # tail\n") == [None, None])
    check("unclosed '# /// script' protects nothing after it", prot("# /// script\nx = 1\ny = 2  # tail\n")[1] is None)
    try:
        comments("x = (1\n")
        check("tokenize errors are refused cleanly", False)
    except Refused:
        check("tokenize errors are refused cleanly", True)
    sel = "a = 1  # one\nb = 2  # two\n"
    check("guard catches a changed unselected comment", guard(sel, "a = 1\nb = 2  # 2\n", [(1, 7)]) is not None)
    check("remove refuses a column that does not hold the comment", _refuses(lambda: remove(sel, [(1, 7)], {(1, 7): {"text": "# two"}})))
    lat = "# -*- coding: latin-1 -*-\nx = 'é'  # note\n".encode("latin-1")
    enc, _ = tokenize.detect_encoding(io.BytesIO(lat).readline)
    check("PEP 263 encoding is detected", enc == "iso-8859-1" and comments(lat.decode(enc))[1]["text"] == "# note")
    def strip_all(s, keep=False):
        cs = comments(s)
        picks = [(c["line"], c["col"]) for c in cs if not c["protected"]]
        out = remove(s, picks, {(c["line"], c["col"]): c for c in cs})
        out = out if keep else drop_emptied(s, out)
        return out if guard(s, out, picks) is None else None
    check("full-line comment between statements leaves no empty line", strip_all("a()\n# note\nb()\n") == "a()\nb()\n")
    check("trailing comment keeps its code line", strip_all("a()  # note\nb()\n") == "a()\nb()\n")
    check("CRLF preserved when a line is dropped", strip_all("a()\r\n# note\r\nb()\r\n") == "a()\r\nb()\r\n")
    check("indented comment run leaves no empty lines", strip_all("def f():\n    # one\n    # two\n    return 1\n") == "def f():\n    return 1\n")
    check("an originally empty line is kept", strip_all("a()\n\n# note\nb()\n") == "a()\n\nb()\n")
    check("--keep-empty-lines keeps the emptied line", strip_all("a()\n# note\nb()\n", keep=True) == "a()\n\nb()\n")
    print(f"{bad} checks failed." if bad else "All Python comment checks pass.")
    return 1 if bad else 0


def _refuses(fn):
    try:
        fn()
    except Refused:
        return True
    return False


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
