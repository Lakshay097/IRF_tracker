---
name: vibecraft-compatible
description: >-
  Builds and audits apps for the Vibecraft ECS deploy platform
  (penpencil-services/vibecraft/*). Enforces nixpacks.toml for any
  supported language, .env.example SSM handoff, persistence tiers
  (none / cache / MongoDB / Postgres+Valkey), repo-root deploy config,
  and /health when needed. Use when creating, migrating, auditing, handing off,
  or viewing logs for a vibecraft app on vibe.penpencil.guru.
---

# Vibecraft Compatible Apps

**Source of truth:** [`docs/vibecoder-guide.md`](../../docs/vibecoder-guide.md) in this repo. This skill lives at `.agents/skills/vibecraft-compatible/SKILL.md`.

Apps deploy to `https://travel-desk-tracker.vibe.penpencil.guru` via the standard `.gitlab-ci.yml` trigger. Push to `main` triggers deploy. Do not customize `.gitlab-ci.yml`.

**Stack:** Any language [nixpacks](https://nixpacks.com) supports (Node, Python, Go, Ruby, Rust, Java, …). Configure runtime in `nixpacks.toml`.

### Slug and URLs

Derive from the GitLab project path (not display name):

- **Slug** = path lowercased, `_` → `-`
- Example: `penpencil-services/vibecraft/vibecrafter-himanshu` → `vibecrafter-himanshu`
- **Live URL:** `https://travel-desk-tracker.vibe.penpencil.guru`
- **SSM prefix:** `/vibecraft/travel-desk-tracker/`

Use `travel-desk-tracker` in `.env.example`, `HANDOFF.md`, and OAuth callback URLs.

---

## Pick a workflow

| Situation | Section |
|-----------|---------|
| Empty repo / template only | §1 Scaffold |
| Existing app not yet on Vibecraft (Vercel, Docker, split frontend/backend) | §4 Migrate |
| App already has `nixpacks.toml` — review before deploy | §2 Audit |
| Ready for DevOps / first production deploy | §3 Handoff |
| App deployed — view or debug production logs | § View logs |

---

## When invoked

### 1. New app — scaffold at repo root

If the repo has **no application source yet** (language-agnostic template: only skill + deploy files), **ask which language/framework** the user wants before generating code. Do not default to Python, Node, or any other stack.

Create or verify at **repository root**:

- `nixpacks.toml` — always (language-specific install/build/start)
- `.env.example` — always, every env var the app reads (see §5 persistence tier)
- `.gitlab-ci.yml` — standard deploy trigger from template (do not customize)
- `.deploy.yml` — only when settings differ from defaults
- Dependency manifest — `package.json`, `requirements.txt`, `go.mod`, etc.
- `.gitignore` including `.env`

Use templates below for the **chosen** stack. Replace `travel-desk-tracker` with sanitized GitLab project path.

### 2. Existing app — audit

Walk the pre-deploy checklist (§8). Flag violations with file/line and fixes.

**Repo layout rule:** deploy config must live at repo root and nixpacks must build/start without `cd` into a sub-app. Source may still live in `frontend/` or `backend/` temporarily if root `server.js` (or equivalent) unifies production — see §4.

Distinguish **deploy nesting** (blocker) from **framework dirs** (OK at root: `app/`, `src/`, `public/`, `pages/`).

Run §9 verification when the app has enough code to build.

### 3. Handoff — verify for DevOps

Confirm `.env.example` lists every key for SSM `/vibecraft/travel-desk-tracker/` for the app's **persistence tier** (§5).

Always include:

- Build-time vars your framework inlines (e.g. `NEXT_PUBLIC_*`, `VITE_*`)
- All other env vars the app reads at runtime

**Postgres + Valkey (platform default)** — list in `.env.example` with placeholders; Jenkins **auto-provisions** on every deploy (`Ensure datastores` stage):

- `DATABASE_URL`, `DATABASE_NAME`, `VALKEY_URL`, `VALKEY_KEY_PREFIX`

No manual `CREATE DATABASE` or SSM writes for these four keys. Every app receives them at build and runtime (Mongo/legacy apps may ignore them).

**MongoDB tier (legacy)** — DevOps still sets:

- `MONGODB_URI` (SecureString)
- `MONGODB_DB_NAME` (String — `vibecraft_travel-desk-tracker`)

**Cache-only tier** — use Postgres+Valkey vars; apps use Valkey only and skip `DATABASE_URL` in code.

Ship or update `docs/HANDOFF.md` with slug, live URL, SSM table, OAuth callbacks, and post-deploy `curl` checks.

### 4. Report to the user

After scaffold or handoff, **tell the user** (in plain language):

- **Live app URL:** `https://travel-desk-tracker.vibe.penpencil.guru` (clickable once deployed)
- **Production logs:** [Grafana Vibecraft Logs](https://platform-grafana.penpencil.co/dashboards/f/vibecraft/vibecraft) (VPN required) — select their app in the **app** dropdown, or use LogQL `{source="vibecraft", app="travel-desk-tracker"}`

Whenever the user asks about logs, errors, crashes, or "is it working" after deploy, point them to **Grafana only**. Do not mention CloudWatch to vibecoders — that path is DevOps-only (see § View logs).

### 5. Migrate existing app

Use when the repo has working code but targets another platform (Vercel, Firebase, Docker Compose) or uses split `frontend/` + `backend/` + `api/` layout.

**Detect legacy deploy artifacts:** `vercel.json`, `firebase.json`, `apphosting.yaml`, `docker-compose.yml`, serverless `api/index.js`, split `.env.example` files, root `package.json` with only orchestration scripts.

**Minimum viable migration** (keep source dirs; unify deploy at root):

1. **Root `server.js`** — single process: mount API + serve static build (see §3 full-stack template).
2. **Root `package.json`** — `build` (produce static assets if any) and `start` (`node server.js`); hoist or install sub-package deps.
3. **Root `nixpacks.toml`** — install/build/start from repo root.
4. **Root `.env.example`** — one complete SSM handoff file; not an index pointing at `backend/.env.example`.
5. **`.deploy.yml`** — when port ≠ 3000 or health path ≠ `/`.
6. **`docs/HANDOFF.md`** — Vibecraft/SSM target; mark legacy deploy files as unused (do not delete until cutover is confirmed).

**Pass criterion:** `npm run build && npm run start` (or stack equivalent) works from repo root; `curl /health` returns 200.

**Do not** require flattening `frontend/` and `backend/` into root in the first migration PR unless the user asks — unify deploy first, refactor layout later.

---

## Required files (repo root)

| File | Required? | Rule |
|------|-----------|------|
| `nixpacks.toml` | **Always** | Explicit phases + `[start]`; production server on `$PORT` |
| `.env.example` | **Always** | Every env var; placeholders only; one file at root |
| `.deploy.yml` | When non-default | Port, health, CPU, memory; `node_version` **Node.js only** |
| Dependency manifest | **Always** | Per stack (`package.json`, `requirements.txt`, …) |
| Source on `main` | **Always** | Only `main` deploys |

### Defaults (omit `.deploy.yml` when all match)

| Setting | Default |
|---------|---------|
| `port` | `3000` |
| `health_path` | `/` |
| `cpu` | `256` |
| `memory` | `512` |
| `node_version` | *(unset — Node.js only, optional; when set, use `22` and match `nixPkgs`)* |

---

## Universal `nixpacks.toml` rules

- App listens on **`$PORT`** bound to **`0.0.0.0`**
- **`[start]`** runs production server — no dev commands (`next dev`, `nodemon`, `uvicorn --reload`)
- **Language/version** in `nixpacks.toml` (`nixPkgs`, phases) — not assumed by platform
- **Node.js only:** default `nixPkgs = ["nodejs_22"]` with `nixpkgsArchive = "23f9169c4ccce521379e602cc82ed873a1f1b52b"` — the platform nixpacks default archive (`5148520…`, Sep 2023) only defines `nodejs_14`–`nodejs_20` (20.6.1). `nodejs_22` without a newer archive fails with `undefined variable 'nodejs_22'`. Optional `.deploy.yml` `node_version` → Jenkins `NIXPACKS_NODE_VERSION`; must match `nixPkgs` (e.g. `nodejs_22` + `node_version: 22`)
- **Node.js engines alignment:** before deploy, check `package.json` `engines` and framework minimums (e.g. Next.js 16 requires `>=20.9.0`). `nodejs_20` in the default archive resolves to 20.6.1 — below that floor. Use `nodejs_22` + the archive above, or a pin that satisfies the framework minimum
- **Multi-package Node repos:** list `npm ci` for each package dir in `[phases.install]`

### Node.js (Next.js SSR)

```toml
[phases.setup]
nixpkgsArchive = "23f9169c4ccce521379e602cc82ed873a1f1b52b"
nixPkgs = ["nodejs_22"]

[phases.install]
cmds = ["npm ci"]

[phases.build]
cmds = ["npm run build"]

[start]
cmd = "npm run start"
```

`package.json` start: `"next start -p ${PORT:-3000} -H 0.0.0.0"`

### Node.js (Express)

```toml
[phases.setup]
nixpkgsArchive = "23f9169c4ccce521379e602cc82ed873a1f1b52b"
nixPkgs = ["nodejs_22"]

[phases.install]
cmds = ["npm ci"]

[start]
cmd = "npm run start"
```

### Node.js (Next static export + Express API)

Monolith: static SPA in `public/` + API on same origin. Common for dashboards.

**`nixpacks.toml`:**

```toml
[phases.setup]
nixpkgsArchive = "23f9169c4ccce521379e602cc82ed873a1f1b52b"
nixPkgs = ["nodejs_22"]

[phases.install]
cmds = [
  "npm ci",
  "cd frontend && npm ci",
  "cd backend && npm ci"
]

[phases.build]
cmds = ["npm run build"]

[start]
cmd = "npm run start"
```

**Root `package.json` scripts:**

```json
{
  "scripts": {
    "build": "cd frontend && npm run build && cd .. && rm -rf public && cp -r frontend/out public",
    "start": "node server.js"
  }
}
```

**Root `server.js`:**

```javascript
require("dotenv").config();
const path = require("path");
const express = require("express");
const app = require("./backend/src/index"); // exports Express app, does not listen

const publicDir = path.join(__dirname, "public");
app.use(express.static(publicDir));
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api") || req.path === "/health") return next();
  res.sendFile(path.join(publicDir, "index.html"), (err) => err && next(err));
});

const port = parseInt(process.env.PORT || "3000", 10);
app.listen(port, "0.0.0.0", () => console.log(`Listening on 0.0.0.0:${port}`));
```

**Backend module:** export the app; only listen when run directly:

```javascript
if (require.main === module) {
  app.listen(PORT, "0.0.0.0", () => { /* standalone dev */ });
}
module.exports = app;
```

Same-origin production: omit `NEXT_PUBLIC_API_URL` or leave empty in `.env.example`.

### Python (FastAPI)

```toml
[phases.setup]
nixPkgs = ["python311"]

[phases.install]
cmds = [
  "python -m venv /opt/venv",
  "/opt/venv/bin/pip install -r requirements.txt"
]

[start]
cmd = "uvicorn main:app --host 0.0.0.0 --port ${PORT:-3000}"
```

### Python (Gunicorn / Flask)

```toml
[phases.setup]
nixPkgs = ["python311"]

[phases.install]
cmds = [
  "python -m venv /opt/venv",
  "/opt/venv/bin/pip install -r requirements.txt"
]

[start]
cmd = "gunicorn --bind 0.0.0.0:${PORT:-3000} app:app"
```

### Go

```toml
[phases.setup]
nixPkgs = ["go"]

[phases.build]
cmds = ["go build -o server ."]

[start]
cmd = "./server"
```

More patterns: `examples/README.md`.

---

## Persistence tiers (`.env.example`)

**Platform default:** every deploy auto-injects `DATABASE_URL`, `DATABASE_NAME`, `VALKEY_URL`, and `VALKEY_KEY_PREFIX` via Jenkins (`Ensure datastores`). List them in `.env.example` with placeholders even for stateless apps (unused vars are harmless).

Pick **one data tier** for application code. Comment out unused tiers in `.env.example`.

| Tier | When | SSM keys |
|------|------|----------|
| **Postgres + Valkey** | **Default** — relational data and/or cache | `DATABASE_*` + `VALKEY_*` (auto-provisioned) |
| **MongoDB** | Legacy document store | `MONGODB_URI` (DevOps), `MONGODB_DB_NAME` |
| **Stateless** | External APIs only | Auto datastore vars present but unused; app secrets only in code |

**Valkey naming:** use `VALKEY_URL` in `.env.example` for production. Code may accept `REDIS_URL` as a local-dev alias; document both if needed.

**Discover env vars** the app reads:

```bash
rg 'process\.env\.|os\.environ|os\.getenv' --type-add 'app:*.{js,ts,jsx,tsx,py,go}' -t app
```

### `.env.example` rules

1. **One file at repo root** — not an index pointing at `backend/.env.example`.
2. List **every** env var (runtime and build-time).
3. Placeholders only — never production secrets.
4. Include `PORT=3000` and `NODE_ENV=production` when applicable.
5. Include framework build-time vars (`NEXT_PUBLIC_*`, `VITE_*`) when applicable; note when same-origin apps can omit them.
6. Local overrides in `.env` (gitignored).

### Example — cache-only + app secrets

```dotenv
# Production — DevOps loads into SSM /vibecraft/travel-desk-tracker/
VALKEY_URL=redis://<provisioned-by-devops>
VALKEY_KEY_PREFIX=vibecraft_travel-desk-tracker:

SESSION_SECRET=<random-32-plus-chars>
NODE_ENV=production
PORT=3000
```

### Example — MongoDB

```dotenv
# Production — DevOps loads into SSM /vibecraft/travel-desk-tracker/
MONGODB_URI=mongodb+srv://<provisioned-by-devops>
MONGODB_DB_NAME=vibecraft_travel-desk-tracker

PORT=3000
NODE_ENV=production
```

Full MongoDB / Postgres runbooks: `docs/vibecoder-guide.md`.

---

## Health checks

Health endpoint must return **200 without auth** and **without DB or external API calls**.

| App shape | Recommended `health_path` | Notes |
|-----------|---------------------------|-------|
| API-only or SPA + API | `/health` | Add route even if `/api/health` exists; alias both if needed |
| Health only under `/api/*` | `/api/health` | Set `health_path` in `.deploy.yml` |
| Next.js SSR | `/health` route | `app/health/route.ts` or `pages/health.ts` |
| Static `/` returns 200 HTML | `/health` | Prefer dedicated path; global middleware may still affect `/` |

If `health_path` ≠ `/` or port ≠ `3000`, commit `.deploy.yml`.

Examples: Express `app.get('/health', ...)`, FastAPI `@app.get("/health")`.

---

## PORT binding and ECS runtime (Node)

| Concern | Pattern |
|---------|---------|
| Port | `process.env.PORT \|\| 3000` — align `.deploy.yml` if app defaults elsewhere (e.g. 4000) |
| Bind | `app.listen(port, '0.0.0.0')` — never implicit localhost-only |
| ALB / HTTPS | `app.set('trust proxy', 1)` in production |
| Multi-instance sessions | Prefer `cookie-session` in production over in-memory `express-session` |
| Dual entry | Backend exports app; root `server.js` listens; `require.main === module` for standalone dev |
| Platform gates | Do not rely on `VERCEL=1` for production behavior — use `NODE_ENV=production` |

| Stack | Pattern |
|-------|---------|
| Python | `os.environ["PORT"]`, uvicorn/gunicorn `--host 0.0.0.0` |
| Go | `os.Getenv("PORT")`, listen on all interfaces |

---

## Pre-deploy checklist

### Repo structure

- [ ] `nixpacks.toml`, `.env.example`, manifest at repo root
- [ ] Nixpacks builds/starts from root (no `cd backend && npm run dev` in `[start]`)
- [ ] `main` has deployable code
- [ ] `.env.example` is complete at root (not a pointer file)

### Required files

- [ ] `nixpacks.toml` with language-appropriate phases
- [ ] `.env.example` matches persistence tier
- [ ] `.deploy.yml` when port or health path differ from defaults
- [ ] `.env` gitignored

### Runtime

- [ ] Binds `$PORT` on `0.0.0.0`
- [ ] `/health` (or documented path) returns static 200
- [ ] `health_path` in `.deploy.yml` matches actual route

### Persistence (per tier)

- [ ] Correct keys in `.env.example` for chosen tier
- [ ] `MONGODB_DB_NAME` / `DATABASE_NAME` / `VALKEY_KEY_PREFIX` use `vibecraft_travel-desk-tracker` pattern
- [ ] Local dev tested

### Build-time

- [ ] All framework build-time vars in `.env.example` (or documented as intentionally omitted for same-origin)
- [ ] `nixpacks.toml` Node pin satisfies framework `engines` / minimum (`nodejs_22` + `nixpkgsArchive` for Next.js 16+)

---

## Verify locally

Run these **before pushing to `main`** — push triggers a real deploy, so catch build failures here. A bare `npm run build` on your machine runs on whatever Node you have installed and can pass while the pinned-Node CI build fails. Reproduce the deploy environment.

### Tier 1 — static Node-pin check (fast, no Docker)

Catches the most common deploy break: a `nixpacks.toml` Node pin below the framework / `engines` minimum. `nodejs_20` resolves to **20.6.x**, which is below Next.js 16's `>=20.9.0` floor.

```bash
# Run from repo root. APP_DIR = dir nixpacks builds (where package.json lives);
# often "." but "apps/web", "frontend", etc. for nested source.
APP_DIR="."
PIN=$(grep -oE 'nodejs_[0-9]+' nixpacks.toml | head -1 | grep -oE '[0-9]+')
ENGINE=$(node -p "try{require('./${APP_DIR}/package.json').engines?.node||'none'}catch(e){'none'}")
NEXT=$(node -p "try{(require('./${APP_DIR}/package.json').dependencies?.next||'').replace(/[^0-9].*/,'')||'n/a'}catch(e){'n/a'}")
echo "nixpacks pin: nodejs_${PIN:-?}  |  engines.node: ${ENGINE}  |  next major: ${NEXT}"
# Next.js 16+ needs Node >=20.9; nodejs_20 in default archive resolves below that.
if [ "${NEXT}" != "n/a" ] && [ "${NEXT:-0}" -ge 16 ] 2>/dev/null && [ "${PIN:-0}" -le 20 ] 2>/dev/null; then
  echo "FAIL: next@${NEXT} needs Node >=20.9.0 — use nodejs_22 + nixpkgsArchive (see skill)"
fi
if [ "${PIN:-0}" -ge 22 ] 2>/dev/null && ! grep -q nixpkgsArchive nixpacks.toml; then
  echo "FAIL: nodejs_${PIN} requires nixpkgsArchive — default nixpacks archive has no nodejs_22"
fi
```

Also eyeball `engines.node`: the `nixpacks_<N>` major must satisfy it. `nodejs_22` always needs `nixpkgsArchive = "23f9169c4ccce521379e602cc82ed873a1f1b52b"` (or a newer archive that defines the pin).

### Tier 2 — nixpacks build reproduction (authoritative, needs Docker)

Reproduces the CI `Build (nixpacks)` stage exactly, including the pinned Node — the only check that catches every build-environment issue.

```bash
SLUG=travel-desk-tracker
nixpacks build . --name "${SLUG}-verify"          # add --env NIXPACKS_NODE_VERSION=<v> if .deploy.yml sets node_version
docker run --rm -d -e PORT=3000 -p 3000:3000 --name "${SLUG}-verify" "${SLUG}-verify"
sleep 5
curl -sf localhost:3000/health || curl -sf -o /dev/null -w '%{http_code}\n' localhost:3000/
docker rm -f "${SLUG}-verify"
```

### Quick app-logic smoke (optional)

```bash
npm ci && cd frontend && npm ci && cd ../backend && npm ci   # adjust for stack
npm run build
PORT=3000 NODE_ENV=production npm run start &
sleep 2
curl -sf localhost:3000/health
curl -sf -o /dev/null -w '%{http_code}\n' localhost:3000/
```

Fix missing modules, broken imports, wrong health paths, and Node-pin mismatches before opening a DevOps ticket.

---

## View logs

After deploy, container stdout/stderr is collected in CloudWatch and shipped to Grafana Loki every ~2 minutes. New apps appear automatically — no shipper or dashboard config per app.

| Resource | Location |
|----------|----------|
| Grafana dashboard | [Vibecraft Logs](https://platform-grafana.penpencil.co/dashboards/f/vibecraft/vibecraft) (VPN required) |
| LogQL (Explore) | `{source="vibecraft", app="travel-desk-tracker"}` |
| CloudWatch (DevOps backup only — do not tell vibecoders) | `/ecs/vibecraft/travel-desk-tracker` in account `539436019547` (5-day retention) |

**Tail logs:**

1. Open the [Vibecraft Logs](https://platform-grafana.penpencil.co/dashboards/f/vibecraft/vibecraft) dashboard.
2. Select your app from the **app** dropdown (`travel-desk-tracker` = GitLab project path lowercased, `_` → `-`).
3. Optionally filter with the **Search** box (substring match).

**LogQL examples** (Grafana Explore):

```logql
{source="vibecraft", app="travel-desk-tracker"}
{source="vibecraft", app="travel-desk-tracker"} |= "error"
{source="vibecraft", app="travel-desk-tracker"} | json | level="error"
```

Replace `travel-desk-tracker` with your app slug. Logs typically appear within ~2–4 minutes of the app emitting them.

When helping users debug deploy issues, suggest checking logs here before opening a DevOps ticket.

---

## Anti-patterns

| Anti-pattern | Fix |
|--------------|-----|
| Deploy config only in `backend/` or `frontend/` | `nixpacks.toml`, `.env.example`, start entry at repo root |
| Root `.env.example` is an index only | Single complete file at root |
| `vercel.json` / Docker Compose drives production | Root `nixpacks.toml` + unified `server.js` |
| `VERCEL=1` gates production behavior | `NODE_ENV=production` or explicit deploy target |
| Monorepo `[start]` runs dev server | Production start only |
| Health only at `/api/health` without `.deploy.yml` | Add `health_path` or alias `/health` |
| Committed secrets | `.env.example` + SSM |
| Custom `.gitlab-ci.yml` | Keep template file; DevOps syncs from platform |
| External `ci_config_path` | Use per-repo `.gitlab-ci.yml` from template |
| Embedded DB in image | Shared datastore via SSM |
| `localhost` bind only | Bind `0.0.0.0` |
| DB ping on `/health` | Static 200 |
| `REDIS_URL` in prod `.env.example` | Standardize on `VALKEY_URL` (+ prefix) |
| Missing build-time vars in `.env.example` | List all inlined vars or document omission |
| Assuming platform is Node-only | Define stack in `nixpacks.toml` |
| Audit without `npm run build` | Run §9 verification |
| `nodejs_20` with Next.js 16+ or strict `engines` | Use `nodejs_22` + `nixpkgsArchive` (default archive caps at nodejs_20 / 20.6.1) |
| `nodejs_22` without `nixpkgsArchive` | Add `nixpkgsArchive = "23f9169c4ccce521379e602cc82ed873a1f1b52b"` or build fails with `undefined variable 'nodejs_22'` |
| Top-level `new OpenAI({ apiKey: process.env.KEY })` in route modules | Lazy-init inside handlers — SDK throws at import when key missing during `next build` |

---

## IDE notes

- **Cursor:** Auto-discovered from `.agents/skills/`; or attach `@vibecraft-compatible`
- **Claude Code:** `CLAUDE.md` loads at session start; ask agent to follow `.agents/skills/vibecraft-compatible/SKILL.md`
- **GitHub Copilot:** `AGENTS.md` provides always-on context; ask agent to read the skill file for scaffold/audit/handoff

---

## Quick reference

| Resource | Location |
|----------|----------|
| Full guide | `docs/vibecoder-guide.md` |
| App logs (Grafana) | [Vibecraft Logs](https://platform-grafana.penpencil.co/dashboards/f/vibecraft/vibecraft) — `{source="vibecraft", app="travel-desk-tracker"}` |
| Stack examples | `examples/README.md` |
| Create app (DevOps) | `scripts/create-vibecraft-app.sh` |
| SSM path | `/vibecraft/travel-desk-tracker/<KEY>` |
