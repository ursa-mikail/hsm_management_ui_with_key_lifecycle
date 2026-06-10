#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
#  clean.sh  —  Full wipe: containers + volumes + project images + port cleanup
# ═══════════════════════════════════════════════════════════════════════════════
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

RED='\033[0;31m'; YEL='\033[0;33m'; GRN='\033[0;32m'
CYN='\033[0;36m'; BLD='\033[1m';    RST='\033[0m'

echo ""
echo -e "${RED}${BLD}┌─────────────────────────────────────────────────────┐${RST}"
echo -e "${RED}${BLD}│  clean.sh  —  FULL WIPE                             │${RST}"
echo -e "${RED}${BLD}│  This destroys ALL containers, volumes, images,     │${RST}"
echo -e "${RED}${BLD}│  generated certs, and frees bound ports.            │${RST}"
echo -e "${RED}${BLD}└─────────────────────────────────────────────────────┘${RST}"
echo ""
echo -e "${YEL}${BLD}  What will be removed:${RST}"
echo -e "  • Docker containers (hsm_service, hsm_replica, hsm_postgres, hsm_gateway, hsm_ui)"
echo -e "  • Named volumes   (softhsm_tokens, pg_data)"
echo -e "  • Project images  (built by docker compose build)"
echo -e "  • ./certs/ directory"
echo -e "  • Processes on ports 3000, 8080, 5432, 9090, 9091"
echo ""

# ── Confirmation ──────────────────────────────────────────────────────────────
echo -n -e "${RED}${BLD}  Type YES to confirm full wipe: ${RST}"
read -r confirm
if [[ "$confirm" != "YES" ]]; then
  echo -e "${CYN}  Aborted — nothing was changed.${RST}"
  exit 0
fi
echo ""

# ── 1. Stop and remove containers + volumes ───────────────────────────────────
echo -e "${CYN}1/4  Removing containers and volumes…${RST}"
docker compose down --volumes --remove-orphans --timeout 10 2>/dev/null || true

# ── 2. Remove project images ──────────────────────────────────────────────────
echo -e "${CYN}2/4  Removing project Docker images…${RST}"
PROJECT_NAME=$(basename "$SCRIPT_DIR" | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9' '-')
# Images tagged by compose are named <project>-<service>
docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' \
  | grep -E "^(${PROJECT_NAME}|hsm)" \
  | awk '{print $2}' \
  | xargs -r docker rmi -f 2>/dev/null || true
echo -e "   ${GRN}done${RST}"

# ── 3. Free ports ─────────────────────────────────────────────────────────────
echo -e "${CYN}3/4  Releasing ports 3000 8080 5432 9090 9091…${RST}"
PORTS=(3000 8080 5432 9090 9091)
any_killed=false
for port in "${PORTS[@]}"; do
  pids=$(lsof -ti ":${port}" 2>/dev/null || true)
  if [[ -n "$pids" ]]; then
    for pid in $pids; do
      pname=$(ps -p "$pid" -o comm= 2>/dev/null || echo "?")
      echo -e "   ${RED}killing PID ${pid} (${pname}) on :${port}${RST}"
      kill -9 "$pid" 2>/dev/null || true
      any_killed=true
    done
  fi
done
$any_killed || echo -e "   ${GRN}no stray processes found${RST}"

# ── 4. Remove generated artefacts ────────────────────────────────────────────
echo -e "${CYN}4/4  Removing generated files…${RST}"
rm -rf certs/
echo -e "   ${GRN}certs/ removed${RST}"

# ── Done ─────────────────────────────────────────────────────────────────────
echo ""
echo -e "${GRN}${BLD}✅  Clean complete.${RST}"
echo -e "   Run ${CYN}./up.sh${RST} to start fresh."
