create table if not exists "account_events" ("id" text not null primary key, "accountId" text not null references "user" ("id") on delete cascade, "actorAccountId" text not null, "kind" text not null, "guildId" text, "createdAt" date not null);

create index if not exists "account_events_accountId_createdAt_idx" on "account_events" ("accountId", "createdAt");
