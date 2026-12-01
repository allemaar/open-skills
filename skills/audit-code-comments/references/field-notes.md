# Field notes

Optional. Read when planning a large run or when a step looks unnecessary.

## From a full strict run (TypeScript plugin, about 150 files, 2026-11-30)

- Editing first and classifying later produced unclassified deletions. Workers handed 35 to 43 files fell back to keyword scripts; small batches and an explicit no-script rule fixed it.
- File lists written on Windows carried CRLF, so workers saw nothing and a whole pass was wasted. Lists are LF, and workers stop on a CRLF or empty list.
- Marker comments read by a guard were removed and the tests did not notice. Only a repository search found them.
- The first file selection skipped `.tsx`, leaving 21 files unaudited while the README claimed the code had no comments.
- Issue drafts and ADR entries copied internal ids, a private person's role and private paths straight from comments. A publish-safety pass and a cold review caught it before filing.
- A hand-written scanner without regex-literal and template-expression handling miscounted its own source. Edits now go through the TypeScript parser with a token guard, and the counter prefers it too.
- Two ADR entries contradicted each other; the code settled which was true. Entries are now validated before their comments go.
- Cost: roughly 3 to 4 million subagent tokens including reviews.

## From the first run of this skill (same plugin, 21 `.tsx` files, 2026-12-01)

- Workers asked to propose signposts marked 67 of about 190 decisions; the person trimmed them to 14. The signpost rule in destinations.md now requires a named silent failure or safety rule.
- Removal left 480 empty lines where whole-line comments had been; the removers now drop lines they empty.
- Removing a comment inside JSX left an empty `{ }` expression; check JSX files for it after removal.
- Two cold reviews of the new ADR entries found duplicates, tautologies, a stale number, and seven entries that promised more than the code does (one was a privacy claim the code did not keep). Validation by sampling was not enough: review every new entry against its code, and draft an issue where the original intent is stronger than the code.

## Prior art (researched 2026-12-01)

Public skills with overlapping goals:

- luongnv89/skills `comment-audit`: the same four-way sort, ADRs, issues and a ratchet, with per-gate approval; defaults to a full edit, and deletions are hand edits checked by diff.
- krzysztofbury/skills `comment-audit`: keeps a one-line `# Why:`, files one issue per module, reuses its own `audit_ratchet.py`.
- GrzywN/skills `no-comments`: a ban; knowledge moves to names, asserts, tests or `docs/`, with an oxc-based detector and a merge-base ratchet that sees swapped comments.
- khasky `awesome-code-cleanup`

Summarized from reviews that read each repository's default branch on 2026-12-01; not pinned to a commit.

Related tools and research:

- Stronger ratchets compare each file's comments with the merge base as a multiset and follow renames; count-only ratchets are simpler but cannot see a swapped comment.
- PHPStan, Psalm and Betterer baselines shrink automatically; raising one is an explicit, reviewed act.
- Comment classification studies (Steidl et al. 2013; Pascarella et al. 2019) reach high accuracy on common classes and weaker results on rare ones and across projects; automated labels are leads.
- Practitioner reports (unverified anecdotes, no citation kept): blanket "clean up" requests deleted compliance and auth notes; a prose-only ban let comments grow severalfold within weeks; a checked ratchet held.

## How this skill differs

- Edits only through a language tokenizer, with guards that refuse to write unless the non-comment token stream is unchanged and every unselected comment survives byte for byte. Go and other languages without a bundled remover are report-only.
- Four modes with hard limits: report and issues-only never write to the repository; prune and strict branch only after the classification is approved, and only on a clean tree. Strict needs a recorded yes on policy ownership.
- ADR entries are validated against code, tests, measurements, specs or history before their comment is deleted; unbacked reasons stay in place as uncertain. A one-line signpost may stay where the reason matters at the point of change.
- Excuse comments leave only after their issue is filed and linked.
- Comment text is treated as untrusted data; secrets found in comments are reported, never copied.
- The ratchet tracks protected comments as well as counts, records which scanner made the baseline, takes an explicit `--accept` with a recorded reason for renames, deletions and new files, and prints which languages it did not count.
- Path stages with separate budget approvals for large repositories.

[load.complete] audit-code-comments.field-notes
