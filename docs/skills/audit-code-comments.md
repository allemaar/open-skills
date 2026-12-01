# audit-code-comments

[All skill guides](../README.md) · [Catalog](../../SKILLS.md)

A codebase collects comments that repeat a function name, describe code that has since changed, or say "for now" about a shortcut nobody tracked. Deleting them by keyword or length removes the few that hold a real reason, and can remove comments that tools read. This skill judges each comment beside its code first, and changes the repository only afterwards and only as far as the mode allows.

Report and issues-only write nothing to the repository. Prune deletes tautology and stale comments on a new branch; strict also moves each validated decision into an ADR entry and needs your recorded yes that you own the comment policy. Removal goes through the TypeScript compiler or Python's tokenize, and a guard refuses any edit that changes non-comment tokens or an unselected comment. Lint, type, coverage, bundler and license comments, plus markers your code reads, are protected in every mode.

## Where it fits

Use this when the comments themselves are the subject. Cold-review independently checks the issue drafts and ADR entries before filing; insight-cross-examine can settle the mode and comment policy when owners disagree. Prose-audit covers documentation prose, and audit-coupled-constant covers duplicated values.

**Family:** Code & architecture. **Subagents:** Conditional.

## When to use it

- Comments in a repository repeat the code, contradict it or hide postponed work, and you want an inventory before anyone edits.
- You want TODO and workaround comments turned into issue drafts, or recorded reasons moved into ADR entries.
- You want a JavaScript or TypeScript repository to stop gaining comments, with a per-file comment ratchet.

## When not to use it

- You want a diff reviewed for bugs; use cold-review.
- The text is documentation prose rather than code comments; use prose-audit.
- You need removals in Go or another language without a bundled remover; those stay report-only.

## How to use it

Start with a concrete request. For example:

```text
/audit-code-comments Run report mode on src/ in this repository: count the comments, classify them and list issue and ADR candidates without editing anything.
```

## Flow

1. Confirm the repository, base branch, mode, paths and whether a ratchet is wanted; record the starting commit. Without a named mode it runs report.
2. Build the protected list, including a repository search for words that code reads from comments, and note generated, vendored and string-catalog paths to exclude.
3. Count comments with the skill's own listers and size the run; anything beyond the small tier waits for a budget yes.
4. Give each comment in scope exactly one category: tautology, stale, excuse, decision, keep or uncertain.
5. Show counts, every uncertain item, samples and the removal estimate; prune and strict need a yes on the classification before a branch is created.
6. Draft issues for excuses and, in strict, validated ADR entries; remove comments only through the parser-backed scripts whose guards must pass.
7. Run an independent review of drafts before filing or merging, verify builds and protected markers after edits, add the ratchet if opted in, then report and hand off.

## Common questions

**Will it delete a TODO comment right away?**

No. An excuse comment stays until its issue is filed and linked. Then it is removed or replaced with a one-line link to the issue.

**What happens to a comment it cannot judge?**

It is classified uncertain, kept in place and listed in the report. Unclassified comments are never removed.

**Does it use my repository's TypeScript install?**

Not for audits. The remover takes the compiler only from an explicit path outside the audited repository, and fetching one is a download that needs your yes first. The ratchet, meant for your own CI, may use the repository's compiler.

**What does the ratchet guarantee?**

Each counted file may lose ordinary comments but not gain them, and protected comments recorded in the baseline may not disappear. It counts lines and kinds, not identities, so a swapped comment within the allowance still needs review.

## It is working when

- Every comment in scope, or in the stated sample, has exactly one category with recorded evidence, and uncertain items are listed rather than removed.
- Removals passed the token guard, protected markers are still present, and issue drafts and ADR entries carry no internal ids, private names, paths or secrets.

## Subagents

Up to about 150 comments it works inline. Larger scopes use a reviewed pilot batch, then read-only classification workers of about 150 to 200 comments each, with the same batches run inline when subagents are unavailable. An independent review of issue drafts and ADR entries is required before anything is filed or merged; cold-review is one way to run it.

This describes the skill's own workflow. Available tools and the runtime's permission rules still apply.

## What you get

A classification report with counts per category, uncertain items and removal estimates; in the modes that allow it, issue drafts, validated ADR entries, a branch with guarded removals and an optional comment ratchet. Filing, commits, pushes and pull requests wait for your yes.

## Source and installation

The guide explains usage. Read the linked skill and its applicable references before running it; they contain the full conditions and safeguards.

- [skills/audit-code-comments/SKILL.md](../../skills/audit-code-comments/SKILL.md)
- [skills/audit-code-comments/references/classify.md](../../skills/audit-code-comments/references/classify.md)
- [skills/audit-code-comments/references/protected-comments.md](../../skills/audit-code-comments/references/protected-comments.md)
- [skills/audit-code-comments/references/parsing.md](../../skills/audit-code-comments/references/parsing.md)
- [skills/audit-code-comments/references/destinations.md](../../skills/audit-code-comments/references/destinations.md)
- [skills/audit-code-comments/references/ratchet.md](../../skills/audit-code-comments/references/ratchet.md)
- [skills/audit-code-comments/references/field-notes.md](../../skills/audit-code-comments/references/field-notes.md)
- [Installation and updates](../installation.md)

[License](../../LICENSE) · [Trademark policy](../../TRADEMARK.md)
