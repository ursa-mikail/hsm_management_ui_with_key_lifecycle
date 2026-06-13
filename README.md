# HSM-as-a-Service 🔐

A production-ready **Hardware Security Module as a Service** stack with:

- **Go gRPC backend** — PKCS#11 via SoftHSM2, mTLS, policy engine, PostgreSQL audit store
- **Active/Active HA** — dual HSM nodes, automatic failover, zero-downtime key rotation
- **Data-driven key lifecycle** — visual animated flow diagram; state machine defined in JSON, hot-swappable at runtime
- **TypeScript dashboard** — key vault, crypto operations, HA cluster view, audit log, **RPC Explorer**
- **RPC Explorer** — interactive panel covering all 9 gRPC operations with field-level documentation, guided use cases, and PKCS#11 status bar
- **One-command startup** — `./up.sh` with automatic port-conflict resolution

> **SoftHSM2 does not need to be installed on your machine.** It runs inside the Docker container. The only prerequisites are Docker and `lsof`.

---

## Prerequisites

| Requirement | Notes |
|-------------|-------|
| Docker 20.10+ with Compose v2 | `docker compose version` to verify |
| `lsof` | Pre-installed on macOS and most Linux distros |
| Nothing else | SoftHSM2, Go, Node.js — all run inside containers |

---

## Quick Start

```bash
./up.sh
# open http://localhost:3000
```

That's it. `up.sh` will:
1. Check for port conflicts on 3000, 8080, 5432, 9090, 9091 and offer to resolve them
2. Build all Docker images (Go backend + SoftHSM2 + UI)
3. Initialise the SoftHSM2 token automatically inside the container
4. Start all services detached

---

## Scripts

| Script | What it does |
|--------|-------------|
| `./up.sh` | Detects port conflicts — offers to kill, skip, or quit — then `docker compose up --build -d` |
| `./up.sh --no-ui` | Backend only (gRPC + PostgreSQL + gateway) |
| `./up.sh --fg` | Foreground (logs to terminal, Ctrl-C to stop) |
| `./down.sh` | Graceful stop — **volumes preserved** |
| `./clean.sh` | Full wipe: containers + volumes + images + ports — requires typing `YES` |

---

## Architecture

```
┌─────────────────────────────────────────────┐
│           localhost:3000  (UI)              │
└──────────────────┬──────────────────────────┘
                   │ HTTP
            ┌──────▼──────┐
            │   Nginx     │ :8080  gateway + health
            └──┬───────┬──┘
         :9090 │       │ :9091
   ┌───────────▼─┐   ┌─▼───────────┐
   │ HSM Primary │◄──►│ HSM Replica │  mTLS replication
   │  SoftHSM2   │   │  SoftHSM2   │  (runs in container)
   └──────┬──────┘   └──────┬──────┘
          └────────┬─────────┘
              ┌────▼────┐
              │Postgres │ :5432  policy + audit
              └─────────┘
```

### What runs where

| Component | Where | Details |
|-----------|-------|---------|
| SoftHSM2 | Inside `hsm` / `hsm_replica` containers | Installed via `apt` in `Dockerfile.hsm`; token initialised by `scripts/init-hsm.sh` on first start |
| Go gRPC server | Inside `hsm` / `hsm_replica` containers | Built from source during `docker compose build` |
| PostgreSQL | Inside `postgres` container | Schema applied from `scripts/init.sql` on first start |
| React UI | Inside `ui` container | Built with Vite/Node during `docker compose build` |
| Nginx | Inside `gateway` container | Routes HTTP health checks; gRPC served directly on 9090/9091 |

---

## Services

| Service | Port | Description |
|---------|------|-------------|
| `hsm` | 9090 | Primary HSM gRPC node |
| `hsm_replica` | 9091 | Replica HSM gRPC node |
| `postgres` | 5432 | Policy store + audit log |
| `gateway` | 8080 | Nginx health/proxy |
| `ui` | 3000 | React dashboard |

---

## Dashboard Panels

| Panel | What it does |
|-------|-------------|
| **Key Vault** | Browse all keys with algorithm, lifecycle state, NIST level, PQ-safety badge, expiry warning |
| **Lifecycle** | Animated state-machine flow diagram; click edges to fire transitions; swap SM definition at runtime |
| **HA Cluster** | Toggle node health, trigger failover, watch key replication across primary and replica |
| **Encrypt / Sign** | Encrypt, decrypt, sign, verify, wrap, unwrap, and derive inside the browser — round-trip ledger |
| **RPC Explorer** | Interactive docs for all 9 gRPC operations (see below) |
| **Audit Log** | Chronological log of every operation, actor, and result |

---

## RPC Explorer

The **RPC Explorer** tab (sidebar → "RPC Explorer") gives you an interactive reference for every operation the service exposes.

### Features

- **RPC list** — all 9 operations grouped by category (Key Management, Cryptographic Operations, Policy & Access Control)
- **Field-level documentation** — every request and response field explained, with "What is this?" pop-ups for key concepts (key_id, IV, ciphertext, policy, handle)
- **PKCS#11 status bar** — always visible at the bottom; shows the underlying PKCS#11 function (`C_GenerateKey`, `C_EncryptInit`, etc.) and mechanism (`CKM_AES_KEY_GEN`, etc.) for the active RPC
- **Simulated responses** — click "Run" to see a realistic response shape without needing a live server
- **Guided use cases** — four end-to-end scenarios with step-by-step flows and one-click links to the relevant RPCs

### Use Cases

| Scenario | RPCs |
|----------|------|
| Encrypt database columns | CreateKey → SetPolicy → Encrypt → Decrypt → RotateKey |
| Sign JWT tokens | CreateKey → SetPolicy → Encrypt (sign) → GetKey → ListKeys |
| Zero-downtime key rotation | ListKeys → GetKey → RotateKey → SetPolicy → GetPolicy → DeleteKey |
| Audit and restrict access | ListKeys → GetPolicy → SetPolicy → GetKey → DeleteKey |

### PKCS#11 status bar

Every action in the dashboard (key creation, encrypt, rotate, etc.) updates the status bar at the bottom of the screen with:

```
PKCS#11  <RPC>  →  <C_ function call>  ·  <CKM_ mechanism>
```

Examples:

| RPC | PKCS#11 function | Mechanism |
|-----|-----------------|-----------|
| CreateKey | C_GenerateKey / C_GenerateKeyPair | CKM_AES_KEY_GEN / CKM_RSA_PKCS_KEY_PAIR_GEN |
| ListKeys | C_FindObjectsInit → C_FindObjects → C_FindObjectsFinal | CKO_SECRET_KEY / CKO_PRIVATE_KEY |
| GetKey | C_GetAttributeValue | CKA_LABEL / CKA_ID |
| DeleteKey | C_DestroyObject | (object destruction — no mechanism) |
| RotateKey | C_GenerateKey → C_DestroyObject | CKM_AES_KEY_GEN + destroy old |
| Encrypt | C_EncryptInit → C_Encrypt | CKM_AES_CBC_PAD / CKM_RSA_PKCS_OAEP |
| Decrypt | C_DecryptInit → C_Decrypt | CKM_AES_CBC_PAD / CKM_RSA_PKCS_OAEP |
| GetPolicy | C_GetAttributeValue (policy layer) | PostgreSQL-backed |
| SetPolicy | C_SetAttributeValue (policy layer) | PostgreSQL-backed |

---

## Key Lifecycle — Data-Driven State Machine

The key lifecycle is **fully defined by a JSON state machine** (`StateMachineDef`). There are no hardcoded state or action names anywhere in the UI — swap the JSON and the entire flow diagram, transition buttons, colours, and execution engine update automatically.

### Default: NIST SP 800-57

```
  generated ──distribute──► ready ──activate──► active
                                                  │  │
                                             suspend  rotate (new key)
                                                  │
                                             suspended
                                              │      │
                                        reactivate  deactivate
                                              │      │
                                            active  deactivated ──destroy──► destroyed ⊗
                                                         │
                                                       archive ──────────► archived

  active/suspended/ready ──compromise──► compromised ⊗   (emergency, terminal)
```

### Customising the State Machine

**Option 1 — Export, edit, re-import:**
1. In the Lifecycle panel, click the purple SM badge → "Download JSON"
2. Edit `statemachine.json` — add/remove states, change actions, set colours
3. Sidebar → "Import State" → select your edited file

**Option 2 — Full state snapshot round-trip:**
The HSM state export (sidebar "Export State") embeds the current `StateMachineDef`.
Import it on another machine to reproduce the exact same SM and all key states.

### State Machine JSON schema

```jsonc
{
  "version": "1.0",
  "description": "My custom lifecycle",
  "initial_state": "created",          // must match a state name
  "states": [
    {
      "name": "created",               // unique identifier (string)
      "label": "Created",              // display text
      "sublabel": "Key just created",  // tooltip description
      "color": "#a855f7",              // hex colour (auto-assigned if absent)
      "terminal": false                // true = no outgoing transitions allowed
    }
  ],
  "transitions": [
    {
      "id": "t01",                     // unique identifier
      "from": "created",               // must match a state name
      "to": "ready",                   // must match a state name
      "action": "distribute",          // button label / grpc op name
      "description": "Distribute key to nodes",
      "dangerous": false,              // true = confirm dialog + red styling
      "special": ""                    // "rotate" = create new key, deactivate old
    }
  ]
}
```

### Flow Diagram behaviour

- **Lit edges** (dashed, coloured) — transitions available from the current state; click to execute
- **Dim edges** (faint) — locked transitions from other states
- **Animated dot** — travels along the edge when a transition fires
- **Pulse ring** — current state node pulses continuously
- **Flash ring** — destination node flashes when transitioned into
- **Hover tooltip** — shows action name, description, and "Click to execute" on edges; shows sublabel and available outgoing transitions on nodes

---

## gRPC API

All 9 RPCs are documented interactively in the **RPC Explorer** tab. Quick reference:

```bash
# List all keys
grpcurl -plaintext -H 'user: admin' -d '{}' \
  localhost:9090 kms.v1.KeyManagementService/ListKeys

# Create a key
grpcurl -plaintext -H 'user: admin' -d '{}' \
  localhost:9090 kms.v1.KeyManagementService/CreateKey

# Get key metadata
grpcurl -plaintext -H 'user: admin' \
  -d '{"keyId":"<ID>"}' \
  localhost:9090 kms.v1.KeyManagementService/GetKey

# Encrypt
grpcurl -plaintext -H 'user: admin' \
  -d '{"keyId":"<ID>","plaintext":"<BASE64>"}' \
  localhost:9090 kms.v1.KeyManagementService/Encrypt

# Decrypt
grpcurl -plaintext -H 'user: admin' \
  -d '{"keyId":"<ID>","iv":"<BASE64>","ciphertext":"<BASE64>"}' \
  localhost:9090 kms.v1.KeyManagementService/Decrypt

# Rotate (zero-downtime HA)
grpcurl -plaintext -H 'user: admin' \
  -d '{"keyId":"<ID>"}' \
  localhost:9090 kms.v1.KeyManagementService/RotateKey

# Delete / destroy
grpcurl -plaintext -H 'user: admin' \
  -d '{"keyId":"<ID>"}' \
  localhost:9090 kms.v1.KeyManagementService/DeleteKey

# Get policy
grpcurl -plaintext -H 'user: admin' \
  -d '{"keyId":"<ID>"}' \
  localhost:9090 kms.v1.KeyManagementService/GetPolicy

# Set policy
grpcurl -plaintext -H 'user: admin' \
  -d '{"keyId":"<ID>","policy":{"version":"2024-01","statement":[{"effect":"Allow","principal":{"aws":"admin"},"action":["Encrypt","Decrypt"],"resource":"*"}]}}' \
  localhost:9090 kms.v1.KeyManagementService/SetPolicy
```

---

## Supported Key Algorithms (PKCS#11)

| Algorithm | Category | NIST | PQ-Safe | Mechanism |
|-----------|----------|------|---------|-----------|
| AES-256 | Symmetric | L5 | ✓ | CKM_AES_KEY_GEN |
| AES-128 | Symmetric | L3 | ✓ | CKM_AES_KEY_GEN |
| ChaCha20-Poly1305 | Symmetric | L5 | ✓ | CKM_CHACHA20_KEY_GEN |
| RSA-4096 | Sign/Enc | L5 | ✗ | CKM_RSA_PKCS_KEY_PAIR_GEN |
| RSA-3072 | Sign/Enc | L4 | ✗ | CKM_RSA_PKCS_KEY_PAIR_GEN |
| RSA-2048 | Sign/Enc | L3 | ✗ | CKM_RSA_PKCS_KEY_PAIR_GEN |
| ECDSA-P521 | Signing | L5 | ✗ | CKM_EC_KEY_PAIR_GEN |
| ECDSA-P384 | Signing | L4 | ✗ | CKM_EC_KEY_PAIR_GEN |
| ECDSA-P256 | Signing | L3 | ✗ | CKM_EC_KEY_PAIR_GEN |
| Ed25519 | Signing | L3 | ✗ | CKM_EC_EDWARDS_KEY_PAIR_GEN |
| Ed448 | Signing | L5 | ✗ | CKM_EC_EDWARDS_KEY_PAIR_GEN |
| ECDH-P256/P384 | Key Agree | L3/L4 | ✗ | CKM_EC_KEY_PAIR_GEN |
| HMAC-SHA512/384/256 | MAC | L5–L3 | ✓ | CKM_SHA*_HMAC |
| HKDF-SHA256 | KDF | L3 | ✓ | CKM_HKDF_KEY_GEN |

---

## HA Key Rotation (Zero Downtime)

```
1. Client calls RotateKey(old_key_id)
2. New key generated on primary node
3. New key synced to replica before old key touched
4. Old key moved to "deactivated" state
5. New key returned — update clients to use new ID
```

On node failure, the gateway routes to the healthy replica automatically.

---

## HSM State Export / Import

The full HSM state (keys + lifecycle history + audit log + **state machine definition**) can be exported as JSON and re-imported:

- **Export** — Sidebar → "Export State" → `hsm-state-YYYY-MM-DD.json`
- **Import** — Sidebar → "Import State" → loads keys, nodes, audit log, and SM definition

> ⚠️ The export contains key **metadata only**. Private key material never leaves the HSM.

---

## mTLS

```bash
# Generate CA + server cert (runs on your machine, outputs to certs/)
./scripts/create-ca.sh

# Per-identity client cert (CN = role used in policy)
./scripts/create-client-cert.sh admin

# Connect with client cert
grpcurl -cacert certs/ca.crt -cert certs/admin.crt -key certs/admin.key \
  localhost:9090 kms.v1.KeyManagementService/ListKeys
```

---

## Local Development (without Docker)

> Only needed if you want to run the Go server or UI outside of Docker.
> **For normal use, just run `./up.sh` — nothing below is required.**

```bash
# Go backend — requires SoftHSM2 installed locally
brew install softhsm          # macOS
# apt install softhsm2        # Debian/Ubuntu

softhsm2-util --init-token --free --label ForKMS --pin 1234 --so-pin 0000
export HSM_LIBRARY_PATH=/opt/homebrew/lib/softhsm/libsofthsm2.so  # macOS
# export HSM_LIBRARY_PATH=/usr/lib/softhsm/libsofthsm2.so         # Linux
go run ./cmd/hsmaas

# UI
cd ui && npm install && npm run dev
# → http://localhost:5173
```

---

## License

MIT
