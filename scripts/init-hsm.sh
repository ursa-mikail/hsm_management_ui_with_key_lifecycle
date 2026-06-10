#!/bin/bash
set -e

TOKEN_DIR=/var/lib/softhsm/tokens
LABEL="${HSM_SLOT_LABEL:-ForKMS}"
PIN="${HSM_PIN:-1234}"
SO_PIN="${HSM_SO_PIN:-0000}"
ADDR="${HSMAAS_GRPC_ADDR:-:9090}"

echo "══════════════════════════════════════════"
echo " HSM-as-a-Service entrypoint"
echo " Token:   $LABEL"
echo " Address: $ADDR"
echo "══════════════════════════════════════════"

# Initialise token only if not already present
if softhsm2-util --show-slots 2>/dev/null | grep -q "\"${LABEL}\""; then
    echo "✓ Token '${LABEL}' already initialised"
else
    echo "→ Initialising SoftHSM2 token '${LABEL}'..."
    softhsm2-util --init-token --free \
        --label "$LABEL" \
        --pin   "$PIN"   \
        --so-pin "$SO_PIN"
    echo "✓ Token initialised"
fi

echo "→ Starting hsmaas gRPC server on ${ADDR}"
exec /bin/hsmaas "$@"
