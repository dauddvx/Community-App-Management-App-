#!/usr/bin/env bash

set -u

PROJECT_ROOT="/media/daud/New Volume/Community Maintanance Portal (APP)"
LOG_DIR="$PROJECT_ROOT/logs"
RUNTIME_DIR="$PROJECT_ROOT/.cmp-runtime"
STARTUP_LOG="$LOG_DIR/startup.log"
ERROR_LOG="$LOG_DIR/error.log"

mkdir -p "$LOG_DIR"

log() {
  printf '[%(%Y-%m-%d %H:%M:%S)T] %s\n' -1 "$*" | tee -a "$STARTUP_LOG"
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
  tr '\0' ' ' < "/proc/$pid/cmdline" | grep -E '(^|/)(npm|node|tsx|vite|bash)( |$)' >/dev/null 2>&1
}

stop_pid() {
  local name="$1"
  local pid_file="$RUNTIME_DIR/$name.pid"
  [[ -f "$pid_file" ]] || return 0
  local pid
  pid="$(cat "$pid_file" 2>/dev/null || true)"
  if is_live_pid "$pid"; then
    log "Stopping CMP $name process group (PID $pid)"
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
}

log "Stopping Community Maintenance Portal"
stop_pid monitor
stop_pid frontend
stop_pid backend

if [[ -f "$RUNTIME_DIR/postgres-started" ]] &&
   [[ "$(cat "$RUNTIME_DIR/postgres-started" 2>/dev/null)" == "yes" ]]; then
  log "PostgreSQL was started by the CMP launcher. Stopping it."
  if command -v sudo >/dev/null 2>&1; then
    sudo -A systemctl stop postgresql >>"$STARTUP_LOG" 2>>"$ERROR_LOG" || true
  fi
fi

rm -f "$RUNTIME_DIR/postgres-started"

log "CMP stop completed"

if command -v zenity >/dev/null 2>&1 && [[ -n "${DISPLAY:-}" ]]; then
  zenity --info --title="Community Maintenance Portal" --text="Community Maintenance Portal has been stopped." >/dev/null 2>&1 &
fi

exit 0
