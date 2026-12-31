#!/usr/bin/env bash

set -u

PROJECT_ROOT="/media/daud/New Volume/Community Maintanance Portal (APP)"
BACKEND_URL="http://localhost:5000"
FRONTEND_URL="http://localhost:5173"
LOG_DIR="$PROJECT_ROOT/logs"
RUNTIME_DIR="$PROJECT_ROOT/.cmp-runtime"
STARTUP_LOG="$LOG_DIR/startup.log"
BACKEND_LOG="$LOG_DIR/backend.log"
FRONTEND_LOG="$LOG_DIR/frontend.log"
ERROR_LOG="$LOG_DIR/error.log"

mkdir -p "$LOG_DIR" "$RUNTIME_DIR"
touch "$ERROR_LOG"

log() {
  printf '[%(%Y-%m-%d %H:%M:%S)T] %s\n' -1 "$*" | tee -a "$STARTUP_LOG"
}

error() {
  local message="$1"
  printf '[%(%Y-%m-%d %H:%M:%S)T] ERROR: %s\n' -1 "$message" >> "$STARTUP_LOG"
  printf '[%(%Y-%m-%d %H:%M:%S)T] %s\n' -1 "$message" >> "$ERROR_LOG"
  if command -v zenity >/dev/null 2>&1 && [[ -n "${DISPLAY:-}" ]]; then
    zenity --error --title="Community Maintenance Portal" --text="$message" >/dev/null 2>&1 &
  fi
  return 1
}

is_live_pid() {
  local pid="$1"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  [[ -r "/proc/$pid/cmdline" ]] || return 1
  [[ -r "/proc/$pid/cwd" ]] || return 1
  local cwd
  cwd="$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)"
  [[ "$cwd" == "$PROJECT_ROOT" ]] || return 1
  tr '\0' ' ' < "/proc/$pid/cmdline" | grep -E '(^|/)(npm|node|tsx|vite)( |$)' >/dev/null 2>&1
}

port_in_use() {
  local port="$1"
  command -v ss >/dev/null 2>&1 && ss -H -ltn | awk '{print $4}' | grep -qE ":${port}$"
}

cleanup_live_processes() {
  for name in backend frontend monitor; do
    local pid_file="$RUNTIME_DIR/${name}.pid"
    [[ -f "$pid_file" ]] || continue
    local pid
    pid="$(cat "$pid_file" 2>/dev/null || true)"
    if is_live_pid "$pid"; then
      kill "-TERM" -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
      for _ in {1..20}; do
        kill -0 "$pid" 2>/dev/null || break
        sleep 0.25
      done
      if kill -0 "$pid" 2>/dev/null; then
        kill "-KILL" -- "-$pid" 2>/dev/null || kill "-KILL" "$pid" 2>/dev/null || true
      fi
    fi
    rm -f "$pid_file"
  done
}

stop_started_postgres() {
  if [[ -f "$RUNTIME_DIR/postgres-started" ]] &&
     [[ "$(cat "$RUNTIME_DIR/postgres-started" 2>/dev/null)" == "yes" ]]; then
    if command -v sudo >/dev/null 2>&1; then
      sudo -A systemctl stop postgresql >>"$STARTUP_LOG" 2>>"$ERROR_LOG" || true
    fi
  fi
  rm -f "$RUNTIME_DIR/postgres-started"
}

log "Starting Community Maintenance Portal"

if [[ ! -d "$PROJECT_ROOT" ]]; then
  error "Project directory was not found: $PROJECT_ROOT"
  exit 1
fi

for required in package.json apps/api/package.json apps/web/package.json apps/api/.env; do
  if [[ ! -f "$PROJECT_ROOT/$required" ]]; then
    error "Required file is missing: $PROJECT_ROOT/$required"
    exit 1
  fi
done

for pid_name in backend frontend monitor; do
  pid_file="$RUNTIME_DIR/$pid_name.pid"
  if [[ -f "$pid_file" ]]; then
    existing_pid="$(cat "$pid_file" 2>/dev/null || true)"
    if is_live_pid "$existing_pid"; then
      error "CMP is already running (PID $existing_pid). Open http://localhost:5173 or use stop-cmp.sh."
      exit 1
    fi
    rm -f "$pid_file"
  fi
done

cd "$PROJECT_ROOT" || exit 1

if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
  export NVM_DIR="$HOME/.nvm"
  # shellcheck disable=SC1090
  . "$NVM_DIR/nvm.sh"
  if ! nvm use --silent >/dev/null 2>&1; then
    nvm use 26 --silent >/dev/null 2>&1 ||
      nvm use 22 --silent >/dev/null 2>&1 ||
      nvm use 20 --silent >/dev/null 2>&1 || true
  fi
fi

NODE_BIN="$(command -v node 2>/dev/null || true)"
NPM_BIN="$(command -v npm 2>/dev/null || true)"

if [[ -z "$NODE_BIN" || -z "$NPM_BIN" ]]; then
  error "Node.js and npm were not found. Install Node.js through NVM, then retry."
  exit 1
fi

NODE_VERSION="$("$NODE_BIN" --version 2>/dev/null || true)"
if ! "$NODE_BIN" -e 'const v=process.versions.node.split(".").map(Number); if(v[0]<20||(v[0]===20&&v[1]<19))process.exit(1)' >/dev/null 2>&1; then
  error "Node.js 20.19 or newer is required. Available version: ${NODE_VERSION:-unknown}. Desktop launchers will use NVM if installed."
  exit 1
fi

if [[ ! -d node_modules || ! -d apps/api/node_modules || ! -d apps/web/node_modules ]]; then
  log "Dependencies are missing. Installing from package-lock.json."
  if ! npm ci >>"$ERROR_LOG" 2>&1; then
    error "Dependency installation failed. See $ERROR_LOG."
    exit 1
  fi
fi

if ! pg_isready -h localhost -p 5432 >/dev/null 2>&1; then
  log "PostgreSQL is not ready. Attempting to start it."
  echo "no" > "$RUNTIME_DIR/postgres-started"
  if command -v sudo >/dev/null 2>&1; then
    if sudo -A systemctl start postgresql >>"$STARTUP_LOG" 2>>"$ERROR_LOG"; then
      echo "yes" > "$RUNTIME_DIR/postgres-started"
    else
      error "PostgreSQL could not be started. Authentication or system service permissions may be required."
      exit 1
    fi
  else
    error "PostgreSQL is stopped and sudo is unavailable."
    exit 1
  fi
else
  echo "no" > "$RUNTIME_DIR/postgres-started"
fi

for _ in {1..30}; do
  pg_isready -h localhost -p 5432 >/dev/null 2>&1 && break
  sleep 1
done
if ! pg_isready -h localhost -p 5432 >/dev/null 2>&1; then
  error "PostgreSQL did not become ready on localhost:5432."
  exit 1
fi

set -a
# shellcheck disable=SC1091
. "$PROJECT_ROOT/apps/api/.env"
if [[ -f "$HOME/.config/cmp/api-secrets.env" ]]; then
  # shellcheck disable=SC1090
  . "$HOME/.config/cmp/api-secrets.env"
fi
set +a

if [[ -n "${DATABASE_URL:-}" ]]; then
  mapfile -t db_parts < <("$NODE_BIN" -e '
    try {
      const u = new URL(process.env.DATABASE_URL);
      process.stdout.write(`${u.hostname || "localhost"}\n${u.port || "5432"}\n${decodeURIComponent(u.pathname.slice(1))}\n`);
    } catch (_) {
      process.exit(1);
    }
  ' 2>/dev/null)
  if [[ "${#db_parts[@]}" -eq 3 ]]; then
    if ! pg_isready -h "${db_parts[0]}" -p "${db_parts[1]}" -d "${db_parts[2]}" >/dev/null 2>&1; then
      error "The configured PostgreSQL database is not reachable."
      exit 1
    fi
  fi
fi

if port_in_use 5000; then
  error "Port 5000 is already occupied. Stop the process using it before starting CMP."
  exit 1
fi
if port_in_use 5173; then
  error "Port 5173 is already occupied. Stop the process using it before starting CMP."
  exit 1
fi

log "Starting backend on port 5000"
: > "$BACKEND_LOG"
setsid bash -c "cd '$PROJECT_ROOT' && exec '$NPM_BIN' run dev --workspace=@cmp/api" >>"$BACKEND_LOG" 2>&1 < /dev/null &
backend_pid=$!
echo "$backend_pid" > "$RUNTIME_DIR/backend.pid"

log "Starting frontend on port 5173"
: > "$FRONTEND_LOG"
setsid bash -c "cd '$PROJECT_ROOT' && exec '$NPM_BIN' run dev --workspace=@cmp/web" >>"$FRONTEND_LOG" 2>&1 < /dev/null &
frontend_pid=$!
echo "$frontend_pid" > "$RUNTIME_DIR/frontend.pid"

backend_ready=false
for _ in {1..90}; do
  if curl -fsS --max-time 2 "$BACKEND_URL/api/health" >/dev/null 2>&1; then
    backend_ready=true
    break
  fi
  if ! is_live_pid "$backend_pid"; then
    error "The backend process exited during startup. See $BACKEND_LOG."
    cleanup_live_processes
    stop_started_postgres
    exit 1
  fi
  sleep 1
done
if [[ "$backend_ready" != "true" ]]; then
  error "Backend health check timed out. See $BACKEND_LOG."
  cleanup_live_processes
  stop_started_postgres
  exit 1
fi

frontend_ready=false
for _ in {1..60}; do
  if curl -fsS --max-time 2 "$FRONTEND_URL" >/dev/null 2>&1; then
    frontend_ready=true
    break
  fi
  if ! is_live_pid "$frontend_pid"; then
    error "The frontend process exited during startup. See $FRONTEND_LOG."
    cleanup_live_processes
    stop_started_postgres
    exit 1
  fi
  sleep 1
done
if [[ "$frontend_ready" != "true" ]]; then
  error "Frontend availability check timed out. See $FRONTEND_LOG."
  cleanup_live_processes
  stop_started_postgres
  exit 1
fi

setsid bash -c "
  while true; do
    sleep 10
    if ! kill -0 '$backend_pid' 2>/dev/null || ! curl -fsS --max-time 3 '$BACKEND_URL/api/health' >/dev/null 2>&1; then
      printf '[%(%Y-%m-%d %H:%M:%S)T] ERROR: Backend stopped or became unhealthy\n' -1 >> '$ERROR_LOG'
      bash '$PROJECT_ROOT/stop-cmp.sh' >/dev/null 2>&1
      break
    fi
    if ! kill -0 '$frontend_pid' 2>/dev/null || ! curl -fsS --max-time 3 '$FRONTEND_URL' >/dev/null 2>&1; then
      printf '[%(%Y-%m-%d %H:%M:%S)T] ERROR: Frontend stopped or became unavailable\n' -1 >> '$ERROR_LOG'
      bash '$PROJECT_ROOT/stop-cmp.sh' >/dev/null 2>&1
      break
    fi
  done
" >>"$STARTUP_LOG" 2>&1 < /dev/null &
monitor_pid=$!
echo "$monitor_pid" > "$RUNTIME_DIR/monitor.pid"

log "CMP is ready. Backend PID=$backend_pid, frontend PID=$frontend_pid."

if command -v firefox >/dev/null 2>&1; then
  firefox "$FRONTEND_URL" >/dev/null 2>&1 &
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$FRONTEND_URL" >/dev/null 2>&1 &
else
  log "Neither Firefox nor xdg-open was found. Open $FRONTEND_URL manually."
fi

exit 0
