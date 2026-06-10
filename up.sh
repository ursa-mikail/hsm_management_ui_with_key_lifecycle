#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
#  up.sh  —  Start the HSM-as-a-Service stack
#  Usage:  ./up.sh [--no-ui] [--fg]
#  Requires: bash 3.2+ (macOS default), docker compose v2, lsof
# ═══════════════════════════════════════════════════════════════════════════════
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# ── Colours ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'; YEL='\033[0;33m'; GRN='\033[0;32m'
CYN='\033[0;36m'; BLD='\033[1m';    RST='\033[0m'

# ── Flags ─────────────────────────────────────────────────────────────────────
DETACH=true
SERVICES=""   # empty = all

for arg in "$@"; do
  case $arg in
    --no-ui)           SERVICES="postgres hsm hsm_replica gateway" ;;
    --fg|--foreground) DETACH=false ;;
    --help|-h)
      echo -e "${BLD}Usage:${RST} ./up.sh [--no-ui] [--fg]"
      echo "  --no-ui   Backend only (skip TypeScript UI container)"
      echo "  --fg      Run in foreground (Ctrl-C to stop)"
      exit 0 ;;
    *) echo -e "${RED}Unknown flag: $arg${RST}"; exit 1 ;;
  esac
done

# ── Banner ────────────────────────────────────────────────────────────────────
echo ""
echo -e "${CYN}${BLD}┌─────────────────────────────────────────────────────┐${RST}"
echo -e "${CYN}${BLD}│        HSM-as-a-Service  🔐  Stack                  │${RST}"
echo -e "${CYN}${BLD}└─────────────────────────────────────────────────────┘${RST}"
echo ""

# ── Prerequisites ─────────────────────────────────────────────────────────────
# NOTE: You do NOT need to install softhsm2 locally.
# SoftHSM2 runs inside the hsm / hsm_replica Docker containers.
# The only host dependencies are Docker (with Compose v2) and lsof.
for cmd in docker lsof; do
  command -v "$cmd" >/dev/null 2>&1 || { echo -e "${RED}❌  '$cmd' not found in PATH${RST}"; exit 1; }
done

if ! docker compose version >/dev/null 2>&1; then
  echo -e "${RED}❌  'docker compose' (v2) not found. Need Docker 20.10+${RST}"
  exit 1
fi

# ── Port conflict detection ───────────────────────────────────────────────────
# Parallel arrays instead of associative array (bash 3.2 compat)
PORT_NUMS=(3000   8080      5432        9090               9091)
PORT_LBLS=("UI"  "Gateway" "PostgreSQL" "HSM gRPC primary" "HSM gRPC replica")

port_label() {
  local p="$1" i
  for i in 0 1 2 3 4; do
    [[ "${PORT_NUMS[$i]}" == "$p" ]] && echo "${PORT_LBLS[$i]}" && return
  done
  echo "unknown"
}

# Collect all conflicting PIDs into a plain space-separated string
CONFLICT_PIDS=""
conflict_found=false

for port in "${PORT_NUMS[@]}"; do
  pids=$(lsof -ti ":${port}" 2>/dev/null || true)
  if [[ -n "$pids" ]]; then
    conflict_found=true
    lbl=$(port_label "$port")
    for pid in $pids; do
      pname=$(ps -p "$pid" -o comm= 2>/dev/null || echo "unknown")
      echo -e "${YEL}⚠  Port ${BLD}${port}${RST}${YEL} (${lbl}) in use by ${BLD}${pname}${RST}${YEL} [PID ${pid}]${RST}"
      # Avoid duplicates
      case " $CONFLICT_PIDS " in
        *" $pid "*) ;;
        *) CONFLICT_PIDS="$CONFLICT_PIDS $pid" ;;
      esac
    done
  fi
done

if $conflict_found; then
  echo ""
  echo -e "${YEL}${BLD}Port conflicts detected.${RST}"
  echo -e "  ${BLD}k${RST} = kill conflicting processes and continue"
  echo -e "  ${BLD}s${RST} = skip  (try starting anyway — may fail)"
  echo -e "  ${BLD}q${RST} = quit"
  printf "  Choice [k/s/q]: "
  read -r choice
  case "${choice}" in
    k|K)
      echo ""
      for pid in $CONFLICT_PIDS; do
        pname=$(ps -p "$pid" -o comm= 2>/dev/null || echo "?")
        echo -e "  ${RED}killing PID ${pid} (${pname})${RST}"
        kill -9 "$pid" 2>/dev/null || true
      done
      sleep 1
      echo -e "  ${GRN}✓ Ports cleared${RST}"
      ;;
    s|S) echo -e "  ${YEL}Skipping port cleanup — proceeding anyway${RST}" ;;
    *)   echo "Aborted."; exit 0 ;;
  esac
  echo ""
fi

# ── TLS certs ─────────────────────────────────────────────────────────────────
if [[ ! -f certs/ca.crt ]]; then
  echo -e "${CYN}🔑  Generating dev TLS certificates…${RST}"
  mkdir -p certs
  bash scripts/create-ca.sh 2>/dev/null || {
    echo -e "${YEL}⚠  create-ca.sh not available — skipping TLS certs (plaintext mode)${RST}"
  }
fi

# ── Build ─────────────────────────────────────────────────────────────────────
echo -e "${CYN}🏗️   Building images…${RST}"
# shellcheck disable=SC2086
docker compose build --quiet ${SERVICES}

# ── Start ─────────────────────────────────────────────────────────────────────
echo -e "${CYN}🚀  Starting services…${RST}"
if $DETACH; then
  # shellcheck disable=SC2086
  docker compose up -d ${SERVICES}
  echo ""
  echo -e "${GRN}${BLD}✅  Stack is up!${RST}"
  echo ""
  echo -e "   ${BLD}gRPC Primary  →${RST}  localhost:9090"
  echo -e "   ${BLD}gRPC Replica  →${RST}  localhost:9091"
  echo -e "   ${BLD}REST Gateway  →${RST}  http://localhost:8080"
  echo -e "   ${BLD}Dashboard UI  →${RST}  ${CYN}http://localhost:3000${RST}"
  echo ""
  echo -e "   ${YEL}Logs:   ${RST}docker compose logs -f"
  echo -e "   ${YEL}Stop:   ${RST}./down.sh"
  echo -e "   ${YEL}Wipe:   ${RST}./clean.sh"
else
  # shellcheck disable=SC2086
  docker compose up ${SERVICES}
fi
