import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { basename, delimiter, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HELP = `Usage: node comment-ratchet.mjs [options]

Counts comment lines per JavaScript or TypeScript file and fails when a file
has more than its baseline allows, or when a protected comment recorded in the
baseline is gone. Files may lose ordinary comments, never gain them.

  (no option)          check the repository against the baseline
  --update             lower the baseline to the current counts (never raises)
  --accept <path> --reason "<text>"
                       reset one file's allowance to its current counts and
                       record the reason (renames, new files, reviewed growth);
                       for a path that is no longer tracked or counted (the
                       old name after a rename, a deleted or newly excluded
                       file), drop its baseline entry instead
  --list <file>        print the comments found in one file
  --json               with --list: print them as JSON
  --repo <dir>         repository to check (default: the current directory)
  --typescript <file>  path to typescript.js (otherwise resolved from the repo)
  --self-test          run the scanner test cases
  --help               this text

--list, --json and --self-test need no git repository. --list reads
.comment-ratchet.json markers from --repo or the current directory when present.

Config: .comment-ratchet.json at the repository root (all keys optional):
  extensions  file extensions to scan (JavaScript and TypeScript only)
  exclude     path regexes to skip (vendored, generated, string catalogs)
  markers     words that code or tools read from comments; such comments
              never count and must not disappear
  baseline    path of the baseline file`

export const SUPPORTED = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs']
const DEFAULTS = { extensions: SUPPORTED, exclude: [], markers: [], baseline: 'scripts/comment-baseline.json' }
const CODE_LANGS = {
  py: 'Python', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', rb: 'Ruby', php: 'PHP', cs: 'C#', c: 'C', h: 'C',
  cpp: 'C++', cc: 'C++', hpp: 'C++', swift: 'Swift', scala: 'Scala', sh: 'Shell', bash: 'Shell', ps1: 'PowerShell',
  vue: 'Vue', svelte: 'Svelte', astro: 'Astro', lua: 'Lua', dart: 'Dart', ex: 'Elixir', exs: 'Elixir', sql: 'SQL',
  zig: 'Zig', hs: 'Haskell', fs: 'F#', fsx: 'F#', ml: 'OCaml', clj: 'Clojure', erl: 'Erlang', r: 'R', jl: 'Julia',
  nim: 'Nim', pl: 'Perl', groovy: 'Groovy', m: 'Objective-C', mm: 'Objective-C', vb: 'Visual Basic', sol: 'Solidity',
  proto: 'Protobuf', graphql: 'GraphQL', gql: 'GraphQL', tf: 'Terraform', elm: 'Elm', cr: 'Crystal', fish: 'Shell', zsh: 'Shell',
}
const JS_EXT = new Set(['js', 'jsx', 'mjs', 'cjs'])
const JSX_EXT = new Set(['jsx', 'tsx'])

// ---------- TypeScript scanner (preferred) ----------

// local: false skips the repository's node_modules and tsc on PATH, which run
// code the audited repository controls. comment-spans.mjs uses that mode.
export function loadTypeScript(base, explicit, { local = true } = {}) {
  const tries = []
  if (explicit) tries.push(() => createRequire(import.meta.url)(resolve(explicit)))
  if (process.env.COMMENT_TS) tries.push(() => createRequire(import.meta.url)(resolve(process.env.COMMENT_TS)))
  if (local && base) tries.push(() => createRequire(join(resolve(base), 'package.json'))('typescript'))
  if (local) tries.push(() => {
    for (const dir of (process.env.PATH || '').split(delimiter)) {
      for (const name of ['tsc', 'tsc.cmd']) {
        const bin = join(dir, name)
        if (!existsSync(bin)) continue
        const lib = join(dirname(dirname(bin)), 'typescript', 'lib', 'typescript.js')
        if (existsSync(lib)) return createRequire(import.meta.url)(lib)
        // Windows global npm: %APPDATA%\npm\tsc.cmd next to node_modules\typescript
        const lib3 = join(dirname(bin), 'node_modules', 'typescript', 'lib', 'typescript.js')
        if (existsSync(lib3)) return createRequire(import.meta.url)(lib3)
        try {
          const real = realpathSync(bin)
          const lib2 = join(dirname(dirname(real)), 'lib', 'typescript.js')
          if (existsSync(lib2)) return createRequire(import.meta.url)(lib2)
        } catch {}
      }
    }
    throw new Error('not on PATH')
  })
  for (const t of tries) { try { const ts = t(); if (ts && ts.createSourceFile) return ts } catch {} }
  return null
}

function scriptKind(ts, file) {
  const e = extname(file || '').slice(1).toLowerCase()
  return { tsx: ts.ScriptKind.TSX, jsx: ts.ScriptKind.JSX, js: ts.ScriptKind.JS, mjs: ts.ScriptKind.JS, cjs: ts.ScriptKind.JS }[e] ?? ts.ScriptKind.TS
}

export function parse(ts, src, file = 'x.ts') {
  return ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, scriptKind(ts, file))
}

const isJsDoc = (ts, node) => node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode

function leaves(ts, sf) {
  const out = []
  const walk = node => {
    if (isJsDoc(ts, node)) return
    // A token that carries only JSDoc children (the end-of-file token after a
    // trailing /** */ block) is still a leaf.
    const kids = node.getChildren(sf).filter(k => !isJsDoc(ts, k))
    if (!kids.length) { out.push(node); return }
    for (const k of kids) walk(k)
  }
  walk(sf)
  return out
}

// Non-comment tokens of a file, for the edit guard.
export function tokenSequence(ts, src, file) {
  const sf = parse(ts, src, file)
  return leaves(ts, sf).map(n => `${n.kind}:${n.kind === ts.SyntaxKind.EndOfFileToken ? '' : n.getText(sf)}`)
}

export function parseErrors(ts, src, file) {
  return (parse(ts, src, file).parseDiagnostics || []).length
}

export function scanTs(ts, src, file = 'x.ts') {
  const sf = parse(ts, src, file)
  const found = new Map()
  let firstCode = Infinity
  const shebang = ts.getShebang ? ts.getShebang(src) : undefined
  if (shebang) found.set(0, { start: 0, end: shebang.length, kind: 'shebang' })
  for (const leaf of leaves(ts, sf)) {
    if (leaf.kind === ts.SyntaxKind.JsxText || leaf.kind === ts.SyntaxKind.JsxTextAllWhiteSpaces) continue
    const tokStart = leaf.kind === ts.SyntaxKind.EndOfFileToken ? leaf.end : leaf.getStart(sf)
    // Zero-width nodes (an empty SyntaxList) are not code.
    if (leaf.kind !== ts.SyntaxKind.EndOfFileToken && leaf.end > tokStart) firstCode = Math.min(firstCode, tokStart)
    const ranges = [...(ts.getTrailingCommentRanges(src, leaf.pos) || []), ...(ts.getLeadingCommentRanges(src, leaf.pos) || [])]
    for (const r of ranges) {
      if (r.end > tokStart || found.has(r.pos)) continue
      found.set(r.pos, { start: r.pos, end: r.end, kind: r.kind === ts.SyntaxKind.SingleLineCommentTrivia ? 'line' : 'block' })
    }
  }
  return finish(src, [...found.values()].sort((a, b) => a.start - b.start), firstCode)
}

// ---------- Hand scanner (fallback, approximate) ----------

const LS = String.fromCharCode(0x2028), PS = String.fromCharCode(0x2029)
const TERM = new Set(['\n', '\r', LS, PS])
const SPLIT_LINES = new RegExp('\r\n|[\n\r' + LS + PS + ']')
const REGEX_AFTER = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', ';', '+', '-', '*', '%', '<', '>', '~', '^', '', '=>', '}', 'kw)', '...'])
const REGEX_KEYWORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await'])
const PAREN_KEYWORDS = new Set(['if', 'while', 'for', 'with'])

export function scanHand(src, file = 'x.ts') {
  const jsx = JSX_EXT.has(extname(file).slice(1).toLowerCase())
  const len = src.length
  const out = []
  let i = 0
  let prev = ''
  let firstCode = Infinity
  if (src.startsWith('#!')) { while (i < len && !TERM.has(src[i])) i++; out.push({ start: 0, end: i, kind: 'shebang' }) }
  const regexOk = () => REGEX_AFTER.has(prev) || REGEX_KEYWORDS.has(prev)
  const code = () => { if (i < firstCode) firstCode = i }
  const lineComment = () => { const s = i; while (i < len && !TERM.has(src[i])) i++; out.push({ start: s, end: i, kind: 'line' }) }
  const blockComment = () => { const s = i; const e = src.indexOf('*/', i + 2); i = e < 0 ? len : e + 2; out.push({ start: s, end: i, kind: 'block' }) }
  const skipString = q => {
    i++
    while (i < len && src[i] !== q) {
      if (src[i] === '\\') i += src[i + 1] === '\r' && src[i + 2] === '\n' ? 2 : 1
      else if (TERM.has(src[i])) break
      i++
    }
    i++
  }
  const skipRegex = () => {
    i++
    let cls = false
    while (i < len) {
      const c = src[i]
      if (c === '\\') { i += 2; continue }
      if (TERM.has(c)) break
      if (cls) { if (c === ']') cls = false } else if (c === '[') cls = true
      else if (c === '/') { i++; break }
      i++
    }
    while (i < len && /[A-Za-z]/.test(src[i])) i++
  }
  const template = () => {
    i++
    while (i < len) {
      const c = src[i]
      if (c === '\\') { i += 2; continue }
      if (c === '`') { i++; return }
      if (c === '$' && src[i + 1] === '{') { i += 2; codeUntilBrace(); continue }
      i++
    }
  }
  const jsxElement = () => {
    // i at '<' of an opening tag or fragment
    i++
    let angle = 0 // type arguments on the tag name: <Input<string> ...>
    while (i < len && !(angle === 0 && (src[i] === '>' || (src[i] === '/' && src[i + 1] === '>')))) {
      const c = src[i]
      if (c === '/' && src[i + 1] === '/') { lineComment(); continue }
      if (c === '/' && src[i + 1] === '*') { blockComment(); continue }
      if (c === '"' || c === "'") { skipString(c); continue }
      if (c === '{') { i++; codeUntilBrace(); continue }
      if (c === '<') angle++
      else if (c === '>') angle--
      i++
    }
    if (src[i] === '/') { i += 2; prev = ')'; return }
    i++
    // children
    while (i < len) {
      const c = src[i]
      if (c === '{') { i++; codeUntilBrace(); continue }
      if (c === '<' && src[i + 1] === '/') {
        while (i < len && src[i] !== '>') {
          if (src[i] === '/' && src[i + 1] === '/') { lineComment(); continue }
          if (src[i] === '/' && src[i + 1] === '*') { blockComment(); continue }
          i++
        }
        i++; prev = ')'; return
      }
      if (c === '<') { jsxElement(); continue }
      i++
    }
  }
  const parens = []
  const codeUntilBrace = () => {
    // scans code; returns after the unmatched closing brace
    let depth = 0
    const savedParens = parens.length
    prev = '{'
    while (i < len) {
      const c = src[i], d = src[i + 1]
      if (c === '/' && d === '/') { lineComment(); continue }
      if (c === '/' && d === '*') { blockComment(); continue }
      if (TERM.has(c) || /\s/.test(c)) { i++; continue }
      code()
      if (c === '"' || c === "'") { skipString(c); prev = 'str'; continue }
      if (c === '`') { template(); prev = 'str'; continue }
      if (c === '{') { depth++; prev = '{'; i++; continue }
      if (c === '}') { i++; if (depth === 0) { parens.length = savedParens; prev = 'str'; return } depth--; prev = '}'; continue }
      if (c === '(') { parens.push(PAREN_KEYWORDS.has(prev)); prev = '('; i++; continue }
      if (c === ')') { prev = parens.pop() ? 'kw)' : ')'; i++; continue }
      if (c === ']') { prev = ')'; i++; continue }
      if ((c === '+' || c === '-') && d === c) { prev = (prev === ')' || prev === 'id' || prev === 'str') ? 'post' : c; i += 2; continue }
      if (c === '/') { if (regexOk()) { skipRegex(); prev = 'regex' } else { prev = '/'; i++ } continue }
      // <T,>(x) => x and <T extends U>(x) => x are generic arrows, not JSX.
      if (jsx && c === '<' && regexOk() && /[A-Za-z>]/.test(d || '') && !/^<[A-Za-z_$][\w$]*\s*(,|extends\s)/.test(src.slice(i, i + 64))) { jsxElement(); continue }
      if (/[A-Za-z_$0-9]/.test(c)) {
        let j = i
        while (j < len && /[A-Za-z_$0-9]/.test(src[j])) j++
        const w = src.slice(i, j)
        prev = REGEX_KEYWORDS.has(w) || PAREN_KEYWORDS.has(w) ? w : 'id'
        i = j
        continue
      }
      if (c === '=' && d === '>') { prev = '=>'; i += 2; continue }
      if (c === '.' && d === '.' && src[i + 2] === '.') { prev = '...'; i += 3; continue }
      prev = c
      i++
    }
  }
  prev = ''
  // top level: same as codeUntilBrace but an unmatched '}' is ignored
  while (i < len) {
    codeUntilBrace()
  }
  return finish(src, out.sort((a, b) => a.start - b.start), firstCode)
}

// ---------- shared ----------

function lineStarts(src) {
  const starts = [0]
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (c === '\r' && src[i + 1] === '\n') { starts.push(i + 2); i++ } else if (TERM.has(c)) starts.push(i + 1)
  }
  return starts
}

function finish(src, list, firstCode) {
  const starts = lineStarts(src)
  let cursor = 0
  const lineOf = p => { while (cursor + 1 < starts.length && starts[cursor + 1] <= p) cursor++; return cursor + 1 }
  return list.map(c => {
    const text = src.slice(c.start, c.end)
    const line = lineOf(c.start)
    const lines = c.kind === 'block' ? lineStarts(text).length : 1
    return { ...c, line, lines, text, lead: c.start < firstCode }
  })
}

const BLOCK_ONLY = [/^eslint\s+\S+\s*:/, /^eslint-env\s/, /^globals?\s/, /^jshint\s/, /^jslint\s/, /^exported\s/]
const DIRECTIVES = [
  [/^@ts-(check|nocheck|ignore|expect-error)\b/, m => m[0]],
  [/^(eslint-disable-next-line|eslint-disable-line|eslint-disable|eslint-enable)(\s|$)/, m => m[1]],
  [/^biome-ignore(-all|-start|-end)?(\s|$)/, m => 'biome-ignore' + (m[1] || '')],
  [/^biome-ignore(-all|-start|-end)?:/, m => 'biome-ignore' + (m[1] || '')],
  [/^prettier-ignore(-start|-end|-attribute)?(\s|$)/, m => 'prettier-ignore' + (m[1] || '')],
  [/^(istanbul|c8|v8)\s+ignore\b/, m => `${m[1]} ignore`],
  [/^[#@]__(PURE|NO_SIDE_EFFECTS)__$/, m => m[0]],
  [/^webpack[A-Z]\w*\s*:/, () => 'webpack'],
  [/^@vite-ignore(\s|$)/, () => '@vite-ignore'],
  [/^@(jest|vitest)-environment\s/, m => `@${m[1]}-environment`],
  [/^@deno-types\s*=/, () => '@deno-types'],
  [/^(deno-lint-ignore|deno-fmt-ignore)(-file)?(\s|$)/, m => m[1]],
  [/^oxlint-(disable|enable)/, () => 'oxlint'],
  [/^@jsx(ImportSource|Runtime|Frag)?\s/, m => '@jsx' + (m[1] || '')],
  [/^@flow\b/, () => '@flow'],
  [/^tslint:(disable|enable)/, () => 'tslint'],
  [/^#\s*source(Mapping)?URL=/, () => 'sourceMappingURL'],
]
const JSDOC_TYPES = /@(type|typedef|template|callback|satisfies|import|overload)\b|@(param|returns?|this|enum|extends|augments|implements)\s*\{/

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Why a comment is protected, or null. Protected comments never count.
// Comment body without delimiters; for blocks, the leading " * " decoration of
// every line is dropped so multi-line directives read like one-line ones.
export function commentBody(cm) {
  const t = cm.text
  if (cm.kind !== 'block') return t.replace(/^\/\/\/?/, '').trim()
  return t.replace(/^\/\*+!?|\*+\/$/g, '').split(SPLIT_LINES).map(l => l.replace(/^\s*\*?\s?/, '')).join('\n').trim()
}

const LICENSE_TEXT = /copyright|\(c\)|©|licensed under|all rights reserved|SPDX-License-Identifier|@license\b/i

export function protectedKey(cm, { markers = [], jsdocTypes = false } = {}) {
  if (cm.kind === 'shebang') return 'shebang'
  const t = cm.text
  if (t.startsWith('///') && /^\/\/\/\s*<(reference|amd-)/.test(t)) return 'triple-slash'
  const body = commentBody(cm)
  if (cm.licenseRun) return 'license'
  if (/\bgenerated\b/i.test(t) && /\bdo not edit\b|\bdon't edit\b/i.test(t)) return 'generated'
  if (cm.kind === 'block' && (/^\/\*!/.test(t) || /@license\b|@preserve\b/.test(t))) return 'license'
  if (/SPDX-License-Identifier:/.test(t)) return 'license'
  for (const m of markers) if (new RegExp(`(?<![\\w-])${escapeRe(m)}(?![\\w-])`).test(t)) return `marker:${m}`
  for (const [re, key] of DIRECTIVES) { const m = body.match(re); if (m) return key(m) }
  if (cm.kind === 'block') for (const re of BLOCK_ONLY) if (re.test(body)) return body.split(/[\s:]/)[0]
  if (jsdocTypes && cm.kind === 'block' && t.startsWith('/**') && JSDOC_TYPES.test(t)) return 'jsdoc-type'
  return null
}

// The license header is the first contiguous run of comments before any code
// (no blank line inside it), and only when that run reads like a license.
export function annotate(comments, opts = {}) {
  const lead = comments.filter(c => c.lead && c.kind !== 'shebang')
  const run = []
  for (const c of lead) {
    const last = run[run.length - 1]
    if (last && c.line > last.line + last.lines) break
    run.push(c)
  }
  const isLicense = run.some(c => LICENSE_TEXT.test(c.text))
  const inRun = new Set(isLicense ? run : [])
  return comments.map(c => ({ ...c, protected: protectedKey({ ...c, licenseRun: inRun.has(c) }, opts) }))
}

export function scanFile(src, file, { ts = null, markers = [], jsdocTypes = false } = {}) {
  const raw = ts ? scanTs(ts, src, file) : scanHand(src, file)
  const js = JS_EXT.has(extname(file).slice(1).toLowerCase())
  return annotate(raw, { markers, jsdocTypes: jsdocTypes && js })
}

export function summarize(comments) {
  const count = comments.filter(c => !c.protected).reduce((n, c) => n + c.lines, 0)
  const prot = {}
  for (const c of comments) if (c.protected) prot[c.protected] = (prot[c.protected] || 0) + 1
  return { count, protected: prot }
}

// ---------- self-test ----------

// [source, file name, expected counted spans as [start, end] pairs, ts-only?]
const CASES = [
  ['const a = 1 // note', 'a.ts', [[12, 19]]],
  ['const r = /[/*]/;', 'a.ts', []],
  ['const r = /"/; const s = 1 // real', 'a.ts', [[27, 34]]],
  ['const t = `a ${b /* inside */ } c`', 'a.ts', [[17, 29]]],
  ['const t = `x ${`y ${z}`} // not a comment`', 'a.ts', []],
  ['const u = "http://example.com"', 'a.ts', []],
  ['const d = a / b / c', 'a.ts', []],
  ['if (x) return /a\\/b/.test(s)', 'a.ts', []],
  ['x = y // i18n-measure', 'a.ts', []],
  ['// eslint-disable-next-line\nfoo()', 'a.ts', []],
  ['/* eslint-disable */', 'a.ts', []],
  ['/*\n * Copyright 2026 X\n */\nconst a = 1', 'a.ts', []],
  ['const a = 1\n/*\n * two\n */', 'a.ts', [[12, 25]]],
  ['// SPDX-License-Identifier: MIT', 'a.ts', []],
  ['/// <reference types="node" />', 'a.ts', []],
  ['const re = /\\/\\//g // after a slash regex', 'a.ts', [[19, 41]]],
  ['if (ok) /[//]/.test(s);', 'a.ts', []],
  ["if (ok) /'/.test(s); // real", 'a.ts', [[21, 28]]],
  ['let a=1; a++ / b; // real', 'a.ts', [[18, 25]]],
  ['const x = {} / n; // real', 'a.ts', [[18, 25]], 'ts-only'],
  ['// x\rdoWork();', 'a.ts', [[0, 4]]],
  ['const e = <div>hi</div> // note', 'a.tsx', [[24, 31]]],
  ['const e = <p>a // b</p>', 'a.tsx', []],
  ['const s = `${/[/*]/.test(s)}`', 'a.ts', []],
  ['// global state is shared', 'a.ts', [[0, 25]]],
  ['/* global foo */', 'a.ts', []],
  ['x() // i18n-measurement explains', 'a.ts', [[4, 32]]],
  ['// Copyright 2026 X\nconst a = 1', 'a.ts', []],
  ['// Copyright 2026 X\n// Licensed under MIT\nconst a = 1 // real', 'a.ts', [[54, 61]]],
  ['a' + LS + '// u' + LS + 'b', 'a.ts', [[2, 6]]],
  ['/** @type {number} */\nconst n = 1', 'a.js', []],
  ['/** @type {number} */\nconst n = 1', 'a.ts', [[0, 21]]],
  ['const m = 1\n/** trailing doc */', 'a.ts', [[12, 31]]],
  ['/**\n * @jsxImportSource preact\n */\nexport const e = 1', 'a.tsx', []],
  ['/*\n * eslint-disable no-console\n */\nfoo()', 'a.ts', []],
  ['// prettier-ignore -- keep matrix\nconst m = [1]', 'a.ts', []],
  ['/** @vitest-environment jsdom */\nconst a = 1', 'a.ts', []],
  ['// biome-ignore: reason\nconst a = 1', 'a.ts', []],
  ['// Code generated by protoc. DO NOT EDIT.\nconst a = 1', 'a.ts', []],
  ['// This file manages license keys.\n// TODO: clean up\nconst x = 1', 'a.ts', [[0, 34], [35, 52]]],
  ['// Copyright 2026 X\n\n// TODO: refactor\nconst x = 1', 'a.ts', [[21, 38]]],
  ['// (c) 2026 Name\nconst a = 1', 'a.ts', []],
  ['// Copyright 2026 X\n// stale note\n', 'a.ts', []],
  ['const f = <T,>(x: T) => x // real\nconst g = 1 // second', 'a.tsx', [[26, 33], [46, 55]]],
  ['const s = "a\\\r\nb // no";', 'a.ts', []],
  ['const e = <Input<string> val="a" /> // real', 'a.tsx', [[36, 43]]],
  ['const e = <div>hi</div /* close */ >', 'a.tsx', [[23, 34]]],
]

function runCases(name, scanFn) {
  let bad = 0, skipped = 0
  for (const [src, file, want, tsOnly] of CASES) {
    if (tsOnly && name === 'hand') { skipped++; continue }
    const got = annotate(scanFn(src, file), { markers: ['i18n-measure'], jsdocTypes: JS_EXT.has(extname(file).slice(1)) })
      .filter(c => !c.protected).map(c => [c.start, c.end])
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      bad++
      console.log(`FAIL [${name}] ${JSON.stringify(src)}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)
    }
  }
  const ran = CASES.length - skipped
  console.log(`${name} scanner: ${ran - bad} of ${ran} cases pass${skipped ? ` (${skipped} documented as unsupported in this scanner)` : ''}.`)
  return bad
}

// Ratchet lifecycle in a throwaway git repository under the system temp folder.
function lifecycleTest(tsFlag) {
  let git
  try { execFileSync('git', ['--version'], { stdio: 'ignore' }); git = (d, ...a) => execFileSync('git', a, { cwd: d, stdio: 'ignore' }) } catch { console.log('ratchet lifecycle: not tested (git not found).'); return 0 }
  const root = mkdtempSync(join(tmpdir(), 'comment-ratchet-test-'))
  const repo = name => { const d = join(root, name); mkdirSync(d); git(d, 'init', '-q'); git(d, 'config', 'user.email', 't@example.invalid'); git(d, 'config', 'user.name', 't'); return d }
  const run = (d, ...a) => {
    const log = console.log, err = console.error; console.log = console.error = () => {}
    try { return main([...a, '--repo', d, ...(tsFlag ? ['--typescript', tsFlag] : [])]) } catch { return 'threw' } finally { console.log = log; console.error = err }
  }
  let bad = 0
  const check = (name, ok) => { if (!ok) { bad++; console.log(`FAIL [lifecycle] ${name}`) } }
  try {
    let d = repo('rename')
    writeFileSync(join(d, 'old.ts'), '// Copyright 2026 X\nconst a = 1 // note\n'); git(d, 'add', '.'); run(d, '--update')
    git(d, 'mv', 'old.ts', 'new.ts'); run(d, '--accept', 'new.ts', '--reason', 'renamed from old.ts')
    check('rename: old path can be accepted away', run(d, '--accept', 'old.ts', '--reason', 'renamed to new.ts') === 0 && run(d) === 0)
    d = repo('deep')
    writeFileSync(join(d, '.comment-ratchet.json'), '{"baseline": "a/b/base.json"}'); writeFileSync(join(d, 'x.ts'), 'const a = 1 // n\n'); git(d, 'add', '.')
    check('missing baseline folder is created', run(d, '--update') === 0 && existsSync(join(d, 'a/b/base.json')))
    d = repo('outside')
    writeFileSync(join(d, '.comment-ratchet.json'), '{"baseline": "../escape.json"}'); git(d, 'add', '.')
    check('baseline outside the repository is refused', run(d, '--update') === 2 && !existsSync(join(root, 'escape.json')))
    d = repo('badjson'); writeFileSync(join(d, '.comment-ratchet.json'), '{bad')
    check('bad config JSON exits 2', run(d) === 2)
    d = repo('badre'); writeFileSync(join(d, '.comment-ratchet.json'), '{"exclude": ["("]}')
    check('bad exclude pattern exits 2', run(d) === 2)
    d = repo('scanner')
    writeFileSync(join(d, 'x.ts'), 'const a = 1 // n\n'); git(d, 'add', '.'); mkdirSync(join(d, 'scripts'))
    writeFileSync(join(d, 'scripts/comment-baseline.json'), JSON.stringify({ version: 2, scanner: loadTypeScript(d, tsFlag) ? 'approximate' : 'typescript', files: { 'x.ts': { count: 1, protected: {} } }, accepted: {} }))
    check('baseline from another scanner is refused', run(d) === 2)
    d = repo('gone')
    writeFileSync(join(d, 'x.ts'), 'const a = 1\n'); git(d, 'add', '.'); run(d, '--update'); rmSync(join(d, 'x.ts'))
    check('tracked file missing on disk does not crash', run(d) !== 'threw')
  } finally { rmSync(root, { recursive: true, force: true }) }
  console.log(`ratchet lifecycle: ${bad ? `${bad} checks failed` : '7 of 7 checks pass'}.`)
  return bad
}

function selfTest(ts, tsFlag) {
  let bad = runCases('hand', scanHand)
  if (ts) bad += runCases('typescript', (s, f) => scanTs(ts, s, f))
  else console.log('typescript scanner: not tested (TypeScript not found; pass --typescript <path to typescript.js>).')
  bad += lifecycleTest(tsFlag)
  // Windows global npm layout: <dir>\tsc.cmd beside <dir>\node_modules\typescript.
  const dir = mkdtempSync(join(tmpdir(), 'comment-ratchet-npm-'))
  const path = process.env.PATH, cts = process.env.COMMENT_TS
  try {
    mkdirSync(join(dir, 'node_modules/typescript/lib'), { recursive: true })
    writeFileSync(join(dir, 'tsc.cmd'), '@echo off\n')
    writeFileSync(join(dir, 'node_modules/typescript/lib/typescript.js'), 'module.exports = { createSourceFile() {}, selfTestStub: true }\n')
    process.env.PATH = dir; delete process.env.COMMENT_TS
    const found = loadTypeScript(null, null)
    const skipped = loadTypeScript(null, null, { local: false })
    const ok = !!(found && found.selfTestStub) && !skipped
    if (!ok) bad++
    console.log(`${ok ? 'TypeScript lookup: global npm layout found, and skipped in no-local mode.' : 'FAIL TypeScript lookup (global npm layout or no-local mode).'}`)
  } finally {
    process.env.PATH = path; if (cts !== undefined) process.env.COMMENT_TS = cts
    rmSync(dir, { recursive: true, force: true })
  }
  return bad === 0
}

// ---------- main ----------

function argValue(args, flag) { const k = args.indexOf(flag); return k >= 0 ? args[k + 1] : undefined }

const stripJsonComments = s => s.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n\r]*|\/\*[\s\S]*?\*\//g, m => m[0] === '"' ? m : '')

// Whether JSDoc types in this JavaScript file are read by the type checker:
// the file says @ts-check, or the nearest tsconfig.json / jsconfig.json between
// the file and the repository root enables checkJs or allowJs (a jsconfig.json
// always does).
export function jsdocTypesFor(repo, file, src = '') {
  if (!JS_EXT.has(extname(file).slice(1).toLowerCase())) return false
  if (/@ts-check\b/.test(src)) return true
  const top = resolve(repo)
  let dir = dirname(resolve(top, file))
  for (;;) {
    if (existsSync(join(dir, 'jsconfig.json'))) return true
    const p = join(dir, 'tsconfig.json')
    if (existsSync(p)) {
      try { return /"(checkJs|allowJs)"\s*:\s*true/.test(stripJsonComments(readFileSync(p, 'utf8'))) } catch { return true }
    }
    const up = dirname(dir)
    if (dir === top || up === dir || relative(top, dir).startsWith('..')) return false
    dir = up
  }
}

// Repository config, or an error string.
export function readConfig(dir) {
  const cfgFile = join(dir, '.comment-ratchet.json')
  let user = {}
  if (existsSync(cfgFile)) {
    try { user = JSON.parse(readFileSync(cfgFile, 'utf8')) } catch (e) { return { error: `Refusing: .comment-ratchet.json is not valid JSON (${e.message}).` } }
  }
  const cfg = { ...DEFAULTS, ...user }
  for (const k of ['extensions', 'exclude', 'markers']) if (!Array.isArray(cfg[k])) return { error: `Refusing: "${k}" in .comment-ratchet.json must be a list.` }
  try { cfg.excludeRe = cfg.exclude.map(p => new RegExp(p)) } catch (e) { return { error: `Refusing: bad "exclude" pattern in .comment-ratchet.json (${e.message}).` } }
  return { cfg }
}

function normalizeBase(raw) {
  if (raw && raw.version === 2) return raw
  const files = {}
  for (const [f, n] of Object.entries(raw || {})) files[f] = { count: n, protected: {} }
  return { version: 2, files, accepted: {} }
}

export function main(argv = process.argv.slice(2)) {
  const args = argv
  if (args.includes('--help') || args.includes('-h')) { console.log(HELP); return 0 }
  const tsFlag = argValue(args, '--typescript')
  const repoFlag = argValue(args, '--repo')
  if (args.includes('--self-test')) return selfTest(loadTypeScript(repoFlag || process.cwd(), tsFlag), tsFlag) ? 0 : 1

  const listFile = argValue(args, '--list')
  if (listFile) {
    const ext = extname(listFile).slice(1).toLowerCase()
    if (!SUPPORTED.includes(ext)) { console.error(`Unsupported file type .${ext}: this script reads JavaScript and TypeScript only.`); return 2 }
    const base = resolve(repoFlag || process.cwd())
    const { cfg, error } = readConfig(base)
    if (error) { console.error(error); return 2 }
    const ts = loadTypeScript(base, tsFlag)
    const src = readFileSync(resolve(listFile), 'utf8')
    const comments = scanFile(src, listFile, { ts, markers: cfg.markers, jsdocTypes: jsdocTypesFor(base, resolve(listFile), src) })
    const scanner = ts ? 'typescript' : 'approximate'
    if (args.includes('--json')) console.log(JSON.stringify({ path: listFile, scanner, comments: comments.map(({ kind, start, end, line, lines, text, protected: p }) => ({ kind, start, end, line, lines, text, protected: p })) }, null, 2))
    else {
      if (!ts) console.error('Scanner: approximate (TypeScript not found).')
      for (const c of comments) console.log(`${c.line}: ${c.protected ? `[protected ${c.protected}] ` : ''}${c.text.split(SPLIT_LINES)[0]}`)
    }
    return 0
  }

  const cwd = resolve(repoFlag || process.cwd())
  let repo
  try { repo = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim() } catch { console.error(`Not a git repository: ${cwd}`); return 2 }
  const { cfg, error } = readConfig(repo)
  if (error) { console.error(error); return 2 }
  const badExt = cfg.extensions.filter(e => !SUPPORTED.includes(String(e).replace(/^\./, '').toLowerCase()))
  if (badExt.length) { console.error(`Refusing: unsupported extensions in config: ${badExt.join(', ')}. This script counts JavaScript and TypeScript only.`); return 2 }
  const baselineFile = resolve(repo, String(cfg.baseline))
  const rel = relative(resolve(repo), baselineFile)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) { console.error(`Refusing: the baseline path ${cfg.baseline} is outside the repository.`); return 2 }
  const ts = loadTypeScript(repo, tsFlag)
  const scanner = ts ? 'typescript' : 'approximate'
  const exclude = cfg.excludeRe
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean)
  const exts = new Set(cfg.extensions.map(e => String(e).replace(/^\./, '').toLowerCase()))
  const kept = tracked.filter(f => !exclude.some(r => r.test(f)))
  const missing = kept.filter(f => exts.has(extname(f).slice(1).toLowerCase()) && !existsSync(join(repo, f)))
  const files = kept.filter(f => exts.has(extname(f).slice(1).toLowerCase()) && !missing.includes(f))
  const skipped = {}
  for (const f of kept) { const lang = CODE_LANGS[extname(f).slice(1).toLowerCase()]; if (lang) skipped[lang] = (skipped[lang] || 0) + 1 }

  const now = {}
  for (const f of files) {
    const src = readFileSync(join(repo, f), 'utf8')
    const s = summarize(scanFile(src, f, { ts, markers: cfg.markers, jsdocTypes: jsdocTypesFor(repo, f, src) }))
    if (s.count || Object.keys(s.protected).length) now[f] = s
  }
  console.log(`Scanner: ${ts ? 'typescript' : 'approximate (TypeScript not found; counts may be off)'}.`)
  if (Object.keys(skipped).length) console.log(`Not counted (unsupported languages): ${Object.entries(skipped).map(([l, n]) => `${l} ${n} files`).join(', ')}.`)
  if (missing.length) console.log(`Tracked but missing on disk (not counted): ${missing.join(', ')}.`)

  const hasBase = existsSync(baselineFile)
  let raw = null
  if (hasBase) { try { raw = JSON.parse(readFileSync(baselineFile, 'utf8')) } catch (e) { console.error(`Refusing: ${cfg.baseline} is not valid JSON (${e.message}).`); return 2 } }
  const base = normalizeBase(raw)
  if (hasBase && base.scanner && base.scanner !== scanner) {
    console.error(`Refusing: the baseline was made with the ${base.scanner} scanner and this run uses the ${scanner} scanner, so the counts are not comparable. ${base.scanner === 'typescript' ? 'Make TypeScript available (install it in the repository or pass --typescript).' : 'Recreate the baseline in a reviewed commit: move it aside and run --update.'}`)
    return 2
  }
  const allow = f => base.files[f]?.count ?? 0
  const grew = Object.entries(now).filter(([f, s]) => s.count > allow(f)).map(([f, s]) => `${f}: ${allow(f)} -> ${s.count} comment lines`)
  const lost = []
  for (const [f, b] of Object.entries(base.files)) for (const [k, n] of Object.entries(b.protected || {})) {
    const have = now[f]?.protected[k] ?? 0
    if (have < n) lost.push(`${f}: protected "${k}" ${n} -> ${have}`)
  }
  const total = o => Object.values(o).reduce((a, s) => a + s.count, 0)
  const write = b => {
    mkdirSync(dirname(baselineFile), { recursive: true })
    writeFileSync(baselineFile, JSON.stringify({ version: 2, scanner, files: Object.fromEntries(Object.entries(b.files).sort()), accepted: b.accepted }, null, 2) + '\n')
  }

  const acceptPath = argValue(args, '--accept')
  if (acceptPath) {
    const reason = (argValue(args, '--reason') || '').trim()
    if (!reason) { console.error('--accept needs --reason "<text>".'); return 2 }
    const f = acceptPath.replace(/\\/g, '/')
    if (!files.includes(f) && !missing.includes(f) && base.files[f]) {
      // Renamed, deleted or newly excluded: drop the old entry, keep the reason.
      const prev = base.files[f]
      delete base.files[f]
      base.accepted[f] = { reason, from: prev, to: null }
      write(base)
      console.log(`Accepted ${f}: removed from the baseline (no longer a tracked, counted file). Reason recorded in ${cfg.baseline}.`)
      return 0
    }
    if (!files.includes(f)) { console.error(`Refusing: ${f} is not a tracked, counted file${missing.includes(f) ? ' (it is tracked but missing on disk; restore it or git rm it first)' : ' and has no baseline entry'}.`); return 2 }
    const prev = base.files[f]
    base.files[f] = now[f] || { count: 0, protected: {} }
    base.accepted[f] = { reason, from: prev ?? null, to: base.files[f] }
    write(base)
    console.log(`Accepted ${f}: ${prev?.count ?? 0} -> ${base.files[f].count} comment lines. Reason recorded in ${cfg.baseline}.`)
    return 0
  }

  if (args.includes('--update')) {
    if (hasBase && (grew.length || lost.length)) { console.log('Refusing to update; fix these or use --accept:\n  ' + [...grew, ...lost].join('\n  ')); return 1 }
    base.files = now
    write(base)
    console.log(`Baseline written: ${total(now)} comment lines in ${Object.keys(now).length} files.`)
    return 0
  }
  if (!hasBase) { console.log(`No baseline at ${cfg.baseline}. Run with --update once to create it.`); return 1 }
  console.log(`Comment lines: ${total(now)} (baseline ${total(base.files)}).`)
  if (grew.length) console.log('New comments are not allowed. Put the reason in the decision records or in the code itself, or use --accept with a reason:\n  ' + grew.join('\n  '))
  if (lost.length) console.log('Protected comments disappeared. Restore them, or use --accept with a reason:\n  ' + lost.join('\n  '))
  if (grew.length || lost.length) return 1
  const shrank = Object.entries(base.files).filter(([f, b]) => (now[f]?.count ?? 0) < b.count)
  if (shrank.length) console.log(`${shrank.length} files are below the baseline; run with --update to lock it in.`)
  return 0
}

function same(a, b) {
  try {
    const norm = p => { const r = realpathSync.native(resolve(p)); return process.platform === 'win32' ? r.toLowerCase() : r }
    return norm(a) === norm(b)
  } catch { return false }
}

const self = fileURLToPath(import.meta.url)
if (process.argv[1] && (same(process.argv[1], self) || basename(process.argv[1]) === basename(self))) process.exit(main())
