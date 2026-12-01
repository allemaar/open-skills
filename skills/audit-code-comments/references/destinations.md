# Destinations: ADRs and issues

## ADR entries (strict mode)

- Use the repository's existing decision-record folder; otherwise docs/adr with one record per area (for example core, UI, tests, tooling) and an index.
- Entry shape: a sentence-case title of 3 to 7 words, `Decision:` one sentence, `Why:` one or two plain sentences. Group entries under the file or symbol they govern; name symbols, never line numbers.
- Drop candidates whose "why" only restates the decision, field descriptions, and inventories.

### Validate before deleting the source comment

Every entry is checked before its comment is removed:

| Claim type | Needs |
|---|---|
| What the code does | Read the code path and confirm it behaves as stated. |
| A measured limit (timing, size, rate, count) | A test, a recorded measurement, or history (commit, issue) that shows the number. |
| An outside constraint (API, platform, law, spec) | A link to the spec or vendor documentation, or history that shows it. |

If the claim cannot be backed, keep the comment in place, mark it **uncertain** in the report and write no entry. When two entries disagree, read the code and keep only the one it supports. Comments often record intent rather than behaviour.

### Signposts

A signpost is the exception, not the default. Keep one only when the classifier can name either (a) a silent failure that tests are unlikely to catch if the rule is broken (output vanishes, another tool stops working, data is overwritten), or (b) a safety or privacy rule (who may restore, which paths may open, where secrets may come from). A desktop quirk, a layout measurement or a translation rule is an ADR entry only. Expect roughly one signpost per 10 to 15 decisions; a much higher share means the rule is being read too loosely. Where a name or a guard in the code could carry the rule instead (a wrapper function, an assertion), draft a follow-up issue for that and keep the signpost until it lands.

Within those limits strict mode may leave a **signpost**: a single-line comment that names the ADR entry, such as `// See ADR core: retry after idle drop`. A signpost carries no explanation of its own. Remove the original comment with the script, add the signpost as a new line, and check the file against its pre-edit copy with `comment-spans.mjs compare` (non-comment tokens must be unchanged). Count signposts in the report.

## Issue drafts (excuse comments)

- One issue per underlying problem, not per comment. Search open issues first; a comment that already links an issue keeps that link and gets no new draft.
- Shape: imperative title, then what happens, why it matters, a suggested fix. Name symbols and files, never line numbers.
- Do not propose removing compatibility, migration or recovery code without evidence it is unused.
- The excuse comment stays until the issue is filed and its link is known. Then remove it, or replace it with a one-line link (`// Tracked in <issue url>`) the same way as a signpost: script removal, new line, `compare`.
- Cold review all drafts before filing (step 8). Filing needs the person's yes.

## Publish safety (ADRs and issues)

Before anything reaches a public surface, remove:

- internal ticket, ruling or ledger ids;
- names and roles of private people, private paths, usernames, machine names;
- agent, model or tool attribution, and process history ("round 3", dates of internal reviews);
- secrets of any kind. A comment that held a secret is reported through the repository's security policy and is never quoted.

A privacy or security defect goes through the repository's security policy instead of a public issue.

[load.complete] audit-code-comments.destinations
