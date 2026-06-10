#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
#  down.sh  —  Gracefully stop the HSM-as-a-Service stack (volumes preserved)
# ═══════════════════════════════════════════════════════════════════════════════
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

GRN='\033[0;32m'; CYN='\033[0;36m'; RST='\033[0m'; BLD='\033[1m'

echo ""
echo -e "${CYN}${BLD}⏹   Stopping HSM-as-a-Service stack…${RST}"
echo ""

if ! docker compose ps --quiet 2>/dev/null | grep -q .; then
  echo -e "${GRN}✓  No running containers found.${RST}"
  exit 0
fi

docker compose down --timeout 15

echo ""
echo -e "${GRN}${BLD}✅  All services stopped.${RST}"
echo -e "   Volumes and data are preserved."
echo ""
echo -e "   ${CYN}Restart:${RST}  ./up.sh"
echo -e "   ${CYN}Wipe:   ${RST}  ./clean.sh"
