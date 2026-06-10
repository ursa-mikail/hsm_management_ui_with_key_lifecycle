# Key Lifecycle Management Demo (Go)

A self-contained Go demo of cryptographic key lifecycle management for ECDSA,
EdDSA (Ed25519), and RSA signing keys, with a JSON-driven state machine and
master-key-based authorization.

## Quick Start

```bash
cd keylifecycle
go run .
```

No external dependencies – standard library only.

## File Overview

| File | Purpose |
|------|---------|
| `main.go` | Demo entrypoint – runs through full lifecycle scenarios |
| `types.go` | Shared data types (KeyRecord, Event, StateMachineDef, …) |
| `keygen.go` | Key generation for ECDSA-P256, Ed25519, RSA-2048 |
| `master.go` | Master Ed25519 authorization key – sign & verify key records |
| `lifecycle.go` | LifecycleManager – verify → apply state machine → re-sign |
| `statemachine.go` | Load statemachine.json, enforce transitions |
| `statemachine.json` | **Editable** state machine definition (states + transitions) |
| `go.mod` | Module file (stdlib only) |

## Architecture

```
statemachine.json         (editable – defines allowed state transitions)
       │
       ▼
StateMachine             (loads + indexes transitions)
       │
LifecycleManager  ◄──── MasterKey (Ed25519)
       │                    │
       │  1. Verify sig      │ Signs/re-signs KeyRecord
       │  2. Apply SM rule   │
       │  3. Append history  │
       │  4. Re-sign         │
       ▼
  KeyRecord JSON  (persisted to ./keys/<id>.json)
```

## Lifecycle States (from statemachine.json)

```
generated ──(distribute)──▶ ready ──(activate)──▶ active
                                                     │    │
                                              (suspend)  (compromise)
                                                     │
                                                suspended ──(reactivate)──▶ active
                                                     │
                                              (deactivate)
                                                     │
                                                deactivated ──(archive)──▶ archived
                                                     │
                                                 (destroy)
                                                     │
                                                 destroyed  ← terminal
```

### Key Suspension

Keys can be suspended (e.g. for security audits or incident response) and then
**re-activated** if cleared. This is controlled by two transitions:

- `active` → `suspend` → `suspended`
- `suspended` → `reactivate` → `active`
- `suspended` → `deactivate` → `deactivated`  (if not cleared)
- `suspended` → `compromise` → `compromised`  (if confirmed bad)

## Authorization Model

Every state transition:

1. **Verifies the existing Ed25519 master signature** over the canonical
   (signature-stripped) JSON of the record.  Tampered records are rejected.

2. **Validates the action** against the state machine definition – invalid
   transitions (e.g. `destroy` from `generated`) are rejected.

3. **Re-signs** the updated record, producing a new signature that covers the
   new state and the appended history event.

The master key is the root of trust. In production you would load it from an
HSM or KMS rather than generating it ephemerally.

## Customising the State Machine

Edit `statemachine.json` to add/remove states or transitions without touching
Go code.  The loader validates the JSON schema at startup.

Example – add a "pre-active" state:
```json
{
  "id": "t_pre",
  "from": "ready",
  "to": "pre-active",
  "action": "stage",
  "description": "Key staged but not yet live"
}
```

## Sample Output

```
▶ Step 1 – Bootstrapping master authorization key
  Master key ID  : master-auth-key-001
  Master pub key : 4nZk8F3mQpXa7Bv2Tc...

▶ Step 3 – Generating managed keys
  ecdsa-signing-01    type=ECDSA-P256   state=generated  fp=SHA256:3f8a12e4...
  eddsa-signing-01    type=Ed25519      state=generated  fp=SHA256:7b2c90d1...
  rsa-signing-01      type=RSA-2048     state=generated  fp=SHA256:c5e01fa7...

▶ Step 4 – ECDSA key full lifecycle walk-through
  ✓ [distribute   ] generated      → ready
  ✓ [activate     ] ready          → active
  ✓ [suspend      ] active         → suspended
  ✓ [reactivate   ] suspended      → active
  ✓ [deactivate   ] active         → deactivated
  ✓ [archive      ] deactivated    → archived

▶ Step 6 – Tamper detection
  Tamper detected: authorization check failed: signature verification FAILED – record has been tampered
```
