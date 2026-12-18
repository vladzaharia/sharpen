-- The reporter owns the receipt. Closing a report clears its free text.
CREATE TABLE content_reports (
    id TEXT NOT NULL PRIMARY KEY,
    reporter_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    submission TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('user', 'content')),
    subject TEXT,
    context TEXT,
    details TEXT,
    submitted_at INTEGER NOT NULL,
    resolved_at INTEGER,
    resolved_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
    outcome TEXT CHECK (outcome IN ('action', 'no-violation', 'duplicate')),
    UNIQUE (reporter_id, submission),
    CHECK (
        (resolved_at IS NULL AND resolved_by IS NULL AND outcome IS NULL
         AND subject IS NOT NULL AND context IS NOT NULL AND details IS NOT NULL) OR
        (resolved_at IS NOT NULL AND outcome IS NOT NULL
         AND subject IS NULL AND context IS NULL AND details IS NULL)
    )
);

CREATE INDEX reporter_history ON content_reports (reporter_id, submitted_at);
CREATE INDEX unresolved_reports ON content_reports (submitted_at, id)
    WHERE resolved_at IS NULL;
CREATE INDEX report_reviewer ON content_reports (resolved_by);
