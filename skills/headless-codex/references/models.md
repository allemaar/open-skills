# Codex headless model availability

This page explains model evidence. The machine-readable freshness source is `model-state.json`, checked before every run by `../scripts/check-model-freshness.mjs` when Node is available or by the identical `policy.reminderDays` logic in `SKILL.md`. Missing, future-dated, failed, or invalidated evidence is due immediately. A due snapshot is never refreshed automatically, and an explicit Handler selection is never replaced by a recommendation.

Dated catalog observations and their actual verification times live in bundled [model-selection.md](model-selection.md) and the `codex-local-catalog` entry in [model-state.json](model-state.json). Use those records for historical evidence and rediscover the target runtime before execution; this page maintains no competing catalog or verification date.

Model availability is runtime-, account-, workspace-, and client-specific. Discover it immediately before a consequential run:

```text
codex debug models
```

Use only entries whose local catalog reports `visibility: "list"`. Treat hidden or other visibility values as implementation detail, not selectable evidence. Do not use the OpenAI API model catalog as a Codex CLI allowlist.

## Local selection boundary

Validate the exact selected model and effort against current exposed entries. Fill only an unspecified field; an unavailable explicit choice stops the run. Read the bundled task/provider starting policy as inferred guidance, separate from catalog visibility, account entitlement and successful execution. Treat any hidden or retired-model observations in the dated matrix as history until checked in this runtime. An effort that delegates, such as Codex `ultra`, is not eligible for a leaf task.

## Official documentation, kept separate

The historical 2026-10-14 official-documentation review ([Codex models](https://learn.chatgpt.com/docs/models)) documents GPT-6 Astra, GPT-6.1 Sol, GPT-6 Sol, GPT-6 Luna and the GPT-5.6 Sol, Terra, and Luna family. These pages describe model capabilities and supported reasoning efforts for OpenAI products and APIs. They do not guarantee Codex CLI availability for any particular account.

- [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) documents non-interactive `codex exec`, model and permission selection, and CLI use in repeatable workflows.
- [Build skills](https://learn.chatgpt.com/docs/build-skills) documents literal `$skill-name` invocation and progressive skill loading.
- [GPT-6 Astra](https://developers.openai.com/api/docs/guides/latest-model) was recorded as a model guidance entry point in that review; verify the current destination before relying on it; it explicitly notes that supported reasoning settings vary by model.
- [GPT-5.6 Sol](https://developers.openai.com/api/docs/models/gpt-5.6-sol), [GPT-5.6 Terra](https://developers.openai.com/api/docs/models/gpt-5.6-terra), and [GPT-5.6 Luna](https://developers.openai.com/api/docs/models/gpt-5.6-luna) document those API model variants.

The local CLI catalog is authoritative for a headless run. Documentation is authoritative for documented behavior, but not for account entitlement or local selection.
