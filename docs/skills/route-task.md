# route-task

[All skill guides](../README.md) · [Catalog](../../SKILLS.md)

Route-task is an explicitly requested experimental assessment of task requirements, scope, coupling, risk, uncertainty and verification. It can retain an uncalibrated numerical research record and a separate planning signal.

It does not select models or effort, resolve a live roster, dispatch work, or run automatically before other skills. Provider skills make their own bounded selections; headless-models is an optional comparison owner.

## Where it fits

Use this optional assessor when you explicitly want task assessment. Model choice belongs to the selected provider skill or headless-models; execution does not depend on route-task.

**Family:** Orchestration & dispatch. **Subagents:** No subagent step prescribed.

## When to use it

- You explicitly request task scoring or a task-requirements assessment.
- You want to examine unresolved design and verification needs.

## When not to use it

- You need model or effort selection, provider execution, a budget gate or an isolation decision.
- Routine dispatch where no task assessment was requested.

## How to use it

Start with a concrete request. For example:

```text
/route-task Size this database migration using the specification, affected components and required verification; state whether design is still open.
```

## Flow

1. Describe task requirements, uncertainty, verification and assurance needs from evidence.
2. If useful, compute the experimental axes and tuple without translating them into model or effort controls.
3. Return the independent design-open planning signal and unknowns.
4. Report inline; use a configured research sink only when authorized for this assessment.

## Common questions

**Does a high score automatically require a plan?**

No. The plan gate depends on unresolved design or a plan requirement, independently of the score.

**Do headless skills need this assessor?**

No. Each complete provider folder uses its bundled guidance without route-task, the selector or the updater.

## It is working when

- The response explains task requirements and unknowns without selecting a model, effort, venue or paid route.
- No assessment or logging is imposed on unrelated work.

## Subagents

The rubric recommends but does not dispatch.

This describes the skill's own workflow. Available tools and the runtime's permission rules still apply.

## What you get

An evidence-based task assessment, assurance needs, planning signal and optional experimental tuple.

## Source and installation

The guide explains usage. Read the linked skill and its applicable references before running it; they contain the full conditions and safeguards.

- [skills/route-task/SKILL.md](../../skills/route-task/SKILL.md)
- [Installation and updates](../installation.md)

[License](../../LICENSE) · [Trademark policy](../../TRADEMARK.md)
