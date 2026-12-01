# Ratchet

`scripts/comment-ratchet.mjs` (Node 18+, no required dependencies) counts comment lines per JavaScript or TypeScript file and fails when a file has more than its allowance, or when a protected comment recorded in the baseline is gone. Files may lose ordinary comments, never gain them.

Installing it is a separate opt-in. It writes to the repository, so it needs a clean working tree and the person's yes, in any mode. A ratchet-only request skips classification.

## Install in a repository

1. Copy `scripts/comment-ratchet.mjs` from this skill into the repository's `scripts/` folder.
2. Write `.comment-ratchet.json` at the repository root:

```json
{
  "extensions": ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"],
  "exclude": ["^vendor/", "^dist/"],
  "markers": [],
  "baseline": "scripts/comment-baseline.json"
}
```

   Use `[.]` instead of `\\.` in `exclude` patterns to avoid JSON escaping mistakes. Only JavaScript and TypeScript extensions are accepted; any other extension makes the script refuse to run.
3. Run `node scripts/comment-ratchet.mjs --self-test` (scanner cases plus a lifecycle check in a throwaway git repository under the system temp folder), then `--update` once to create the baseline.
4. Wire both `--self-test` and the plain check into the repository's existing check command or CI. An unwired ratchet enforces nothing.

## Behaviour

- The repository is the current directory, or `--repo <dir>`; never the script's own folder. `--list`, `--json` and `--self-test` run before any git or config lookup.
- Scanner: the TypeScript compiler when it resolves from the repository, a `tsc` on PATH (including a Windows global npm install) or `--typescript <path>`; otherwise a built-in scanner, and every run prints `approximate`. The built-in scanner does not handle division right after an object literal (`{} / n`); its self-test marks that case unsupported.
- The baseline records which scanner made it. A run with the other scanner refuses (exit 2) instead of comparing counts that do not match; make TypeScript available, or recreate the baseline in a reviewed commit.
- Files come from `git ls-files -z`, minus `exclude`. Tracked files in other languages are not counted; the script prints them as "Not counted" by language. Tracked files missing on disk are listed and not counted.
- `baseline` must be a path inside the repository; the folder is created when missing. A config that is not valid JSON, or a bad `exclude` pattern, stops the run with exit 2.
- Not counted (and tracked as protected): tool directives matched by their exact syntax (so `// global state is shared` counts, `/* global foo */` does not), license and generated-file headers, `/// <reference>`, shebangs, configured markers matched as whole tokens, and JSDoc type blocks in JavaScript files covered by `@ts-check`, `checkJs`, `allowJs` or a `jsconfig.json` (nearest config wins).
- The baseline stores, per file, the comment-line allowance and the count of each protected kind. The check fails when a file grows, when a protected kind present in the baseline drops, or when there is no baseline (deleting it does not disable the check).
- `--update` writes the first baseline and afterwards only lowers allowances; it refuses while any file grew or lost a protected comment.
- It counts lines and protected kinds, not identities: a file may swap one comment for another within its allowance, and one protected comment for another of the same kind (`/* eslint-disable no-eval */` for `/* eslint-disable no-console */`). Pair it with review of new comments.
- Signposts (`// See ADR ...`) and issue links (`// Tracked in ...`) left by a strict run count as ordinary comments. They usually fit in the allowance the removed comment freed; a file that grows needs `--accept` with a reason, or the repository can add the signpost wording to `markers` to exempt it.

## Renames, new files and reviewed growth

`--accept` resets one tracked file's allowance and protected counts to their current values and records the reason with the before and after values under `accepted` in the baseline. For a path that is no longer a tracked, counted file (the old name after a rename, a deleted file, a newly excluded file) it drops the baseline entry and records the reason with `to: null`. A rename therefore takes two accepts:

```bash
node scripts/comment-ratchet.mjs --accept src/new-name.ts --reason "renamed from src/old-name.ts"
node scripts/comment-ratchet.mjs --accept src/old-name.ts --reason "renamed to src/new-name.ts"
```

Use them in the same commit as the rename, the new file, or a reviewed change; the reason shows up in review as a baseline diff. Old one-number-per-file baselines are read and upgraded on the next write.

## Limits

- Concurrent branches that add comments fail after merge. Fix by removing the comment, or with `--accept` and a reason in the same pull request.
- Other languages need their own counter. Report their files as unsupported rather than claiming coverage.

[load.complete] audit-code-comments.ratchet
