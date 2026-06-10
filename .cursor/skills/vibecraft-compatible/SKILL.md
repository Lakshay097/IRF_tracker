---
name: vibecraft-compatible
description: >-
  Builds and audits apps for the Vibecraft ECS deploy platform
  (penpencil-services/vibecraft/*). Enforces nixpacks.toml,
  .env.example SSM handoff, MongoDB env contract, repo-root layout,
  and /health when needed. Use when creating or preparing a vibecraft
  app, onboarding to vibe.penpencil.guru, or handing off to DevOps.
---

# Vibecraft Compatible Apps

**Source of truth:** [`docs/vibecoder-guide.md`](../../docs/vibecoder-guide.md) in the platform repo. Copy this skill to `.cursor/skills/vibecraft-compatible/SKILL.md` in your app repo.

Apps deploy to `https://<slug>.vibe.penpencil.guru` via centralized CI (`ci/trigger-jenkins.yml@penpencil-services/vibecraft/platform`). Push to `main` triggers deploy. No per-repo `.gitlab-ci.yml`.

**Slug** = GitLab project path lowercased, `_` → `-` (e.g. `content_faculty_app` → `content-faculty-app`).

---

## When invoked

### 1. New app — scaffold at repo root

Create or verify these files at the **repository root** (same directory as `package.json`):

- `nixpacks.toml` — always
- `.env.example` — always, every env var the app reads
- `.deploy.yml` — only when settings differ from defaults
- `package.json` with production `start` script
- `.gitignore` including `.env`

Use the templates below. Replace `<slug>` with the GitLab project path (sanitized).

### 2. Existing app — audit

Walk the pre-deploy checklist. For each failure, cite the file/line and give a concrete fix. Flag every anti-pattern. Distinguish **monorepo nesting** (`web/`, `backend/`) from **framework dirs** (`app/`, `public/`, `src/`) at repo root — only the former is wrong.

### 3. Handoff — verify for DevOps

Confirm `.env.example` lists every key DevOps must create in SSM under `/vibecraft/<slug>/`:

- `MONGODB_URI` (SecureString — DevOps sets real value)
- `MONGODB_DB_NAME` (String — vibecoder sets `vibecraft_<slug>`)
- All `NEXT_PUBLIC_*` and `VITE_*` keys needed at build time
- Any other `process.env` keys the app reads

Remind the user to open a handoff ticket with repo URL, slug, and notes on health path or non-default deploy settings.

---

## Required files (repo root)

Deploy config and application code live at the **repository root**. Do **not** nest the whole project under `web/`, `backend/`, or similar monorepo subdirs. Framework directories (`app/` for Next.js routes, `public/`, `src/`) at root are expected and correct.

| File | Required? | Rule |
|------|-----------|------|
| `nixpacks.toml` | **Always** | Explicit build/start; production server on `$PORT` |
| `.env.example` | **Always** | Every env var; placeholders only; SSM handoff |
| `.deploy.yml` | When non-default | Override port, health, CPU, memory, or Node version |
| `package.json` | **Always** (Node.js) | Production `start` script |
| Source on `main` | **Always** | Only `main` triggers deploy |

### Defaults (omit `.deploy.yml` when all match)

| Setting | Default |
|---------|---------|
| `port` | `3000` |
| `health_path` | `/` |
| `cpu` | `256` |
| `memory` | `512` |
| `node_version` | `20` |

---

## Scaffold: `nixpacks.toml`

Always at repo root. App must listen on `process.env.PORT` bound to `0.0.0.0`. Use production start — never `next dev`, `nodemon`, or other dev servers. Align `nixPkgs` with `.deploy.yml` `node_version` (e.g. `nodejs_22` for `node_version: 22`).

### Next.js

```toml
[phases.setup]
nixPkgs = ["nodejs_20"]

[phases.install]
cmds = ["npm ci"]

[phases.build]
cmds = ["npm run build"]

[start]
cmd = "npm run start"
```

`package.json` scripts:

```json
{
  "scripts": {
    "build": "next build",
    "start": "next start -p ${PORT:-3000} -H 0.0.0.0"
  }
}
```

### Express

```toml
[phases.setup]
nixPkgs = ["nodejs_20"]

[phases.install]
cmds = ["npm ci"]

[start]
cmd = "npm run start"
```

`package.json` scripts:

```json
{
  "scripts": {
    "start": "node server.js"
  }
}
```

Server binding:

```javascript
const port = process.env.PORT || 3000;
app.listen(port, '0.0.0.0', () => {
  console.log(`Listening on 0.0.0.0:${port}`);
});
```

---

## Scaffold: `.env.example`

Minimum for MongoDB apps:

```dotenv
# Production — DevOps loads into SSM /vibecraft/<slug>/
MONGODB_URI=mongodb+srv://<provisioned-by-devops>
MONGODB_DB_NAME=vibecraft_<slug>

# Runtime
PORT=3000
NODE_ENV=production
```

Rules:

1. List **every** key the app reads from `process.env`.
2. Placeholder values only — never real production secrets.
3. Include all `NEXT_PUBLIC_*` (Next.js) and `VITE_*` (Vite) keys needed at build time.
4. Copy to `.env` locally for development (`.env` must be gitignored).

SSM mapping: `/vibecraft/<slug>/<KEY>` → container env `KEY` at build **and** runtime.

---

## Scaffold: `.deploy.yml`

Only when non-default. Example:

```yaml
port: 3000
health_path: /health
cpu: 256
memory: 512
node_version: 20
```

| Field | Override when |
|-------|---------------|
| `port` | App listens on a different port |
| `health_path` | `/` redirects (3xx) or requires authentication |
| `cpu` / `memory` | Heavier workload (requires DevOps review) |
| `node_version` | Framework requires a specific Node version |

---

## MongoDB

| Environment | Source | Who provisions |
|-------------|--------|----------------|
| Local dev | Docker MongoDB or personal Atlas | Vibecoder |
| Production | Shared Atlas, per-app database | DevOps via SSM |

### Production variables

| Variable | SSM type | Who sets |
|----------|----------|----------|
| `MONGODB_URI` | SecureString | DevOps |
| `MONGODB_DB_NAME` | String | Vibecoder (in `.env.example`) |

Database name pattern: `vibecraft_<slug>` (slug = GitLab path lowercased, `_` → `-`).

### Local development

**Docker:**

```bash
docker run -d -p 27017:27017 --name vibecraft-mongo mongo:7
```

```dotenv
MONGODB_URI=mongodb://localhost:27017
MONGODB_DB_NAME=vibecraft_<slug>
```

**Personal Atlas:** free-tier cluster, IP allowlist, connection string in `.env` (gitignored).

### Application code

Read from environment only. Same code path for local and production.

**Mongoose:**

```javascript
import mongoose from 'mongoose';

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB_NAME;

if (!uri || !dbName) {
  throw new Error('MONGODB_URI and MONGODB_DB_NAME are required');
}

await mongoose.connect(uri, { dbName });
```

**Native driver:**

```javascript
import { MongoClient } from 'mongodb';

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB_NAME;

if (!uri || !dbName) {
  throw new Error('MONGODB_URI and MONGODB_DB_NAME are required');
}

const client = new MongoClient(uri);
await client.connect();
const db = client.db(dbName);
```

### Must not

- Commit real production URIs or `.env` with secrets
- Run MongoDB inside the production container image
- Point production at a personal Atlas cluster

---

## Health check decision tree

ALB probes `health_path` from `.deploy.yml` (default `/`). HTTPS terminates at the ALB.

```
Does GET / return HTTP 200 without authentication?
├── YES → Do not add .deploy.yml for health (default health_path: /)
└── NO  → Does / redirect (3xx) or require auth?
          ├── YES → Add GET /health that returns 200 (no auth, no DB ping)
          │         Add .deploy.yml with health_path: /health
          └── UNSURE → Test locally: curl -sI http://localhost:3000/
                       If not 200, ship /health
```

### `/health` requirements

- Return `200 OK` (JSON or plain text)
- No authentication
- **No database ping** — must not depend on MongoDB or external services
- Fast response

**Express:**

```javascript
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});
```

**Next.js App Router** (`app/health/route.ts`):

```typescript
export async function GET() {
  return Response.json({ status: 'ok' });
}
```

---

## PORT binding rules

- Read `process.env.PORT` (ECS assigns at runtime; default `3000` locally)
- Bind to `0.0.0.0` — not `localhost` (ALB cannot reach `127.0.0.1`)
- Next.js: `"start": "next start -p ${PORT:-3000} -H 0.0.0.0"`
- Express: `app.listen(process.env.PORT || 3000, '0.0.0.0', ...)`
- Never hardcode `PORT=3000` as the only binding mechanism

---

## Pre-deploy checklist

Complete before opening a handoff ticket or first push to `main`.

### Repo structure

- [ ] Deploy config at repo root (`package.json`, `nixpacks.toml`, `.env.example` alongside source)
- [ ] No monorepo nesting (`web/`, `backend/`, etc.); framework dirs at root (`app/`, `public/`) are OK
- [ ] `main` branch has buildable, deployable code
- [ ] `package.json` includes a production `start` script

### Required files

- [ ] `nixpacks.toml` at repo root with explicit `[start]` command
- [ ] `.env.example` complete with all env keys the app reads
- [ ] `.deploy.yml` present only if port, health, CPU, memory, or Node version differ from defaults
- [ ] `.env` is gitignored; no secrets committed to the repository

### Runtime

- [ ] App binds to `process.env.PORT` on `0.0.0.0`
- [ ] `npm run start` runs the production server (not `dev`)
- [ ] `GET /health` implemented and `.deploy.yml` set if `/` is not a plain 200

### MongoDB

- [ ] App reads `MONGODB_URI` and `MONGODB_DB_NAME` from environment
- [ ] `.env.example` has `MONGODB_DB_NAME=vibecraft_<slug>` with the correct slug
- [ ] Local development tested against Docker MongoDB or personal Atlas

### Build-time variables

- [ ] All `NEXT_PUBLIC_*` keys listed in `.env.example`
- [ ] All `VITE_*` keys listed in `.env.example` (if using Vite)

---

## Anti-patterns (flag these)

| Anti-pattern | Why it fails | Fix |
|--------------|--------------|-----|
| **Monorepo nesting** (`web/`, `backend/`) | nixpacks builds from repo root; config not found | Put `package.json`, `nixpacks.toml`, `.env.example`, source at repo root |
| **Confusing `app/` with monorepo nesting** | Next.js App Router `app/` at root is **correct** | Only flag `web/`, `backend/`, etc. — not framework route dirs |
| **`next dev` or `nodemon` in `start`** | Dev servers not production-ready | Use `next start`, `node server.js`, or equivalent |
| **Committed secrets** (`.env`, real URIs) | Security risk | Use `.env.example` + SSM; gitignore `.env` |
| **Per-repo `.gitlab-ci.yml`** | Bypasses centralized trigger | Remove; rely on `ci_config_path` |
| **Embedded MongoDB in prod image** | Data loss on restart | Use shared Atlas via `MONGODB_URI` from SSM |
| **Hardcoded `PORT=3000`** | ECS assigns port via env | Read `process.env.PORT` |
| **Binding to `localhost` only** | ALB cannot reach container | Bind to `0.0.0.0` |
| **DB ping on `/health`** | MongoDB blip fails health check | Return static 200 from `/health` |
| **Personal Atlas in production** | Not provisioned by DevOps | Use shared cluster URI from SSM |
| **Missing `NEXT_PUBLIC_*` in `.env.example`** | Build succeeds with undefined client vars | List every build-time public var |

---

## Non-Node runtimes

**Stop.** Do not scaffold Python, Go, Rust, or other non-Node stacks without explicit platform approval. The current contract assumes Node.js 20 with nixpacks `nodejs_20`. Tell the user to coordinate with DevOps before proceeding.

---

## Quick reference

| Resource | Location |
|----------|----------|
| Full guide | `docs/vibecoder-guide.md` |
| Create app (DevOps) | `scripts/create-vibecraft-app.sh` |
| GitLab group | `penpencil-services/vibecraft` |
| Live URL | `https://<slug>.vibe.penpencil.guru` |
| SSM path | `/vibecraft/<slug>/<KEY>` |
