-- An Apple or Google identity linked from an app's sheet is not usable until the app's web view confirms it. Absence of a row here means the provider row is confirmed.
create table if not exists "account_link_pending" ("accountRowId" text not null primary key references "account" ("id") on delete cascade, "userId" text not null references "user" ("id") on delete cascade, "providerId" text not null, "sheet" text not null, "expiresAt" integer not null);

create index if not exists "account_link_pending_userId_providerId_idx" on "account_link_pending" ("userId", "providerId");

create index if not exists "account_link_pending_expiresAt_idx" on "account_link_pending" ("expiresAt");

-- One Apple or Google row per account, however two links race. Discord and credential rows are not covered.
create unique index if not exists "account_userId_social_providerId_idx" on "account" ("userId", "providerId") where "providerId" in ('apple', 'google');
