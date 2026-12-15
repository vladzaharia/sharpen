create index if not exists "session_expiresAt_idx" on "session" ("expiresAt");

create index if not exists "verification_expiresAt_idx" on "verification" ("expiresAt");

create index if not exists "rateLimit_lastRequest_idx" on "rateLimit" ("lastRequest");
