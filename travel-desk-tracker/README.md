# Travel Desk Tracker

Vibecraft app — deploys to `https://travel-desk-tracker.vibe.penpencil.guru` on push to `main`.

This template is **stack-agnostic**: deploy contract files only, no application code. Pick your language when you scaffold (Node, Python, Go, etc.).

## Get started

1. App name and slug are already set in this README, `AGENTS.md`, `CLAUDE.md`, and `.env.example` when the repo was created
2. Open the repo in your IDE — `AGENTS.md` and `CLAUDE.md` provide always-on context for AI assistants
3. Invoke the agent skill at `.agents/skills/vibecraft-compatible/SKILL.md` to scaffold source, `nixpacks.toml`, and any extra env vars (see [AI agent setup](docs/vibecoder-guide.md#ai-agent-setup) in the vibecoder guide for Cursor, Claude Code, and Copilot)
4. `cp .env.example .env` for local dev once your stack is chosen
5. Hand off to DevOps before first deploy (see skill handoff checklist)

## What's in this template

| File | Purpose |
|------|---------|
| `AGENTS.md` | Always-on bootstrap for GitHub Copilot and other tools that read `AGENTS.md` |
| `CLAUDE.md` | Always-on bootstrap for Claude Code (identical content to `AGENTS.md`) |
| `.agents/skills/vibecraft-compatible/SKILL.md` | Agent skill — deploy contract, logs in Grafana, scaffold/audit/handoff |
| `.gitlab-ci.yml` | Standard Jenkins deploy trigger (do not customize) |
| `nixpacks.toml` | Build/start config (stub until you scaffold) |
| `.env.example` | Env var handoff for DevOps → SSM |
| `.deploy.yml.example` | Optional overrides (port, health path, CPU) — copy to `.deploy.yml` if needed |
| `examples/README.md` | Copy-paste `nixpacks.toml` patterns by language |
| `docs/vibecoder-guide.md` | Full deploy contract, datastore runbooks, DevOps handoff |

## Platform docs

- [Vibecoder guide](docs/vibecoder-guide.md) — deploy contract, MongoDB, env/SSM handoff
- [AI agent setup](docs/vibecoder-guide.md#ai-agent-setup) — cross-IDE skill and bootstrap files
- Agent skill: `.agents/skills/vibecraft-compatible/SKILL.md`

## Handoff to DevOps

Commit `.env.example` with every env var your app reads. DevOps creates SSM params under `/vibecraft/travel-desk-tracker/`.
