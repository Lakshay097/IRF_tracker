# Vibecraft Vibecoder Guide

How to build apps that deploy to `https://travel-desk-tracker.vibe.penpencil.guru` via the shared Vibecraft platform.

This guide is the canonical reference for the vibecoder compatibility contract. Apps under `penpencil-services/vibecraft/*` deploy via a standard `.gitlab-ci.yml` trigger in each app repo and Jenkins for build/deploy.

---

## Quick links

| Resource | Location |
|----------|----------|
| Agent skill | `.agents/skills/vibecraft-compatible/SKILL.md` (this repo) |
| GitLab group | `penpencil-services/vibecraft` |
| Live URL pattern | `https://travel-desk-tracker.vibe.penpencil.guru` |

---

## AI agent setup

Vibecraft apps ship with a three-layer model so AI assistants in Cursor, Claude Code, GitHub Copilot, and other Agent Skills–compatible tools can scaffold, audit, and hand off deploys without Cursor-only assumptions.

| Layer | File(s) | Loaded | Purpose |
|-------|---------|--------|---------|
| Always-on bootstrap | `AGENTS.md`, `CLAUDE.md` | Every session (tool-dependent) | App identity, non-negotiables, pointers |
| On-demand workflow | `.agents/skills/vibecraft-compatible/SKILL.md` | When scaffold/audit/handoff is needed | Full procedural content |
| Human reference | `docs/vibecoder-guide.md` (this repo) | Manual / linked | Deploy contract and DevOps runbook |

**Principle:** Do not duplicate the full deploy contract in bootstrap files. Progressive disclosure keeps always-on context small; invoke the skill when you need scaffold, audit, or handoff steps.

### Skill discovery path

New app repos created from the GitLab template include `.agents/skills/vibecraft-compatible/SKILL.md` at repo root. The platform repo maintains the canonical skill at `skills/vibecraft-compatible/SKILL.md`; `./scripts/sync-app-template-sources.sh` copies it (and `docs/vibecoder-guide.md`) into the template before publish.

### IDE notes

| IDE | How to use |
|-----|------------|
| **Cursor** | Auto-discovered from `.agents/skills/`; or attach `@vibecraft-compatible` |
| **Claude Code** | `CLAUDE.md` loads at session start; ask agent to follow `.agents/skills/vibecraft-compatible/SKILL.md` |
| **GitHub Copilot** | `AGENTS.md` provides always-on context; ask agent to read the skill file for scaffold/audit/handoff |

### Existing repos

Repos created before this layout may still have `.cursor/skills/vibecraft-compatible/`. That path remains supported — Cursor reads both `.cursor/skills/` and `.agents/skills/`. To migrate, copy the skill directory to `.agents/skills/` and add `AGENTS.md` + `CLAUDE.md` from the current template; no automated migration script is provided.

---

## Deploy flow

A push to `main` triggers the full pipeline. Each app repo includes a standard `.gitlab-ci.yml` (from the app template) that POSTs to Jenkins; vibecoders do not need access to the platform repo.

```
┌─────────────┐     ┌──────────────┐     ┌─────────────┐     ┌──────────┐     ┌─────┐     ┌─────────────┐
│ Push main   │ ──► │ GitLab CI    │ ──► │ Jenkins     │ ──► │ nixpacks │ ──► │ ECR │ ──► │ ECS Fargate │
│ (app repo)  │     │ (trigger)    │     │ (build+TF)  │     │ (build)  │     │     │     │ (deploy)    │
└─────────────┘     └──────────────┘     └─────────────┘     └──────────┘     └─────┘     └─────────────┘
```

### Step-by-step

1. **Push to `main`** — Only the `main` branch triggers deploys. Feature branches build locally; they do not deploy.

2. **GitLab CI** (`.gitlab-ci.yml` in the app repo)
   - Shipped from the `app-template`; canonical source is `ci/trigger-jenkins.yml` in the platform repo.
   - Runs on the in-infra runner `platform-runner-1` (can reach private Jenkins).
   - On `main` only, POSTs to Jenkins Generic Webhook Trigger with `appSlug`, `commitSha`, `branch`, and `repoUrl`.
   - Token comes from the group CI variable `JENKINS_TOKEN` (masked; not protected,
     so deploy CI works even when `main` is not a protected branch).

3. **Jenkins** (`deploy-vibecode-app` job, shared library `vibecraft-platform`)
   - Resolves the app slug: GitLab project path lowercased, `_` → `-` (e.g. `vp_foundation_test` → `vp-foundation-test`).
   - Checks out the app at the commit SHA and reads optional `.deploy.yml`.
   - Ensures ECR repository `vibecraft/travel-desk-tracker` exists.
   - **Build (nixpacks):** Fetches all SSM parameters under `/vibecraft/travel-desk-tracker/` and passes them as `--env` flags so build-time variables (e.g. `NEXT_PUBLIC_*`, `VITE_*`) are available during the image build.
   - Builds with nixpacks using repo-root `nixpacks.toml` (Jenkins checks out your repo into workspace folder `app/`). Pins `linux/amd64`. For Node.js apps only, optional `.deploy.yml` `node_version` sets `NIXPACKS_NODE_VERSION`; all other stacks configure language/version in `nixpacks.toml`.
   - Pushes image to `539436019547.dkr.ecr.ap-south-1.amazonaws.com/vibecraft/travel-desk-tracker:<sha>`.

4. **Terraform** (`terraform/app/` in the platform repo)
   - Creates or updates per-app resources: target group, ALB listener rule, ECS service, task definition, IAM, CloudWatch logs.
   - Injects SSM parameters as ECS `secrets` at **runtime** (same keys as build time).
   - Waits for ECS service steady state and runs an HTTPS smoke test against `health_path`.

5. **Live** — App is reachable at `https://travel-desk-tracker.vibe.penpencil.guru` behind the shared ALB with TLS terminated at the load balancer.

### Handoff before first deploy

1. Vibecoder commits app code + `nixpacks.toml` + `.env.example` (+ `.deploy.yml` if non-default).
2. Vibecoder opens a handoff ticket with repo URL, slug, and notes on health path or special deploy settings.
3. DevOps sets **app-specific** SSM params from `.env.example` (e.g. `MONGODB_URI` for legacy Mongo apps, `NEXTAUTH_SECRET`, OAuth keys). **Postgres/Valkey vars are auto-provisioned** on first deploy.
4. DevOps confirms `.gitlab-ci.yml` is present in the app repo (automatic via `create-vibecraft-app.sh` or from the template).
5. Push to `main` deploys.

---

## Logs in Grafana

Vibecraft app logs are shipped from CloudWatch to the production Loki stack every ~2 minutes.

| Resource | Location |
|----------|----------|
| Grafana dashboard | [Vibecraft Logs](https://platform-grafana.penpencil.co/dashboards/f/vibecraft/vibecraft) |
| LogQL (Explore) | `{source="vibecraft", app="travel-desk-tracker"}` |
| CloudWatch (DevOps backup only — do not tell vibecoders) | `/ecs/vibecraft/travel-desk-tracker` in account `539436019547` (5-day retention) |

**Your app slug** is your GitLab project path lowercased with `_` → `-` (same as the deploy URL hostname).

### Tail logs

1. Open the [Vibecraft Logs](https://platform-grafana.penpencil.co/dashboards/f/vibecraft/vibecraft) dashboard (VPN required).
2. Select your app from the **app** dropdown.
3. Optionally filter with the **Search** box (substring match).

### LogQL examples

```logql
{source="vibecraft", app="rise-backend"}
{source="vibecraft", app="rise-backend"} |= "error"
{source="vibecraft", app="rise-backend"} | json | level="error"
```

New apps appear automatically — no dashboard or shipper config change when a new `/ecs/vibecraft/travel-desk-tracker` log group is created.

---

## Required files (repo root)

All deployable apps must keep deploy config and application code at the **repository root** — the directory where `nixpacks.toml` and `.env.example` live alongside your source and dependency manifest (`package.json`, `requirements.txt`, `go.mod`, etc.).

Do **not** nest the whole project under monorepo-style subdirectories such as `web/` or `backend/`. Framework directories at the repo root are fine (e.g. Next.js `app/`, `public/`, Python modules, `src/`).

| File | Required? | Purpose |
|------|-----------|---------|
| `nixpacks.toml` | **Always** | Explicit build/install/start for your language; app must bind to `$PORT` |
| `.env.example` | **Always** | Environment key handoff for DevOps → SSM parameter creation |
| `.deploy.yml` | When non-default | Override port, health path, CPU, memory; `node_version` for Node.js only |
| `.gitlab-ci.yml` | **Always** | Standard Jenkins deploy trigger (from template; do not customize) |
| Dependency manifest | **Always** | `package.json`, `requirements.txt`, `go.mod`, `Gemfile`, etc. (per stack) |
| Source on `main` | **Always** | Deploy trigger is `main` only |

### Repo rules

- **Slug** = GitLab project `path` (not display name), lowercased, `_` → `-`.
- **Live URL** = `https://travel-desk-tracker.vibe.penpencil.guru`
- **`.gitlab-ci.yml`** is the standard deploy trigger from the app template — do not edit or remove it.
- **`.env`** must be gitignored; never commit secrets or production URIs.

---

## Environment variables and SSM

### SSM path mapping

| SSM path | Container env var | When injected |
|----------|-------------------|---------------|
| `/vibecraft/travel-desk-tracker/<KEY>` | `KEY` (uppercase basename) | Build (nixpacks `--env`) **and** runtime (ECS secrets) |

Example: `/vibecraft/my-app/MONGODB_URI` becomes `MONGODB_URI` in the container.

The slug in SSM paths uses the **sanitized** form (`my-new-app`, not `my_new_app`).

### Build-time vs runtime

- **Build-time:** Jenkins reads all parameters under `/vibecraft/travel-desk-tracker/` recursively and passes them to `nixpacks build --env`. Required for `NEXT_PUBLIC_*` (Next.js) and `VITE_*` (Vite) variables that are inlined at build time.
- **Runtime:** The same SSM parameters are injected as ECS task secrets when the container starts.

**Important:** Values passed to nixpacks at build time are baked into the image layers (`docker history`). Do not put values in SSM that must never appear in image layers unless you accept that trade-off. Prefer runtime-only injection for pure secrets when your framework allows it.

### `.env.example` handoff rules

1. Commit `.env.example` at repo root with every environment variable your app reads at runtime or build time.
2. Use placeholder values — never real production secrets.
3. Add a comment block indicating DevOps loads keys into SSM:

   ```dotenv
   # Production — DevOps loads into SSM /vibecraft/travel-desk-tracker/
   ```

4. Include `MONGODB_DB_NAME=vibecraft_travel-desk-tracker` (vibecoder sets the database name; DevOps copies as String).
5. Include all `NEXT_PUBLIC_*` and `VITE_*` keys your app needs at build time.
6. Copy `.env.example` → `.env` locally for development (`.env` is gitignored).

### Minimum `.env.example` (MongoDB apps)

```dotenv
# Production — DevOps loads into SSM /vibecraft/travel-desk-tracker/
MONGODB_URI=mongodb+srv://<provisioned-by-devops>
MONGODB_DB_NAME=vibecraft_travel-desk-tracker

# Runtime
PORT=3000
NODE_ENV=production
```

### DevOps runbook: create SSM parameters

Replace `SLUG` with the sanitized app slug (e.g. `my-new-app`).

```bash
SLUG=my-new-app

# SecureString for secrets (DevOps sets real values)
aws ssm put-parameter --name "/vibecraft/${SLUG}/MONGODB_URI" \
  --type SecureString --value "mongodb+srv://..." --overwrite

# String for non-secret config (often from vibecoder's .env.example)
aws ssm put-parameter --name "/vibecraft/${SLUG}/MONGODB_DB_NAME" \
  --type String --value "vibecraft_${SLUG}" --overwrite

# Example: Next.js public vars (needed at build AND runtime)
aws ssm put-parameter --name "/vibecraft/${SLUG}/NEXT_PUBLIC_API_URL" \
  --type String --value "https://${SLUG}.vibe.penpencil.guru" --overwrite
```

Repeat for every key listed in the app's `.env.example`. Use `SecureString` for secrets; `String` for non-sensitive configuration.

---

## MongoDB

### Environment split

| Environment | MongoDB source | Who provisions |
|-------------|----------------|----------------|
| Local dev | Docker MongoDB or personal Atlas cluster | Vibecoder |
| Production | Shared Atlas cluster, per-app database | DevOps via SSM |

### Production variables

| Variable | SSM type | Who sets in prod |
|----------|----------|------------------|
| `MONGODB_URI` | SecureString | DevOps |
| `MONGODB_DB_NAME` | String | Vibecoder (value in `.env.example`) |

### Database naming

- Pattern: `vibecraft_travel-desk-tracker`
- Slug = GitLab project path lowercased, `_` → `-`
- Example: project path `content_faculty_app` → database `vibecraft_content-faculty-app`

### Local development

**Option A — Docker:**

```bash
docker run -d -p 27017:27017 --name vibecraft-mongo mongo:7
```

Then in your local `.env`:

```dotenv
MONGODB_URI=mongodb://localhost:27017
MONGODB_DB_NAME=vibecraft_travel-desk-tracker
```

**Option B — Personal Atlas:**

Create a free-tier cluster, add your IP to the allowlist, and put the connection string in `.env` (gitignored). Use the same `MONGODB_DB_NAME` pattern for consistency.

### Application code

Read connection settings from environment variables only. Use the same code path for local and production; only env values differ.

**Mongoose example:**

```javascript
import mongoose from 'mongoose';

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB_NAME;

if (!uri || !dbName) {
  throw new Error('MONGODB_URI and MONGODB_DB_NAME are required');
}

await mongoose.connect(uri, { dbName });
```

**Native driver example:**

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

**Python (pymongo) example:**

```python
import os
from pymongo import MongoClient

uri = os.environ.get("MONGODB_URI")
db_name = os.environ.get("MONGODB_DB_NAME")
if not uri or not db_name:
    raise RuntimeError("MONGODB_URI and MONGODB_DB_NAME are required")

client = MongoClient(uri)
db = client[db_name]
```

### Must not

- Commit real production URIs or a `.env` file with secrets.
- Run MongoDB inside the production container image.
- Point production at a personal Atlas cluster.

---

## PostgreSQL + Valkey

**Platform default:** Jenkins `Ensure datastores` stage runs on **every** deploy — creates `vibecraft_travel-desk-tracker` Postgres database if missing and writes four SSM params. Injected at **build** (nixpacks) and **runtime** (ECS). MongoDB legacy apps also receive these vars (unused).

### Environment split

| Environment | PostgreSQL | Valkey |
|-------------|------------|--------|
| Local dev | Docker Postgres 16 | Docker Valkey/Redis |
| Production | Shared RDS (`vibecraft-postgres`), per-app database | Shared Valkey (`vibecraft-valkey`), per-app key prefix |

### Production variables

| Variable | SSM type | Who sets in prod |
|----------|----------|------------------|
| `DATABASE_URL` | SecureString | **Auto** (Jenkins each deploy) |
| `DATABASE_NAME` | String | **Auto** (`vibecraft_travel-desk-tracker`) |
| `VALKEY_URL` | String | **Auto** |
| `VALKEY_KEY_PREFIX` | String | **Auto** (`vibecraft_travel-desk-tracker:`) |

### Database naming

- Pattern: `vibecraft_travel-desk-tracker`
- Example: project path `content_faculty_app` → database `vibecraft_content-faculty-app`

### Valkey key prefix

- Pattern: `vibecraft:travel-desk-tracker:`
- Every key must use this prefix in production
- Example: `vibecraft:content-faculty-app:session:abc123`

### Minimum `.env.example` (default for all apps)

```dotenv
# Auto-provisioned on deploy — placeholders only
DATABASE_URL=postgresql://<auto-provisioned>
DATABASE_NAME=vibecraft_travel-desk-tracker
VALKEY_URL=redis://<auto-provisioned>
VALKEY_KEY_PREFIX=vibecraft_travel-desk-tracker:

# Runtime
PORT=3000
NODE_ENV=production
```

### Local development

```bash
docker run -d -p 5432:5432 --name vibecraft-pg \
  -e POSTGRES_USER=vibecraft -e POSTGRES_PASSWORD=localdev \
  -e POSTGRES_DB=vibecraft_travel-desk-tracker postgres:16

docker run -d -p 6379:6379 --name vibecraft-valkey valkey/valkey:8
```

Local `.env`:

```dotenv
DATABASE_URL=postgresql://vibecraft:localdev@localhost:5432/vibecraft_travel-desk-tracker
DATABASE_NAME=vibecraft_travel-desk-tracker
VALKEY_URL=redis://localhost:6379
VALKEY_KEY_PREFIX=vibecraft_travel-desk-tracker:
```

### Application code

**Postgres (node-pg example):**

```javascript
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const { rows } = await pool.query('SELECT 1');
```

**Valkey (prefix helper):**

```javascript
import { createClient } from 'redis';

const prefix = process.env.VALKEY_KEY_PREFIX;
const client = createClient({ url: process.env.VALKEY_URL });
await client.connect();

function key(k) {
  return `${prefix}${k}`;
}

await client.set(key('ping'), 'ok');
```

Use connection pools with `max: 5` or fewer — the shared `db.t4g.micro` instance has ~80 connection slots total.

### Jenkins prerequisite (Jenkins admin)

| Credential ID | Type | Value |
|---------------|------|-------|
| `vibecraft-postgres-master-password` | Username with password | Username = Postgres user (e.g. `vibecraft_admin`); password = RDS master password |

Pipeline stage `Ensure datastores` (in `vars/vibecraftDeploy.groovy`) runs `platform/scripts/ensure-vibecraft-app-datastores.sh` before each build.

---

## `nixpacks.toml`

Always required at repo root. [Nixpacks](https://nixpacks.com) supports Node, Python, Go, Ruby, Rust, Java, and more — pick the plan that matches your stack.

### Universal rules

- **Listen on `$PORT`** bound to `0.0.0.0` (not `localhost` only).
- **Production start** in `[start]` — no dev servers (`next dev`, `flask run --debug`, etc.).
- **Language/version** in `nixpacks.toml` (`nixPkgs`, install/build phases). Do not rely on Jenkins to pick your runtime.
- **Node.js only:** optional `.deploy.yml` `node_version` sets `NIXPACKS_NODE_VERSION`; align `nixPkgs` (e.g. `nodejs_22` with `node_version: 22`).
- Platform pins `linux/amd64` in Jenkins; vibecoders do not set the build platform.

See `examples/README.md` for copy-paste patterns.

### Node.js (Next.js)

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

Ensure `package.json` has:

```json
{
  "scripts": {
    "build": "next build",
    "start": "next start -p ${PORT:-3000} -H 0.0.0.0"
  }
}
```

### Node.js (Express)

```toml
[phases.setup]
nixPkgs = ["nodejs_20"]

[phases.install]
cmds = ["npm ci"]

[start]
cmd = "npm run start"
```

Ensure `package.json` has:

```json
{
  "scripts": {
    "start": "node server.js"
  }
}
```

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

### Python (Flask / Gunicorn)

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

Read `PORT` from the environment and listen on `0.0.0.0`.

---

## `.deploy.yml`

**Only add this file when you need non-default values.** If all settings match the defaults below, omit the file entirely.

```yaml
port: 3000
health_path: /health
cpu: 256
memory: 512
node_version: 20
```

| Field | Default | Override when |
|-------|---------|---------------|
| `port` | `3000` | App listens on a different port |
| `health_path` | `/` | `/` redirects (3xx) or requires authentication |
| `cpu` | `256` | Heavier workload (requires DevOps review) |
| `memory` | `512` | Heavier workload (requires DevOps review) |
| `node_version` | *(unset)* | **Node.js only** — sets `NIXPACKS_NODE_VERSION` at build; omit for Python, Go, etc. |

Jenkins reads this file during deploy and passes values to Terraform for the ECS task definition and ALB health check. Runtime language and version are defined in `nixpacks.toml`, not `.deploy.yml`.

---

## Health checks

The ALB probes `health_path` from `.deploy.yml` (default `/`). The container serves HTTP internally; HTTPS is terminated at the ALB.

### Decision tree

```
Does GET / return HTTP 200 without authentication?
├── YES → Do not add .deploy.yml for health (default health_path: /)
└── NO  → Does / redirect (3xx) or require auth?
          ├── YES → Add GET /health that returns 200 (no auth, no DB ping)
          │         Add .deploy.yml with health_path: /health
          └── UNSURE → Test locally: curl -sI http://localhost:3000/
                       If not 200, ship /health
```

### `/health` endpoint requirements

- Return `200 OK` with a simple JSON or plain text body.
- No authentication required.
- **No database ping** — health checks must not depend on MongoDB or external services.
- Fast response; no heavy computation.

**Express example:**

```javascript
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});
```

**Next.js App Router example** (`app/health/route.ts`):

```typescript
export async function GET() {
  return Response.json({ status: 'ok' });
}
```

**FastAPI example:**

```python
@app.get("/health")
def health():
    return {"status": "ok"}
```

---

## Pre-deploy checklist

Complete this checklist before opening a handoff ticket or pushing to `main` for the first time.

### Repo structure

- [ ] Deploy config at repo root (`nixpacks.toml`, `.env.example`, dependency manifest alongside source)
- [ ] No monorepo nesting (`web/`, `backend/`, etc.); framework dirs at root (`app/`, `public/`, `src/`) are OK
- [ ] `main` branch has buildable, deployable code
- [ ] Production start command defined in `nixpacks.toml` `[start]` (not a dev server)

### Required files

- [ ] `nixpacks.toml` at repo root with explicit install/build/start for your language
- [ ] `.env.example` complete with all env keys the app reads
- [ ] `.deploy.yml` present only if port, health, CPU, memory, or (Node.js) `node_version` differ from defaults
- [ ] `.env` is gitignored; no secrets committed to the repository

### Runtime

- [ ] App binds to `$PORT` / `PORT` env on `0.0.0.0`
- [ ] `[start]` in `nixpacks.toml` runs the production server
- [ ] `GET /health` implemented and `.deploy.yml` set if `/` is not a plain 200

### MongoDB

- [ ] App reads `MONGODB_URI` and `MONGODB_DB_NAME` from environment
- [ ] `.env.example` has `MONGODB_DB_NAME=vibecraft_travel-desk-tracker` with the correct slug
- [ ] Local development tested against Docker MongoDB or personal Atlas

### Build-time variables

- [ ] Framework build-time vars listed in `.env.example` (e.g. `NEXT_PUBLIC_*`, `VITE_*`, or other vars your stack inlines at build)

---

## Creating a new repo

### Option 1: GitLab UI (vibecoders)

1. In GitLab, go to group **penpencil-services/vibecraft**.
2. **New project** → **Create from template** → select `app-template` under the vibecraft templates subgroup.
3. Set the project **path** carefully — it becomes the slug and hostname (e.g. path `my-new-app` → `https://my-new-app.vibe.penpencil.guru`).
4. Customize placeholders in `README.md`, `.env.example`, and your dependency manifest.
5. Confirm `.gitlab-ci.yml` is present (included in the template).

### Option 2: DevOps script (recommended for full wiring)

The platform repo provides `scripts/create-vibecraft-app.sh`, which:

- Creates the GitLab project from the `app-template` custom template (includes `.gitlab-ci.yml`).
- Protects the `main` branch.

```bash
# From the platform repo (DevOps)
./scripts/create-vibecraft-app.sh my-new-app "My New App"
```

### Option 3: `glab api` (automation)

For scripted creation, use the GitLab API with `use_custom_template=true`.

**Important:** `group_with_project_templates_id` is the **templates subgroup** id (where `app-template` lives), not the parent vibecraft group id.

```bash
APP_NAME="My New App"
APP_PATH="my-new-app"
VIBECRAFT_GROUP_ID=132325575
VIBECRAFT_TEMPLATES_GROUP_ID=134237283
TEMPLATE_PROJECT_ID=83089669

PROJECT_ID=$(glab api -X POST projects \
  -f "name=${APP_NAME}" \
  -f "path=${APP_PATH}" \
  -f "namespace_id=${VIBECRAFT_GROUP_ID}" \
  -f "visibility=private" \
  -f "use_custom_template=true" \
  -f "group_with_project_templates_id=${VIBECRAFT_TEMPLATES_GROUP_ID}" \
  -f "template_project_id=${TEMPLATE_PROJECT_ID}" \
  --template query='.id')

glab api -X POST "projects/${PROJECT_ID}/protected_branches" \
  -f "name=main" \
  -F "push_access_level=40" \
  -F "merge_access_level=40"
```

### Post-create customization

The `app-template` is **stack-agnostic** (skill + deploy files only). Invoke the agent skill (`.agents/skills/vibecraft-compatible/SKILL.md`) in your IDE to scaffold application code — pick your language there; the template does not ship a default stack.

Replace placeholders in:

- `README.md` — app name, slug, live URL
- `.env.example` — `MONGODB_DB_NAME=vibecraft_travel-desk-tracker`
- `nixpacks.toml` — replace the stub with your stack's config (or let the skill generate it)

The template ships `.agents/skills/vibecraft-compatible/SKILL.md`. If you created the repo before this layout, ask DevOps for the current template files or create a fresh repo from the `app-template`.

---

## Anti-patterns

Avoid these common mistakes. They block deploys or cause production incidents.

| Anti-pattern | Why it fails | Fix |
|--------------|--------------|-----|
| **Monorepo nesting** (`web/`, `backend/`, etc.) | nixpacks builds from repo root; config and entrypoint are not found | Put manifest, `nixpacks.toml`, `.env.example`, and source at repo root |
| **`next dev` or `nodemon` in `start`** | Dev servers are not production-ready; containers crash or leak memory | Use `next start`, `node server.js`, or equivalent production server |
| **Committed secrets** (`.env`, real URIs in source) | Security risk; secrets in git history | Use `.env.example` + SSM; gitignore `.env` |
| **Custom `.gitlab-ci.yml`** | Breaks deploy trigger or bypasses platform runner | Keep the template file; DevOps syncs from platform |
| **External `ci_config_path`** | Fails for users without platform repo access | Use per-repo `.gitlab-ci.yml` from template |
| **Embedded MongoDB in prod image** | Data loss on restart; not supported by platform | Use shared Atlas via `MONGODB_URI` from SSM |
| **Hardcoded `PORT=3000`** | ECS assigns port via env; hardcoding breaks binding | Read `PORT` from environment |
| **Binding to `localhost` only** | ALB cannot reach the container | Bind to `0.0.0.0` |
| **DB ping on `/health`** | MongoDB blip fails health check and triggers rollback | Return static 200 from `/health` |
| **Personal Atlas in production** | Not provisioned or monitored by DevOps | Use shared cluster URI from SSM |
| **Missing `NEXT_PUBLIC_*` in `.env.example`** | Build succeeds with undefined client-side vars | List every build-time public var for DevOps |

---

## Related documentation

- Agent skill (checklist + scaffolding): `.agents/skills/vibecraft-compatible/SKILL.md`
- Stack examples: `examples/README.md`
