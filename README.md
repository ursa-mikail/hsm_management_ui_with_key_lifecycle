# HSM-as-a-Service 🔐

A production-ready **Hardware Security Module as a Service** stack with:

- **Go gRPC backend** — PKCS#11 HSM via SoftHSM2, mTLS, policy engine, full key lifecycle
- **Active/Active HA** — dual HSM nodes, automatic failover, zero-downtime key rotation
- **TypeScript dashboard** — visual key lifecycle state machine, PKCS#11 crypto ops, audit log
- **One-command startup** — `./up.sh` with automatic port-conflict resolution

---

## Quick Start

```bash
git clone <repo>
cd hsm-as-a-service
./up.sh
```

Open **http://localhost:3000**

---

## Prerequisites & FAQ

### Do I need to `brew install softhsm`?

**No.** SoftHSM2 runs entirely inside the `hsm` and `hsm_replica` Docker containers. The only things you need on your host machine are:

| Dependency | Version | Why |
|-----------|---------|-----|
| Docker (with Compose v2) | 20.10+ | Runs all services |
| `lsof` | any | Port-conflict detection in `up.sh` |

`brew install softhsm` is only needed if you want to run the Go server _directly on your Mac_ (outside Docker), e.g. for local development without Docker.

### What is "mTLS replication" on the HA diagram?

The label is aspirational — it describes the **intended production pattern**, not what this demo implements.

**This demo:** Both HSM containers share a single Docker volume (`softhsm_tokens:/var/lib/softhsm/tokens`). When the primary writes a new key object, the SoftHSM2 token file on that shared volume is updated, and the replica reads it immediately — no replication protocol needed.

**Production HSM HA (Thales, AWS CloudHSM, etc.):** Key material is replicated over a dedicated encrypted channel where both peers present X.509 certificates (mutual TLS = mTLS). This prevents a rogue node from injecting key objects. The `scripts/create-ca.sh` and `scripts/create-client-cert.sh` in this repo generate the CA + leaf certs required to enable mTLS on the gRPC server — see `TLSServerOption` in `hsmaas/server.go`.

To enable mTLS in this stack:
```bash
./scripts/create-ca.sh
./scripts/create-client-cert.sh
# Then set in docker-compose.yml env:
# HSMAAS_TLS_CERT_FILE: /app/certs/server.crt
# HSMAAS_TLS_KEY_FILE:  /app/certs/server.key
# HSMAAS_TLS_CA_FILE:   /app/certs/ca.crt
```

---


## Scripts

| Script | What it does |
|--------|-------------|
| `./up.sh` | Detect port conflicts → offer to kill → `docker compose up --build -d` |
| `./up.sh --no-ui` | Backend only (gRPC + PostgreSQL + gateway, no UI container) |
| `./up.sh --fg` | Foreground mode (logs to terminal) |
| `./down.sh` | Graceful stop — **volumes are preserved** |
| `./clean.sh` | Full wipe: containers + volumes + images + ports (requires typing `YES`) |

---

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    localhost:3000                        │
│                  TypeScript Dashboard                    │
└────────────────────────┬────────────────────────────────┘
                         │ HTTP
                    ┌────▼─────┐
                    │  Nginx   │  :8080  REST Gateway / gRPC-Web proxy
                    └──┬────┬──┘
               ┌───────┘    └───────┐
        :9090  │                    │  :9091
    ┌──────────▼──┐          ┌──────▼──────────┐
    │ HSM Primary │◄─────────►│  HSM Replica   │
    │  SoftHSM2   │  mTLS     │   SoftHSM2     │
    │  gRPC API   │  sync     │   gRPC API     │
    └──────┬──────┘          └──────┬──────────┘
           │                        │
           └──────────┬─────────────┘
                 ┌────▼─────┐
                 │PostgreSQL│  :5432  Policy + audit store
                 └──────────┘
```

---

## Services

| Service | Port | Description |
|---------|------|-------------|
| `hsm` | 9090 | Primary HSM gRPC node (SoftHSM2) |
| `hsm_replica` | 9091 | Replica HSM gRPC node |
| `postgres` | 5432 | Policy store + audit log |
| `gateway` | 8080 | Nginx REST/gRPC proxy with HA failover |
| `ui` | 3000 | TypeScript React dashboard |

---

## gRPC API

All RPCs are defined in `proto/kms/v1/kms.proto`.

```bash
# List all services
grpcurl -plaintext localhost:9090 list

# Create a key
grpcurl -plaintext -H 'user: admin' -d '{}' \
  localhost:9090 kms.v1.KeyManagementService/CreateKey

# Set policy on key
grpcurl -plaintext -H 'user: admin' \
  -d '{"keyId":"<KEY_ID>","policy":{"version":"2024-07-29","statement":[{"effect":"Allow","principal":{"aws":"*"},"action":["kms:Encrypt","kms:Decrypt","kms:DescribeKey","kms:RotateKey","kms:DeleteKey","kms:GetKeyPolicy","kms:PutKeyPolicy"],"resource":"*"}]}}' \
  localhost:9090 kms.v1.KeyManagementService/SetPolicy

# Encrypt data
grpcurl -plaintext -H 'user: admin' \
  -d '{"keyId":"<KEY_ID>","plaintext":"<BASE64>"}' \
  localhost:9090 kms.v1.KeyManagementService/Encrypt

# Decrypt data
grpcurl -plaintext -H 'user: admin' \
  -d '{"keyId":"<KEY_ID>","iv":"<BASE64-IV>","ciphertext":"<BASE64-CT>"}' \
  localhost:9090 kms.v1.KeyManagementService/Decrypt

# Rotate a key (zero-downtime HA)
grpcurl -plaintext -H 'user: admin' \
  -d '{"keyId":"<KEY_ID>"}' \
  localhost:9090 kms.v1.KeyManagementService/RotateKey

# Delete a key
grpcurl -plaintext -H 'user: admin' \
  -d '{"keyId":"<KEY_ID>"}' \
  localhost:9090 kms.v1.KeyManagementService/DeleteKey
```

---

## Key Lifecycle State Machine

Based on **NIST SP 800-57 Part 1**.

```
  ┌─────────────┐
  │  generated  │ ◄─── Key created on HSM
  └──────┬──────┘
         │ distribute
  ┌──────▼──────┐
  │    ready    │ ◄─── Distributed & synced to HA replica
  └──────┬──────┘
         │ activate
  ┌──────▼──────┐     suspend    ┌─────────────┐
  │   active    │ ─────────────► │  suspended  │
  │             │ ◄────────────  │             │
  └──────┬──────┘   reactivate   └──────┬──────┘
         │                              │ deactivate
         │ deactivate                   │
  ┌──────▼──────────────────────────────▼──┐
  │              deactivated               │
  └──────┬─────────────────────────┬───────┘
         │ destroy                 │ archive
  ┌──────▼──────┐          ┌───────▼──────┐
  │  destroyed  │          │   archived   │
  │  (terminal) │          │              │
  └─────────────┘          └──────────────┘

  From active/suspended/ready → compromised (terminal, emergency)
```

---

## Supported Key Types (PKCS#11)

| Algorithm | Category | NIST Level | PQ-Safe | Mechanism |
|-----------|----------|------------|---------|-----------|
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
| ECDH-P256 | Key Agree | L3 | ✗ | CKM_EC_KEY_PAIR_GEN |
| ECDH-P384 | Key Agree | L4 | ✗ | CKM_EC_KEY_PAIR_GEN |
| HMAC-SHA512 | MAC | L5 | ✓ | CKM_SHA512_HMAC |
| HMAC-SHA384 | MAC | L4 | ✓ | CKM_SHA384_HMAC |
| HMAC-SHA256 | MAC | L3 | ✓ | CKM_SHA256_HMAC |
| HKDF-SHA256 | KDF | L3 | ✓ | CKM_HKDF_KEY_GEN |

---

## mTLS Setup

```bash
# Create CA + server cert
./scripts/create-ca.sh

# Create client cert (CN = role used in policy)
./scripts/create-client-cert.sh admin
./scripts/create-client-cert.sh alice

# Start server with mTLS
export HSMAAS_TLS_CERT_FILE=certs/server.crt
export HSMAAS_TLS_KEY_FILE=certs/server.key
export HSMAAS_TLS_CLIENT_CA_FILE=certs/ca.crt

# Connect with client cert
grpcurl -cacert certs/ca.crt -cert certs/admin.crt -key certs/admin.key \
  localhost:9090 kms.v1.KeyManagementService/ListKeys
```

---

## HSM State Export / Import

The dashboard supports exporting the full HSM state (keys + metadata + audit log) as JSON:

- **Export**: Sidebar → "Export State" → saves `hsm-state-YYYY-MM-DD.json`
- **Import**: Sidebar → "Import State" → loads a previously exported snapshot

> ⚠️ The JSON export contains key **metadata only** (IDs, lifecycle state, policies). Private key material never leaves the HSM.

---

## HA Key Rotation (Zero Downtime)

```
1. Client calls RotateKey(old_key_id)
2. HSM generates new_key on primary node
3. new_key synced to replica before old_key deleted
4. RotateKey returns new_key_id
5. Update SetPolicy on new_key
6. Clients switch to new_key_id
7. old_key deactivated → destroyed
```

Upon node failure, the gateway automatically routes to the healthy replica.

---

## Development

```bash
# Run Go server locally (needs SoftHSM2 installed)
brew install softhsm
softhsm2-util --init-token --free --label ForKMS --pin 1234 --so-pin 0000
export HSM_LIBRARY_PATH=/opt/homebrew/lib/softhsm/libsofthsm2.so
go run ./cmd/hsmaas

# Run UI locally
cd ui && npm install && npm run dev
```

---

## License

MIT — see [LICENSE](LICENSE)

## Acknowledgements

- [miekg/pkcs11](https://github.com/miekg/pkcs11) — PKCS#11 Go bindings
- [gRPC-Go](https://github.com/grpc/grpc-go)
- [SoftHSM2](https://github.com/opendnssec/SoftHSMv2) — software HSM for development
