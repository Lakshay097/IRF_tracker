# <App Name>

Vibecraft app — deploys to `https://<slug>.vibe.penpencil.guru` on push to `main`.

## Setup

1. Replace `<app-slug>` in `.env.example` with your GitLab project path (lowercase, `_` → `-`)
2. `cp .env.example .env` and point `MONGODB_URI` at local Docker Mongo or personal Atlas
3. `npm ci && npm run dev`

## Platform contract

- [Vibecoder guide](https://gitlab.com/penpencil-services/vibecraft/platform/-/blob/main/docs/vibecoder-guide.md)
- Cursor skill: `.cursor/skills/vibecraft-compatible/SKILL.md`

## Handoff to DevOps

Commit `.env.example` with all keys. DevOps creates SSM params under `/vibecraft/<slug>/`.

If `/` requires auth, add `.deploy.yml` with `health_path: /health` (this template ships `/health`).

## Local MongoDB (Docker)

```bash
docker run -d --name vibecraft-mongo -p 27017:27017 mongo:7
```
