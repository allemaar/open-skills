import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SUPPORTED, jsdocTypesFor, loadTypeScript, parseErrors, readConfig, scanFile, tokenSequence } from './comment-ratchet.mjs'

const HELP = `Usage:
  node comment-spans.mjs list <file>... [--files-from <list>] [--summary] [--markers a,b] [--repo <dir>] [--typescript <typescript.js>]
  node comment-spans.mjs remove <file> --starts <n,n,...> [--out <file>] [--check] [--keep-empty-lines] [--markers a,b] [--repo <dir>] --typescript <typescript.js>
  node comment-spans.mjs compare <before> <after> --typescript <typescript.js>
  node comment-spans.mjs --self-test --typescript <typescript.js>

list     prints JSON {scanner, markers, comments}: one entry per comment with
         path, kind, start, end, line, lines, full text and the protected
         reason (null when not protected). --summary prints counts only, no
         comment text. --files-from reads one path per line.
remove   replaces each selected comment with whitespace, keeping every line
         terminator, re-parses, and writes only when the non-comment tokens and
         the parse error count are unchanged and every comment that was not
         selected is still there, unchanged. Starts come from list output;
         protected comments, unknown offsets and duplicates are refused.
         A line left holding only whitespace that held text before is
         dropped; --keep-empty-lines keeps it. The guards run on the result.
         --check runs the guards and writes nothing. --out writes elsewhere.
compare  checks a hand-made edit (a signpost or issue link that replaced a
         comment): exits 0 when the non-comment tokens are unchanged, and
         prints the comments that were added or removed.

Markers come from --markers and from .comment-ratchet.json in --repo (default:
the current directory); the active list is printed on stderr. --repo is also
where tsconfig.json / jsconfig.json are looked up for JSDoc type protection.

TypeScript: only --typescript <path> or the COMMENT_TS variable. The audited
repository's node_modules and a tsc on PATH are never loaded: they run code the
repository controls. Without TypeScript, list falls back to an approximate
scanner and says so; remove and compare refuse.
JavaScript and TypeScript only; other files are refused.`

const LS = String.fromCharCode(0x2028), PS = String.fromCharCode(0x2029)
const TERM = new RegExp('\r\n|[\n\r' + LS + PS + ']', 'g')
const ENDS_LINE = new RegExp('[\n\r' + LS + PS + ']')
const isSpace = c => c === ' ' || c === '\t'

// Blank one span: keep its line terminators, keep a separating space when
// code sits on both sides, and drop the indentation left before a comment
// that ended its line.
export function blank(src, start, end) {
  const inner = src.slice(start, end)
  const terms = inner.match(TERM) || []
  let before = start
  const after = src[end]
  const endsLine = after === undefined || ENDS_LINE.test(after)
  if (endsLine) {
    let k = start
    while (k > 0 && isSpace(src[k - 1])) k--
    const lineStart = k === 0 || ENDS_LINE.test(src[k - 1])
    if (!terms.length || lineStart) before = k
  }
  let mid = terms.join('')
  if (!mid && !endsLine && before > 0 && !/\s/.test(src[before - 1]) && !/\s/.test(after)) mid = ' '
  return { text: src.slice(0, before) + mid + src.slice(end), shift: end - before - mid.length }
}

export function applySpans(src, spans) {
  let out = src
  for (const [s, e] of [...spans].sort((a, b) => b[0] - a[0])) out = blank(out, s, e).text
  return out
}

// Drop each line the edit emptied: whitespace-only now, but it held something
// before. Lines keep their own terminators, so the file's line ending style
// stays; the edit never adds or removes a terminator, so lines pair up.
const SPLIT = new RegExp('(\r\n|[\n\r' + LS + PS + '])')
export function dropEmptied(before, after) {
  const a = before.split(SPLIT), b = after.split(SPLIT)
  if (a.length !== b.length) return after
  let out = ''
  for (let k = 0; k < b.length; k += 2) {
    const term = b[k + 1] || ''
    if (!b[k].trim() && a[k].trim()) continue
    out += b[k] + term
  }
  return out
}

export function guard(ts, before, after, file) {
  const a = tokenSequence(ts, before, file), b = tokenSequence(ts, after, file)
  if (a.length !== b.length) return `token count changed (${a.length} -> ${b.length})`
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return `token ${k} changed: ${a[k]} -> ${b[k]}`
  const ea = parseErrors(ts, before, file), eb = parseErrors(ts, after, file)
  if (ea !== eb) return `parse errors changed (${ea} -> ${eb})`
  return null
}

// Every comment left after the edit must be one of the comments that was not
// selected, in order and byte for byte.
export function commentGuard(beforeCms, selectedStarts, afterCms) {
  const want = beforeCms.filter(c => !selectedStarts.has(c.start)).map(c => c.text)
  const got = afterCms.map(c => c.text)
  if (want.length !== got.length) return `comment count changed (${want.length} expected, ${got.length} left)`
  for (let k = 0; k < want.length; k++) if (want[k] !== got[k]) return `an unselected comment changed: ${JSON.stringify(want[k].slice(0, 40))}`
  return null
}

// Flags that take a value; everything else starting with -- is a switch.
const VALUED = new Set(['--starts', '--out', '--markers', '--repo', '--typescript', '--files-from'])
function parseArgs(argv) {
  const flags = {}, pos = [], dup = []
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k]
    if (VALUED.has(a)) { if (a in flags) dup.push(a); flags[a] = argv[++k]; continue }
    if (a.startsWith('--')) { flags[a] = true; continue }
    pos.push(a)
  }
  return { flags, pos, dup }
}

function context(flags, file, src) {
  const repo = resolve(flags['--repo'] || process.cwd())
  const { cfg, error } = readConfig(repo)
  if (error) return { error }
  const markers = [...new Set([...cfg.markers, ...String(flags['--markers'] || '').split(',').filter(Boolean)])]
  return { repo, markers, jsdocTypes: file ? jsdocTypesFor(repo, resolve(file), src) : false }
}

function checkExt(f) {
  const e = extname(f).slice(1).toLowerCase()
  if (SUPPORTED.includes(e)) return true
  console.error(`Unsupported: ${f}. This script handles JavaScript and TypeScript; see the skill's parsing reference for Python, other languages are report-only.`)
  return false
}

function loadTs(flags) { return loadTypeScript(null, flags['--typescript'], { local: false }) }
const NO_TS = 'TypeScript not found. Pass --typescript <path to typescript.js> from a copy outside the audited repository (see the parsing reference).'

function list(flags, pos) {
  const files = [...pos]
  if (flags['--files-from']) files.push(...readFileSync(resolve(flags['--files-from']), 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean))
  if (!files.length) { console.error('Nothing to list.'); return 2 }
  const ts = loadTs(flags)
  const scanner = ts ? 'typescript' : 'approximate'
  const base = context(flags)
  if (base.error) { console.error(base.error); return 2 }
  console.error(`Scanner: ${scanner}. Markers: ${base.markers.length ? base.markers.join(', ') : 'none'}.`)
  const comments = []
  const summary = { files: 0, filesWithComments: 0, comments: 0, protected: 0 }
  for (const f of files) {
    if (!checkExt(f)) return 2
    const src = readFileSync(resolve(f), 'utf8')
    const { markers, jsdocTypes } = context(flags, f, src)
    const cms = scanFile(src, f, { ts, markers, jsdocTypes })
    summary.files++
    if (cms.length) summary.filesWithComments++
    summary.comments += cms.length
    summary.protected += cms.filter(c => c.protected).length
    if (!flags['--summary']) for (const c of cms) comments.push({ path: f.replace(/\\/g, '/'), kind: c.kind, start: c.start, end: c.end, line: c.line, lines: c.lines, text: c.text, protected: c.protected })
  }
  console.log(JSON.stringify(flags['--summary'] ? { scanner, markers: base.markers, ...summary } : { scanner, markers: base.markers, comments }, null, 2))
  return 0
}

// Returns [exit code, message, output text].
export function removeIn(ts, src, f, starts, opts) {
  const cms = scanFile(src, f, { ts, ...opts })
  if (new Set(starts).size !== starts.length) return [2, 'Refusing: the same start offset is listed twice.']
  const spans = []
  for (const s of starts) {
    const c = cms.find(x => x.start === s)
    if (!c) return [2, `No comment starts at offset ${s} in ${f}; re-run list.`]
    if (c.protected) return [2, `Refusing: the comment at offset ${s} is protected (${c.protected}).`]
    spans.push([c.start, c.end])
  }
  if (!spans.length) return [2, 'Nothing selected: pass --starts.']
  let out = applySpans(src, spans)
  if (!opts.keepEmptyLines) out = dropEmptied(src, out)
  const why = guard(ts, src, out, f) || commentGuard(cms, new Set(starts), scanFile(out, f, { ts, ...opts }))
  if (why) return [1, `Refusing to write ${f}: ${why}.`]
  return [0, '', out]
}

function remove(flags, pos) {
  if (flags['--span']) { console.error('--span is not supported: select comments by --starts from list output.'); return 2 }
  const f = pos[0]
  if (!f || pos.length > 1 || !checkExt(f)) { console.error('remove takes exactly one JavaScript or TypeScript file.'); return 2 }
  const ts = loadTs(flags)
  if (!ts) { console.error(NO_TS); return 2 }
  const src = readFileSync(resolve(f), 'utf8')
  const ctx = context(flags, f, src)
  if (ctx.error) { console.error(ctx.error); return 2 }
  console.error(`Markers: ${ctx.markers.length ? ctx.markers.join(', ') : 'none'}.`)
  const raw = String(flags['--starts'] || '').split(',').filter(Boolean)
  const starts = raw.map(Number)
  if (starts.some(n => !Number.isInteger(n) || n < 0)) { console.error(`Refusing: --starts must be offsets from list output, got ${raw.join(',')}.`); return 2 }
  const [code, msg, out] = removeIn(ts, src, f, starts, { markers: ctx.markers, jsdocTypes: ctx.jsdocTypes, keepEmptyLines: !!flags['--keep-empty-lines'] })
  if (code) { console.error(msg); return code }
  if (flags['--check']) { console.log(`Guard passed for ${f}; nothing written (--check).`); return 0 }
  writeFileSync(resolve(flags['--out'] || f), out)
  console.log(`Removed ${starts.length} comments from ${f}; tokens and the other comments unchanged.`)
  return 0
}

function compare(flags, pos) {
  const [a, b] = pos
  if (!a || !b || !checkExt(a) || !checkExt(b)) { console.error('compare takes <before> <after>.'); return 2 }
  const ts = loadTs(flags)
  if (!ts) { console.error(NO_TS); return 2 }
  const before = readFileSync(resolve(a), 'utf8'), after = readFileSync(resolve(b), 'utf8')
  const why = guard(ts, before, after, a)
  const ta = scanFile(before, a, { ts }).map(c => c.text), tb = scanFile(after, a, { ts }).map(c => c.text)
  for (const t of tb.filter(t => !ta.includes(t))) console.log(`added: ${t}`)
  for (const t of ta.filter(t => !tb.includes(t))) console.log(`removed: ${t}`)
  if (why) { console.error(`Code changed: ${why}.`); return 1 }
  console.log('Non-comment tokens unchanged.')
  return 0
}

function selfTest(ts) {
  const file = 'fixture.tsx'
  const src = [
    '#!/usr/bin/env node',
    '// eslint-disable-next-line no-console',
    'const k = typeof/*x*/value // trailing',
    'const r = /[//]/.test(s) /* after regex */',
    'const t = `a ${b /* in template */} // not a comment`',
    'const e = <p>a // not a comment {/* jsx */}</p>',
    'let a = 1; a++ / b; // real\r\nconst w = 1 /* crlf */\r\nend()',
  ].join('\n')
  let bad = 0
  const check = (name, ok) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`) }
  const cms = scanFile(src, file, { ts })
  const removable = cms.filter(c => !c.protected)
  check('finds 7 removable comments', removable.length === 7)
  check('protects shebang and eslint directive', cms.filter(c => c.protected).length === 2)
  const out = applySpans(src, removable.map(c => [c.start, c.end]))
  check('good edit passes the guard', guard(ts, src, out, file) === null)
  check('typeof keeps its space', out.includes('typeof value'))
  check('line terminators kept', (out.match(TERM) || []).length === (src.match(TERM) || []).length)
  check('no comments left except protected', scanFile(out, file, { ts }).every(c => c.protected))
  const codeStart = src.indexOf('value')
  const badOut = applySpans(src, [[codeStart, codeStart + 5]])
  check('bad edit (span over code) is refused', guard(ts, src, badOut, file) !== null)
  const strStart = src.indexOf('// not a comment`')
  check('bad edit (text inside a template) is refused', guard(ts, src, applySpans(src, [[strStart, strStart + 16]]), file) !== null)

  const removeAll = (s, f, opts = {}) => removeIn(ts, s, f, scanFile(s, f, { ts, ...opts }).filter(c => !c.protected).map(c => c.start), opts)
  let [code, , text] = removeAll('const a = 1 // added in 2026 issue 89\nfunction g() { return /*c*/200 }\n', 'd.ts')
  check('comments with digits 0, 2, 8, 9 are removed cleanly', code === 0 && !/2026|89/.test(text) && text.includes('return 200'))
  ;[code, , text] = removeAll('function f() { return /*x' + LS + 'y*/ 42 }\n', 'ls.js')
  check('a U+2028 inside a block comment is kept as a line terminator', code === 0 && text.includes(LS) && !text.includes('x'))
  ;[code] = removeIn(ts, '/*xxxxxxxxxxxxxxxx*//* eslint-disable */\nconst a = 1\n', 'dup.ts', [0, 0], {})
  check('duplicate starts are refused', code === 2)
  ;[code, , text] = removeAll('function f() {\n  /*\n   * multi\n   */\n  return 1\n}\n', 'ind.ts')
  check('indented multi-line block leaves no trailing spaces', code === 0 && !/[ \t]\n/.test(text))
  check('comment guard catches a changed unselected comment', commentGuard([{ start: 0, text: '// a' }, { start: 5, text: '// b' }], new Set([0]), [{ text: '// c' }]) !== null)
  check('multi-line @jsxImportSource is protected', !!scanFile('/**\n * @jsxImportSource preact\n */\nexport const e = <p/>\n', 'mj.tsx', { ts })[0].protected)
  const dir = mkdtempSync(join(tmpdir(), 'comment-spans-test-'))
  try {
    writeFileSync(join(dir, 'jsconfig.json'), '{"compilerOptions": {"checkJs": true}}')
    const js = '/** @type {number} */\nlet x = 1\n'
    const jd = jsdocTypesFor(dir, join(dir, 'a.js'), js)
    ;[code] = removeIn(ts, js, 'a.js', [0], { jsdocTypes: jd })
    check('JSDoc type under jsconfig is protected and refused', jd === true && code === 2)
    writeFileSync(join(dir, '.comment-ratchet.json'), '{"markers": ["i18n-measure"]}')
    const ctx = context({ '--repo': dir }, null)
    check('markers load from .comment-ratchet.json', ctx.markers.includes('i18n-measure'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
  const tw = (s, f) => removeAll(s, f)[2]
  check('full-line comment between statements leaves no empty line', tw('a()\n// note\nb()\n', 'e1.ts') === 'a()\nb()\n')
  check('trailing comment keeps its code line', tw('a() // note\nb()\n', 'e2.ts') === 'a()\nb()\n')
  check('CRLF preserved when a line is dropped', tw('a()\r\n// note\r\nb()\r\n', 'e3.ts') === 'a()\r\nb()\r\n')
  check('indented multi-line block leaves no empty lines', tw('function f() {\n  /*\n   * multi\n   */\n  return 1\n}\n', 'e4.ts') === 'function f() {\n  return 1\n}\n')
  check('an originally empty line is kept', tw('a()\n\n// note\nb()\n', 'e5.ts') === 'a()\n\nb()\n')
  check('--keep-empty-lines keeps the emptied line', removeIn(ts, 'a()\n// note\nb()\n', 'e6.ts', [4], { keepEmptyLines: true })[2] === 'a()\n\nb()\n')
  check('--span is refused', remove({ '--span': '0:14' }, ['x.ts']) === 2)
  console.log(bad ? `${bad} checks failed.` : 'All comment-spans checks pass.')
  return bad === 0
}

export function main(argv) {
  if (!argv.length || argv.includes('--help')) { console.log(HELP); return 0 }
  const { flags, pos, dup } = parseArgs(argv)
  if (dup.length) { console.error(`Refusing: ${dup.join(', ')} given more than once.`); return 2 }
  if (flags['--self-test']) { const ts = loadTs(flags); if (!ts) { console.error(NO_TS); return 1 } return selfTest(ts) ? 0 : 1 }
  const [cmd, ...rest] = pos
  if (cmd === 'list') return list(flags, rest)
  if (cmd === 'remove') return remove(flags, rest)
  if (cmd === 'compare') return compare(flags, rest)
  console.error(`Unknown command ${cmd}.\n\n${HELP}`)
  return 2
}

const self = fileURLToPath(import.meta.url)
if (process.argv[1] && basename(process.argv[1]) === basename(self)) process.exit(main(process.argv.slice(2)))
