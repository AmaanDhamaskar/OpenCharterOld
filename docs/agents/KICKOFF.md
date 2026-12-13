# Kickoff

How to start the build in a cloud session with either tool.

## Before the first session

1. Create the GitHub repository and push this scaffold.
2. Confirm or change the proposed licences in `docs/decisions/0001-licences.md`.
3. In the cloud environment's settings, provide as environment variables (never in the repository):
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
   `SUPABASE_DB_URL`, `OPENAI_API_KEY`, and `LLM_PROVIDER=openai` with an `LLM_MODEL`.
   Use a dedicated Supabase test project, not one holding real data.
4. Allow network access to the package registries, GitHub, your Supabase project and the model
   provider. Docker is needed for local Supabase; if the environment has none, say so in the prompt
   and the agents will use the remote test project through migrations only.
5. Set the autonomy mode and the evaluation spend limit in `docs/tasks/STATUS.md`.

## Claude Code

- Requires Claude Code 2.1.277 or later, which reads `AGENTS.md` when no `CLAUDE.md` exists. On the
  first session after an upgrade, or on Bedrock, Vertex or Foundry, it may not load automatically; the
  prompt below tells the session to read it explicitly, which covers that case.
- Main session: model Fable at high effort (`.claude/settings.json` requests this; confirm with
  `/model`).
- Subagents `executor` (Opus, high) and `reviewer` (Opus, xhigh) are defined in `.claude/agents/`.

## Codex

- Main session: `gpt-6.2-astra` at high reasoning effort (`.codex/config.toml`; or start with
  `codex -m gpt-6.2-astra` and set effort with `/model`).
- Subagents `executor` (`gpt-6.2-sol`, high) and `reviewer` (`gpt-6.2-sol`, xhigh) are defined in
  `.codex/agents/`.

## Prompt for the first session

```
You are the orchestrator for the OpenCharter build.

Read AGENTS.md in full, then docs/agents/ORCHESTRATION.md, docs/tasks/STATUS.md, docs/ROADMAP.md,
docs/PRODUCT.md, docs/ARCHITECTURE.md, docs/DESIGN.md and docs/SECURITY.md.

Then start milestone M0:
1. Create the branch milestone/M0.
2. Break M0 into task files in docs/tasks/M0/ using docs/tasks/TEMPLATE.md. Order them by dependency.
3. For each task, spawn one executor subagent, then one fresh reviewer subagent on its result.
   Merge only on APPROVE with green checks. Follow the fix-round limit.
4. Keep docs/tasks/STATUS.md current at every state change.
5. When all M0 tasks are done, run the milestone review, write docs/reviews/M0.md, open a pull
   request to main, and follow the autonomy setting.

Do not implement feature tasks yourself. Do not create a CLAUDE.md. Do not commit secrets.
If something in AGENTS.md section 2 would have to be broken, stop and record the question.
```

## Prompt for later sessions

```
You are the orchestrator for the OpenCharter build. Read AGENTS.md, then docs/tasks/STATUS.md and
the unfinished task files, then the latest file in docs/reviews/. Continue from where STATUS.md says
the build is, following docs/agents/ORCHESTRATION.md.
```
