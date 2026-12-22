-- The /48 an IPv6 ask came from, keyed like "ipKey". Null for IPv4 and for asks made before this.
alter table "email_requests" add column "siteKey" text;
create index if not exists "email_requests_siteKey_createdAt_idx" on "email_requests" ("siteKey", "createdAt");

-- When the person last signed out everywhere. An app sign-in approved before it cannot be finished.
alter table "user" add column "signedOutAt" date;
