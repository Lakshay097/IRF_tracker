# Travel Desk Tracker

Vibecraft app — deploys to `https://travel-desk-tracker.vibe.penpencil.guru` on push to `main`.

**Agents:** After scaffold or handoff, tell the user their live URL and that production logs are in [Grafana Vibecraft Logs](https://platform-grafana.penpencil.co/dashboards/f/vibecraft/vibecraft) (VPN required; filter app `travel-desk-tracker`). On logs/errors/debug questions, point to Grafana only — not CloudWatch.

## What this is

- Slug = GitLab project path lowercased, `_` → `-`
- Standard `.gitlab-ci.yml` deploy trigger (from template — do not customize)

## Non-negotiables

- Application and deploy config at **repository root** (no `web/`, `backend/` monorepo nesting)
- Never commit `.env` or production secrets — use `.env.example` only
- Only `main` branch deploys

## Required files

- `.gitlab-ci.yml` — standard Jenkins deploy trigger (from template)
- `nixpacks.toml` — always
- `.env.example` — every env var the app reads
- `.deploy.yml` — only when port, health path, CPU, or memory differ from defaults

## Agent workflow

For scaffold, audit, or DevOps handoff, follow `.agents/skills/vibecraft-compatible/SKILL.md`.

## Full reference

[Vibecoder guide](docs/vibecoder-guide.md)
