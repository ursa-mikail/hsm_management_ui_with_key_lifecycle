-- HSM-as-a-Service schema
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS policies (
    key_id  TEXT    NOT NULL,
    role    TEXT    NOT NULL DEFAULT '',
    policy  JSONB   NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (key_id, role)
);

-- Key lifecycle metadata (augments HSM key with lifecycle state)
CREATE TABLE IF NOT EXISTS key_metadata (
    key_id          TEXT        PRIMARY KEY,
    key_type        TEXT        NOT NULL DEFAULT 'AES-128',
    label           TEXT,
    lifecycle_state TEXT        NOT NULL DEFAULT 'generated',
    algorithm       TEXT,
    key_size        INT,
    curve           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at      TIMESTAMPTZ,
    rotated_from    TEXT,
    description     TEXT,
    tags            JSONB
);

-- Lifecycle event log (audit trail)
CREATE TABLE IF NOT EXISTS lifecycle_events (
    id          BIGSERIAL   PRIMARY KEY,
    key_id      TEXT        NOT NULL,
    from_state  TEXT        NOT NULL,
    to_state    TEXT        NOT NULL,
    action      TEXT        NOT NULL,
    actor       TEXT,
    reason      TEXT,
    metadata    JSONB,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lifecycle_events_key_id ON lifecycle_events(key_id);
CREATE INDEX IF NOT EXISTS idx_lifecycle_events_created_at ON lifecycle_events(created_at);

-- Audit log (all operations)
CREATE TABLE IF NOT EXISTS audit_log (
    id          BIGSERIAL   PRIMARY KEY,
    key_id      TEXT,
    operation   TEXT        NOT NULL,
    actor       TEXT,
    result      TEXT,
    error_msg   TEXT,
    metadata    JSONB,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_log_key_id ON audit_log(key_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log(created_at);

-- HA node registry
CREATE TABLE IF NOT EXISTS ha_nodes (
    node_id     TEXT        PRIMARY KEY,
    address     TEXT        NOT NULL,
    role        TEXT        NOT NULL DEFAULT 'primary',   -- primary | replica
    status      TEXT        NOT NULL DEFAULT 'unknown',   -- healthy | degraded | offline
    last_seen   TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO ha_nodes (node_id, address, role, status) VALUES
    ('node-primary', 'hsm:9090',     'primary', 'unknown'),
    ('node-replica', 'hsm_replica:9091', 'replica', 'unknown')
ON CONFLICT DO NOTHING;
