# Parsing and edits

Comments are found and removed only through a real tokenizer for the language. Never use regex over source, and never hand-edit a removal. Run the scripts from this skill's own `scripts/` folder; `<skill>` below is the skill's install path.

| Language | Lister and remover | Edits allowed |
|---|---|---|
| JavaScript, TypeScript (`ts tsx mts cts js jsx mjs cjs`) | `scripts/comment-spans.mjs` (TypeScript compiler) | yes |
| Python (`py pyi`) | `scripts/py_comment_spans.py` (stdlib `tokenize`) | yes, `#` comments only |
| Go and anything else | none bundled | no: report only, listed as unsupported by language |

Go has no bundled, tested remover, and its token stream does not see `//go:` directives, cgo preambles or `// Output:` lines, so Go stays report-only. Classify Go comments by reading.

## JavaScript and TypeScript

`comment-spans.mjs` takes the TypeScript compiler only from `--typescript <path to typescript.js>` or the `COMMENT_TS` variable. It never loads the audited repository's `node_modules` or a `tsc` on PATH: those run code the repository controls, so treat them as untrusted. Use a copy outside the repository. Fetching one (for example `npm install --prefix <scratch> typescript@5.6.3`, or `npx -y -p typescript@5.6.3 ...`) downloads code: ask the person first.

- `list <files...> [--files-from <list>] [--summary] [--markers a,b] [--repo <dir>]` prints JSON `{scanner, markers, comments}`; each comment has `path`, `kind` (`line`, `block`, `shebang`), `start` and `end` offsets, `line`, `lines`, full `text`, and `protected` (the reason, or null). `--summary` prints counts only and no comment text; use it for the inventory. Without TypeScript, `list` uses the approximate scanner and says `"scanner": "approximate"`.
- Markers come from `--markers` and from `.comment-ratchet.json` in `--repo` (default: the current directory); the active list is printed on stderr. JSDoc types in a `.js` file are protected when the file says `@ts-check` or the nearest `tsconfig.json` / `jsconfig.json` enables `checkJs` or `allowJs` (a `jsconfig.json` always does).
- `remove <file> --starts <n,n,...> [--out <file>] [--check] [--keep-empty-lines]` removes the comments starting at those offsets, taken from `list`. Protected comments, unknown offsets and duplicates are refused. `--check` runs the guards without writing; `--out` writes the result to another file. Options may come in any order.
- Each removed span becomes whitespace: every line terminator inside it is kept (including U+2028 and U+2029), a space is left where two tokens would otherwise join (`typeof/*x*/value` becomes `typeof value`), and indentation before a comment that ended its line is dropped.
- **Emptied lines.** After blanking, each line that is now whitespace-only but held text before (it contained only the removed comment and its indentation) is dropped with its own terminator. The other lines keep theirs, so the file's line ending style (CRLF or LF) stays, and lines that were empty before are kept. Dropping a whole line never joins tokens, and the guards below run on this final output. `--keep-empty-lines` turns this off.
- **Guards.** After the edit the file is parsed again. The script writes only if the non-comment tokens and the parse-error count are identical before and after, and every comment that was not selected is still there, unchanged. Otherwise it exits 1 and the file is untouched.
- `compare <before> <after>` checks a hand-added signpost or issue link: it exits 0 only when the non-comment tokens are unchanged, and prints the comments added and removed.
- An emptied JSX expression (`{/* note */}` becomes `{ }`) is left for a person to delete during review.
- `--self-test` runs fixture cases, including edits the guards must refuse.

## Python

```bash
python -I <skill>/scripts/py_comment_spans.py list src/a.py --summary
python -I <skill>/scripts/py_comment_spans.py list src/a.py
python -I <skill>/scripts/py_comment_spans.py remove src/a.py --at 12:4,40:0 [--check] [--keep-empty-lines] [--out other.py]
python -I <skill>/scripts/py_comment_spans.py --self-test
```

Only `#` comments in `.py` and `.pyi` files are in scope. Docstrings are string literals: never classified or removed by this skill. `list` prints `{markers, comments}` (each with `line`, `col`, `text`, `protected`), or counts with `--summary`; `--files-from` and `--markers` work as for JavaScript, and markers also come from `.comment-ratchet.json` in `--repo`. The file's encoding (PEP 263 or BOM) is detected and kept. Emptied lines are dropped as for JavaScript (`--keep-empty-lines` keeps them), and the guard runs on the result. The guard compares the `tokenize` stream without comment and blank-line tokens, and checks every unselected comment is unchanged. A file that does not tokenize is refused with exit 2.

## Counting only

`scripts/comment-ratchet.mjs --list <file> [--json]` also lists JavaScript and TypeScript comments and needs no git repository. It uses the TypeScript compiler when it finds one (including the repository's own, which is fine for the person's own CI) and otherwise prints `approximate`. Use `comment-spans.mjs` for audits and anything that edits.

[load.complete] audit-code-comments.parsing
