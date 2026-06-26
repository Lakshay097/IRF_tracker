# nixpacks examples by language

All apps must ship `nixpacks.toml` at the **repo root**, bind to `$PORT` on `0.0.0.0`, and use a production start command.

## Node.js (Next.js)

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

`package.json` start: `"next start -p ${PORT:-3000} -H 0.0.0.0"`

Optional `.deploy.yml`: `node_version: 20` (Jenkins passes `NIXPACKS_NODE_VERSION`).

## Node.js (Express)

```toml
[phases.setup]
nixPkgs = ["nodejs_20"]

[phases.install]
cmds = ["npm ci"]

[start]
cmd = "npm run start"
```

## Python (FastAPI)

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

## Python (Flask)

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

## Go

```toml
[phases.setup]
nixPkgs = ["go"]

[phases.build]
cmds = ["go build -o server ."]

[start]
cmd = "./server"
```

Ensure `main.go` reads `os.Getenv("PORT")` and listens on `0.0.0.0`.

## Ruby (Rails)

```toml
[phases.setup]
nixPkgs = ["ruby_3_2", "bundler"]

[phases.install]
cmds = ["bundle install"]

[phases.build]
cmds = ["bundle exec rake assets:precompile"]

[start]
cmd = "bundle exec rails server -b 0.0.0.0 -p ${PORT:-3000}"
```
