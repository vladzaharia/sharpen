create index "session_expiresAt_idx" on "session" ("expiresAt");

create index "verification_expiresAt_idx" on "verification" ("expiresAt");

create index "rateLimit_lastRequest_idx" on "rateLimit" ("lastRequest");
