-- Keep the request through manual account removal. Completion unlinks
-- both identities so the receipt can still confirm the outcome.
CREATE TABLE account_deletions (
    id INTEGER PRIMARY KEY,
    receipt TEXT NOT NULL UNIQUE,
    account_id TEXT UNIQUE,
    discord_id TEXT,
    requested_at INTEGER NOT NULL,
    fulfilled_at INTEGER,
    CHECK (
        (fulfilled_at IS NULL AND account_id IS NOT NULL AND discord_id IS NOT NULL) OR
        (fulfilled_at IS NOT NULL AND account_id IS NULL AND discord_id IS NULL)
    )
);

CREATE INDEX pending_deletions ON account_deletions (requested_at, id)
    WHERE fulfilled_at IS NULL;
