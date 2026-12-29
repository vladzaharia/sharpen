import { HOLLOW_CATALOG, INITIAL_HOLLOWS } from "../hollows";
import { Profiles } from "../profiles";

export type Migration = { name: string; run(sql: SqlStorage): void };

/** Today's constructor schema SQL, moved unchanged. Idempotent, so fresh and existing objects end identical. */
function baseline(sql: SqlStorage) {
  sql.exec(`
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, config TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reservations (
        session_id TEXT NOT NULL, slot INTEGER NOT NULL CHECK (slot >= 0 AND slot < 20),
        user_id TEXT NOT NULL, hollow_id TEXT NOT NULL, completed_at INTEGER,
        PRIMARY KEY (session_id, slot), UNIQUE (session_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS hollows (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0 CHECK (uses >= 0));
      CREATE TABLE IF NOT EXISTS requests (user_id TEXT, hollow_id TEXT, note TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, hollow_id));
      CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS session_series(id TEXT PRIMARY KEY, template TEXT NOT NULL, cursor TEXT NOT NULL, generated INTEGER NOT NULL, wake_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, session_id TEXT NOT NULL, user_id TEXT NOT NULL, hollow_id TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS usage_log (id TEXT PRIMARY KEY, hollow_id TEXT NOT NULL, uses INTEGER NOT NULL, actor_id TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ring_history (hollow_id TEXT, generation INTEGER, ring_uses INTEGER, cycles_used INTEGER, cycle_capacity INTEGER, installed_at INTEGER, replaced_at INTEGER, actor_id TEXT, PRIMARY KEY(hollow_id, generation));
      CREATE TABLE IF NOT EXISTS ring_adjustments (id TEXT PRIMARY KEY, hollow_id TEXT NOT NULL, generation INTEGER NOT NULL, remaining INTEGER NOT NULL, actor_id TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS mutations (id TEXT PRIMARY KEY, result TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS equipment_jobs (id TEXT PRIMARY KEY, pool_id TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, reply_id TEXT, next_attempt INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS replies (id TEXT PRIMARY KEY, application_id TEXT NOT NULL, token TEXT, response TEXT NOT NULL, expires_at INTEGER NOT NULL, next_attempt INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS posts (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT, original TEXT,
        expires_at INTEGER NOT NULL, publish_at INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
        published_revision INTEGER NOT NULL DEFAULT -1, published_phase TEXT NOT NULL DEFAULT '',
        next_attempt INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, pin INTEGER NOT NULL DEFAULT 0
      );
    `);
  sql.exec(
    "CREATE TABLE IF NOT EXISTS pending_completions(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, session_id TEXT NOT NULL, slot INTEGER NOT NULL, hollow_id TEXT NOT NULL, cycles INTEGER NOT NULL, pairs INTEGER NOT NULL, note TEXT NOT NULL, expires_at INTEGER NOT NULL)",
  );
  if (
    !sql
      .exec<{ name: string }>("PRAGMA table_info(pending_completions)")
      .toArray()
      .some((c) => c.name === "equipment_epoch")
  )
    sql.exec(
      "ALTER TABLE pending_completions ADD COLUMN equipment_epoch INTEGER NOT NULL DEFAULT 0",
    );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS notices (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, message TEXT NOT NULL, next_attempt INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)",
  );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS pending_bookings (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, session_id TEXT NOT NULL, hollow_id TEXT NOT NULL, current_confirmation TEXT, expires_at INTEGER NOT NULL)",
  );
  const profileReservationColumns = sql
    .exec<{ name: string }>("PRAGMA table_info(reservations)")
    .toArray()
    .map((c) => c.name);
  if (!profileReservationColumns.includes("hollow_change"))
    sql.exec(
      "ALTER TABLE reservations ADD COLUMN hollow_change INTEGER NOT NULL DEFAULT 0",
    );
  const columns = sql
    .exec<{ name: string }>("PRAGMA table_info(hollows)")
    .toArray()
    .map((c) => c.name);
  for (const [name, definition] of [
    ["ring_uses", "INTEGER NOT NULL DEFAULT 0"],
    ["cycles_used", "INTEGER NOT NULL DEFAULT 0"],
    ["cycle_capacity", "INTEGER NOT NULL DEFAULT 320"],
    ["generation", "INTEGER NOT NULL DEFAULT 1"],
    ["installed_at", "INTEGER NOT NULL DEFAULT 0"],
  ]) {
    if (!columns.includes(name ?? ""))
      sql.exec(`ALTER TABLE hollows ADD COLUMN ${name} ${definition}`);
  }
  const usageColumns = sql
    .exec<{ name: string }>("PRAGMA table_info(usage_log)")
    .toArray()
    .map((c) => c.name);
  for (const [name, definition] of [
    ["cycles", "INTEGER NOT NULL DEFAULT 0"],
    ["generation", "INTEGER NOT NULL DEFAULT 1"],
  ]) {
    if (!usageColumns.includes(name ?? ""))
      sql.exec(`ALTER TABLE usage_log ADD COLUMN ${name} ${definition}`);
  }
  sql.exec(
    "CREATE TABLE IF NOT EXISTS label_routes (code TEXT PRIMARY KEY, guild_id TEXT NOT NULL, label_id TEXT NOT NULL UNIQUE)",
  );
  const reservationColumns = sql
    .exec<{ name: string }>("PRAGMA table_info(reservations)")
    .toArray()
    .map((column) => column.name);
  for (const [name, definition] of [
    ["actual_hollow_id", "TEXT"],
    ["actual_pairs", "INTEGER"],
    ["actual_cycles_per_blade", "INTEGER"],
    ["confirmed_by", "TEXT"],
    ["confirmation_note", "TEXT NOT NULL DEFAULT ''"],
    ["outcome", "TEXT"],
    ["prior_hollow", "TEXT"],
    ["prior_known", "INTEGER NOT NULL DEFAULT 0"],
  ])
    if (!reservationColumns.includes(name ?? ""))
      sql.exec(`ALTER TABLE reservations ADD COLUMN ${name} ${definition}`);
  if (
    !sql
      .exec<{ name: string }>("PRAGMA table_info(replies)")
      .toArray()
      .some((column) => column.name === "in_place")
  )
    sql.exec(
      "ALTER TABLE replies ADD COLUMN in_place INTEGER NOT NULL DEFAULT 0",
    );
  if (
    !sql
      .exec<{ name: string }>("PRAGMA table_info(posts)")
      .toArray()
      .some((column) => column.name === "last_error")
  )
    sql.exec("ALTER TABLE posts ADD COLUMN last_error TEXT");
}

/** Data steps the constructor always ran on every start: catalog rows, profile backfill, outcome backfill. Idempotent; runs after the migrations. */
export function seedOnStart(sql: SqlStorage) {
  for (const hollow of HOLLOW_CATALOG)
    sql.exec(
      "INSERT OR IGNORE INTO hollows (id, enabled) VALUES (?, ?)",
      hollow.id,
      Number(INITIAL_HOLLOWS.includes(hollow.id)),
    );
  new Profiles(sql).initialize();
  sql.exec(
    "UPDATE reservations SET actual_hollow_id = hollow_id, actual_pairs = 1, outcome = 'sharpened' WHERE completed_at IS NOT NULL AND outcome IS NULL",
  );
}

/** Post columns for module posts; the defaults keep every existing row and the old INSERT valid. */
function posts(sql: SqlStorage) {
  const have = sql
    .exec<{ name: string }>("PRAGMA table_info(posts)")
    .toArray()
    .map((column) => column.name);
  for (const [name, definition] of [
    ["module", "TEXT NOT NULL DEFAULT 'sharpening'"],
    ["subject", "TEXT"],
    ["generation", "INTEGER NOT NULL DEFAULT 0"],
    ["repost", "INTEGER NOT NULL DEFAULT 0"],
  ])
    if (!have.includes(name ?? ""))
      sql.exec(`ALTER TABLE posts ADD COLUMN ${name} ${definition}`);
  sql.exec("CREATE INDEX IF NOT EXISTS posts_subject ON posts(subject)");
}

/** Adds each column the table lacks; true when any was added. */
function addColumns(
  sql: SqlStorage,
  table: string,
  columns: [name: string, definition: string][],
) {
  const have = sql
    .exec<{ name: string }>(`PRAGMA table_info(${table})`)
    .toArray()
    .map((column) => column.name);
  let added = false;
  for (const [name, definition] of columns)
    if (!have.includes(name)) {
      sql.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
      added = true;
    }
  return added;
}

/**
 * People origin and merge columns, team channel, archive and logo columns, and
 * team roles. teams.role_id stays populated and is no longer written, so the
 * previous Worker version still finds the role it expects.
 */
function peopleTeams(sql: SqlStorage) {
  new Profiles(sql).createTables();
  addColumns(sql, "people", [
    [
      "origin",
      "TEXT NOT NULL DEFAULT 'discord' CHECK (origin IN ('discord','league','manual','guest'))",
    ],
    ["created_at", "INTEGER NOT NULL DEFAULT 0"],
    ["merged_into", "TEXT REFERENCES people(id)"],
    ["merged_at", "INTEGER"],
  ]);
  sql.exec(
    "UPDATE people SET created_at = COALESCE((SELECT registered_at FROM profiles WHERE person_id = people.id), 0) WHERE created_at = 0",
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS people_name ON people(name COLLATE NOCASE)",
  );
  addColumns(sql, "profiles", [
    [
      "reminders",
      "TEXT NOT NULL DEFAULT 'all' CHECK (reminders IN ('all','gameday','essentials'))",
    ],
  ]);
  addColumns(sql, "teams", [
    ["channel_id", "TEXT"],
    ["channel_confirmed_by", "TEXT"],
    ["channel_confirmed_at", "INTEGER"],
    ["channel_conflict", "TEXT"],
    ["archived_at", "INTEGER"],
    ["upload_image", "TEXT"],
    ["league_image", "TEXT"],
  ]);
  // Existing logos are uploads; a rerun must not overwrite a later choice.
  if (
    addColumns(sql, "teams", [
      [
        "logo_source",
        "TEXT NOT NULL DEFAULT 'league' CHECK (logo_source IN ('upload','league'))",
      ],
    ])
  )
    sql.exec(
      "UPDATE teams SET logo_source = 'upload' WHERE logo_emoji_id IS NOT NULL",
    );
  sql.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS teams_channel ON teams(channel_id) WHERE channel_id IS NOT NULL",
  );
  sql.exec(`
    CREATE TABLE IF NOT EXISTS logo_images (
      hash TEXT PRIMARY KEY, bytes BLOB NOT NULL, content_type TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS team_roles (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      role_id TEXT NOT NULL,
      confirmed_by TEXT NOT NULL, confirmed_at INTEGER NOT NULL,
      conflict TEXT,
      PRIMARY KEY (team_id, role_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS team_roles_role ON team_roles(role_id);
    INSERT OR IGNORE INTO team_roles SELECT id, role_id, 'migration', 0, NULL FROM teams WHERE role_id IS NOT NULL;
  `);
}

/** Notices carry their module; dm_channels caches DM channels and records blocked recipients. The old Worker's notice inserts name their columns, so they keep working. */
function notices(sql: SqlStorage) {
  addColumns(sql, "notices", [
    ["module", "TEXT NOT NULL DEFAULT 'sharpening'"],
  ]);
  sql.exec(
    "CREATE TABLE IF NOT EXISTS dm_channels (user_id TEXT PRIMARY KEY, channel_id TEXT, blocked_at INTEGER, checked_at INTEGER NOT NULL)",
  );
}

/** Sharpening offers (design 3.2, 8.10): core, because the reservation and cancellation paths write it. */
function offers(sql: SqlStorage) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS sharpen_offers (
      session_id TEXT NOT NULL, user_id TEXT NOT NULL,
      team_id TEXT NOT NULL, game_id TEXT NOT NULL,
      score REAL NOT NULL,
      via TEXT NOT NULL CHECK (via IN ('confirmation','dm')),
      shown_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      outcome TEXT CHECK (outcome IN ('reserved','declined','expired','withdrawn')),
      decided_at INTEGER,
      PRIMARY KEY (session_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS sharpen_offers_open ON sharpen_offers(session_id) WHERE outcome IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS sharpen_offers_game ON sharpen_offers(game_id, user_id)
      WHERE outcome IS NULL OR outcome IN ('reserved','declined','expired');
  `);
}

/** Where an offer DM was delivered, and the token of the private confirmation that showed one, so each can be edited when the offer ends. */
function offerMessages(sql: SqlStorage) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS offer_messages (
      session_id TEXT NOT NULL, user_id TEXT NOT NULL,
      channel_id TEXT NOT NULL, message_id TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      edited_at INTEGER,
      PRIMARY KEY (session_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS offer_tokens (
      session_id TEXT NOT NULL, user_id TEXT NOT NULL,
      application_id TEXT NOT NULL, token TEXT NOT NULL,
      issued_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      edited_at INTEGER,
      PRIMARY KEY (session_id, user_id)
    );
  `);
}

/** Tour progress per person per tour (settings design 7.2): core, because every module's tours write it. */
function tourProgress(sql: SqlStorage) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS tour_progress (
      discord_id TEXT NOT NULL, tour_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('started','dismissed','done')),
      step INTEGER NOT NULL DEFAULT 0 CHECK (step >= 0),
      version INTEGER NOT NULL CHECK (version >= 1),
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (discord_id, tour_id)
    );
  `);
}

/** The server directory (settings design 8.2): rows only in the `member-directory` singleton, empty in every guild object. Counts and flags, never a member. */
function platformDirectory(sql: SqlStorage) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS platform_servers (
      guild_id TEXT PRIMARY KEY, name TEXT, icon TEXT,
      installed_at INTEGER NOT NULL, removed_at INTEGER,
      suspended_at INTEGER, suspended_by TEXT,
      last_seen_gen INTEGER, last_activity_at INTEGER,
      summary TEXT, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS platform_sync (gen INTEGER PRIMARY KEY, started_at INTEGER NOT NULL, finished_at INTEGER);
    CREATE TABLE IF NOT EXISTS platform_audit (
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, operator_id TEXT NOT NULL,
      action TEXT NOT NULL, guild_id TEXT NOT NULL, detail TEXT
    );
  `);
}

/** A message sent to a channel its post had already left, waiting to be deleted; and the channel a post's first message is being sent to. */
function postStrays(sql: SqlStorage) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS post_strays (
      message_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, post_id TEXT NOT NULL,
      next_attempt INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0
    );
  `);
  addColumns(sql, "posts", [["send_channel", "TEXT"]]);
}

/** Module switches have their own audit table, so every server records them; earlier rows move over from the team audit. */
function moduleAudit(sql: SqlStorage) {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS module_audit (id INTEGER PRIMARY KEY, subject TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL, actor_id TEXT NOT NULL, at INTEGER NOT NULL)",
  );
  if (
    sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'team_audit'").toArray()
      .length
  )
    sql.exec(
      "INSERT INTO module_audit (subject, before, after, actor_id, at) SELECT subject, COALESCE(before, ''), COALESCE(after, ''), actor_id, at FROM team_audit WHERE subject LIKE 'module:%' ORDER BY id",
    );
}

export const CORE_MIGRATIONS: Migration[] = [
  { name: "core-0000-baseline", run: baseline },
  { name: "core-0001-posts", run: posts },
  { name: "core-0002-people-teams", run: peopleTeams },
  { name: "core-0003-notices", run: notices },
  { name: "core-0004-offers", run: offers },
  { name: "core-0005-offer-messages", run: offerMessages },
  { name: "core-0006-tour-progress", run: tourProgress },
  { name: "core-0007-platform-directory", run: platformDirectory },
  { name: "core-0008-post-strays", run: postStrays },
  { name: "core-0009-module-audit", run: moduleAudit },
  {
    name: "core-0010-usage-pool",
    run: (sql) => addColumns(sql, "usage_log", [["pool_id", "TEXT"]]),
  },
  {
    // Platform policy is local to the server, even when Teams is unavailable.
    name: "core-0011-server-hone",
    run(sql) {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS server_hone (
          id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL CHECK (enabled IN (0,1))
        );
      `);
    },
  },
  {
    name: "core-0012-team-jerseys",
    run: (sql) => addColumns(sql, "teams", [["jerseys", "TEXT"]]),
  },
  {
    // The outcome DMs that left (or are leaving), so an undo can rewrite them.
    name: "core-0013-undo-settled",
    run(sql) {
      sql.exec(
        "CREATE TABLE IF NOT EXISTS settled_notices (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, user_id TEXT NOT NULL, sending_at INTEGER NOT NULL, channel_id TEXT, message_id TEXT, undone TEXT)",
      );
    },
  },
  {
    // Walk-ins of a session: waiting, or settled there. The columns a settled pair fills are those of `reservations`.
    name: "core-0014-walk-ins",
    run(sql) {
      sql.exec(
        "CREATE TABLE IF NOT EXISTS walkins (session_id TEXT NOT NULL, user_id TEXT NOT NULL, hollow_id TEXT NOT NULL, added_by TEXT NOT NULL, added_at INTEGER NOT NULL, prior_note TEXT NOT NULL DEFAULT '', completed_at INTEGER, actual_hollow_id TEXT, actual_pairs INTEGER, actual_cycles_per_blade INTEGER, confirmed_by TEXT, confirmation_note TEXT NOT NULL DEFAULT '', outcome TEXT, prior_hollow TEXT, prior_known INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (session_id, user_id))",
      );
      addColumns(sql, "pending_completions", [["player_id", "TEXT"]]);
    },
  },
  {
    // A table of its own: `mutations` keeps its two-column insert.
    name: "core-0015-receipt-ages",
    run(sql) {
      sql.exec(
        "CREATE TABLE IF NOT EXISTS mutation_ages (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL)",
      );
    },
  },
  {
    // A corrected pair keeps the time its work was first recorded.
    name: "core-0016-first-completed",
    run: (sql) =>
      addColumns(sql, "reservations", [["first_completed_at", "INTEGER"]]),
  },
  {
    // The drawing that goes with a post's message, and the drawings kept.
    name: "core-0017-post-pictures",
    run: (sql) => {
      addColumns(sql, "posts", [
        ["picture_key", "TEXT"],
        ["attachment_id", "TEXT"],
      ]);
      sql.exec(
        "CREATE TABLE IF NOT EXISTS pictures (key TEXT PRIMARY KEY, bytes BLOB NOT NULL, used_at INTEGER NOT NULL)",
      );
    },
  },
  {
    // How a queued message arrives (one queued before this goes out as it did), and the refused forms kept for their writers.
    name: "core-0018-rings-and-held-forms",
    run: (sql) => {
      addColumns(sql, "notices", [
        ["ring", "TEXT NOT NULL DEFAULT 'dm.night'"],
        ["starts_at", "INTEGER"],
      ]);
      sql.exec(
        `CREATE TABLE IF NOT EXISTS held_forms (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL, form TEXT NOT NULL,
          "values" TEXT NOT NULL, until INTEGER NOT NULL
        )`,
      );
    },
  },
  {
    // A deleted post comes back once, and an edit that would change nothing is not sent.
    name: "core-0019-settled-posts",
    run: (sql) =>
      addColumns(sql, "posts", [
        ["edited_at", "INTEGER"],
        ["lost", "INTEGER NOT NULL DEFAULT 0"],
        ["sent_hash", "TEXT"],
      ]),
  },
  {
    // The latest a ticket's settling edit may wait, and what was typed with an answer that waits to be confirmed.
    name: "core-0020-ticket-pending",
    run(sql) {
      addColumns(sql, "posts", [["settle_by", "INTEGER"]]);
      sql.exec(
        "CREATE TABLE IF NOT EXISTS pending_notes (user_id TEXT NOT NULL, game_id TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL, late INTEGER NOT NULL, early INTEGER NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY (user_id, game_id))",
      );
    },
  },
  {
    // When a label's code was claimed for this server.
    name: "core-0021-label-published",
    run: (sql) =>
      addColumns(sql, "skate_labels", [["published_at", "INTEGER"]]),
  },
  {
    // Every start adds these after the modules' steps, which already need them on a server that slept since early December.
    name: "core-0022-member-left",
    run(sql) {
      addColumns(sql, "members", [["left_at", "INTEGER"]]);
      sql.exec(
        "CREATE TABLE IF NOT EXISTS member_sync_seen (discord_id TEXT PRIMARY KEY)",
      );
    },
  },
  {
    // When two whole member passes missed somebody: their role's place ends.
    name: "core-0023-member-gone",
    run: (sql) => addColumns(sql, "members", [["gone_at", "INTEGER"]]),
  },
  {
    // A corrected Walk-in keeps the time its work was first recorded.
    name: "core-0024-walk-in-first-completed",
    run: (sql) =>
      addColumns(sql, "walkins", [["first_completed_at", "INTEGER"]]),
  },
  {
    // The oldest app builds allowed, and the newest iOS build seen.
    name: "core-0025-app-versions",
    run: (sql) =>
      sql.exec(`
        CREATE TABLE IF NOT EXISTS app_minimums (
          app TEXT NOT NULL, system TEXT NOT NULL, build INTEGER NOT NULL, day TEXT,
          held INTEGER,
          PRIMARY KEY (app, system)
        );
        CREATE TABLE IF NOT EXISTS app_seen_builds (
          app TEXT PRIMARY KEY, build INTEGER NOT NULL, seen_at INTEGER NOT NULL,
          typed INTEGER NOT NULL DEFAULT 0
        );
      `),
  },
  {
    // Directory side: which servers' records are deleted, held or waiting, and what is kept of them.
    name: "core-0096-server-deletion",
    run: (sql) => {
      addColumns(sql, "platform_servers", [
        ["deleted_at", "INTEGER"],
        ["deletion_waiting_at", "INTEGER"],
        ["deletion_hold_at", "INTEGER"],
        ["deletion_hold_by", "TEXT"],
        ["deletion_hold_reason", "TEXT"],
      ]);
      sql.exec(`
        CREATE TABLE IF NOT EXISTS platform_deletions (
          guild_id TEXT NOT NULL, left_at INTEGER NOT NULL, granted_at INTEGER NOT NULL,
          deleted_at INTEGER, tables INTEGER, rows INTEGER, files INTEGER,
          PRIMARY KEY (guild_id, left_at)
        );
        CREATE TABLE IF NOT EXISTS platform_credits (
          guild_id TEXT NOT NULL, left_at INTEGER NOT NULL, month TEXT NOT NULL,
          granted INTEGER NOT NULL, used INTEGER NOT NULL,
          PRIMARY KEY (guild_id, left_at, month)
        );
      `);
    },
  },
  {
    // Removed people: the marks that keep them away, the blocks against them meanwhile, and the
    // removals whose outside steps are not over.
    name: "core-0099-removed-people",
    run: (sql) => {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS removed_salt (
          id INTEGER PRIMARY KEY CHECK (id = 1), salt TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS removed_people (mark TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS removed_blocks (
          id TEXT PRIMARY KEY,
          owner TEXT NOT NULL REFERENCES profiles(discord_id) ON DELETE CASCADE,
          mark TEXT NOT NULL, source TEXT NOT NULL, blocked_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS person_removals (
          id TEXT PRIMARY KEY, operator TEXT NOT NULL, at INTEGER NOT NULL,
          count INTEGER NOT NULL, step TEXT NOT NULL, ids TEXT, claims TEXT, remains TEXT
        );
      `);
    },
  },
  {
    // Who will come: each server's sums, in the directory object only. Numbers, no person, team or game.
    name: "core-0100-who-comes",
    run: (sql) => {
      sql.exec(`
        CREATE TABLE IF NOT EXISTS platform_who_comes (
          guild_id TEXT PRIMARY KEY, at INTEGER NOT NULL, body TEXT NOT NULL
        );
      `);
    },
  },
];

/**
 * Applies each migration not yet recorded, in array order, each in its own
 * transaction together with its record. The core list rethrows, as the
 * constructor always did. A module list is isolated: a failure is logged,
 * recorded in kv `module-broken:<module>`, and stops that module's remaining
 * migrations; the object keeps serving.
 */
export function runMigrations(
  storage: DurableObjectStorage,
  list: Migration[],
  module = "core",
) {
  const sql = storage.sql;
  sql.exec(
    "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, module TEXT NOT NULL, applied_at INTEGER NOT NULL)",
  );
  const applied = new Set(
    sql
      .exec<{ name: string }>("SELECT name FROM _migrations")
      .toArray()
      .map((row) => row.name),
  );
  for (const migration of list) {
    if (applied.has(migration.name)) continue;
    try {
      storage.transactionSync(() => {
        migration.run(sql);
        sql.exec(
          "INSERT INTO _migrations (name, module, applied_at) VALUES (?, ?, ?)",
          migration.name,
          module,
          Date.now(),
        );
      });
    } catch (error) {
      if (module === "core") throw error;
      console.error("module_migration_failed", {
        module,
        name: migration.name,
        error: error instanceof Error ? error.message : String(error),
      });
      storage.kv.put(`module-broken:${module}`, migration.name);
      return;
    }
  }
  if (
    module !== "core" &&
    storage.kv.get(`module-broken:${module}`) !== undefined
  )
    storage.kv.delete(`module-broken:${module}`);
}
