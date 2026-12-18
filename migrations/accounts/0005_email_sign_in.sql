create table if not exists "email_requests" ("id" text not null primary key, "purpose" text not null, "addressKey" text not null, "address" text, "accountId" text references "user" ("id") on delete cascade, "ipKey" text not null, "browserKey" text, "codeHash" text not null, "linkHash" text not null unique, "native" integer not null, "next" text not null, "attempts" integer not null, "createdAt" date not null, "expiresAt" date not null, "usedAt" date);

alter table "session" add column "method" text;

alter table "account_events" add column "method" text;

create index if not exists "email_requests_addressKey_createdAt_idx" on "email_requests" ("addressKey", "createdAt");

create index if not exists "email_requests_ipKey_createdAt_idx" on "email_requests" ("ipKey", "createdAt");

create index if not exists "email_requests_createdAt_idx" on "email_requests" ("createdAt");
