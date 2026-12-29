/**
 * Every place in a server's own store that can hold something of a person, and what becomes of it when that
 * person is removed. The counts an operator reads, the removal and the search afterwards all come from this list;
 * `test/person-removal-registry.test.ts` fails for a table or column that is not on it.
 */

/** D deleted, K kept without them, R thrown away and made again, S stays. */
export type Fate = "D" | "K" | "R" | "S";

/** What a column is to the removal, and with it what happens there. */
export const FATES = {
  /** Holds one of their ids and nothing else: the row goes. */
  theirs: "D",
  /** Names them somewhere inside: the row goes. */
  naming: "D",
  /** Theirs through another table: the row goes. `?1` is the JSON list of their ids. */
  via: "D",
  /** Who did it: the row stays, the id becomes the fixed word. A word before the id stays. */
  gone: "K",
  /** The row stays and the column is emptied. */
  empty: "K",
  /** The value stays, and their ids and names come out of it. */
  inside: "K",
  /** The same, except for the one field that others wrote. */
  said: "K",
  /** Taken out of a row that was typed in or uploaded; a row with `source = 'league'` keeps it. */
  typed: "K",
  /** Thrown away and made again. */
  again: "R",
  /** Others wrote it: never changed, listed for the operator where the name stands. */
  words: "S",
  /** The league or the rink publishes it: a name may stand there. */
  league: "S",
  /** Stays for the reason given: no id of theirs, but whatever else it says is somebody else's own. */
  stays: "S",
  /** Holds nothing of a person. */
  plain: "S",
} as const satisfies Record<string, Fate>;

export type Role = keyof typeof FATES;

/** What an operator reads under "Goes". */
export const KINDS = [
  "answers",
  "lineups",
  "suspensions",
  "sharpening",
  "film",
  "messages",
  "settings",
  "other",
] as const;
export type Kind = (typeof KINDS)[number];

/** Columns by role, separated by spaces; a role that needs more than a name gives it for each column. */
export type Place = {
  kind: Kind;
  via?: Record<string, string>;
  said?: Record<string, string>;
  stays?: Record<string, string>;
} & { [role in Exclude<Role, "via" | "said" | "stays">]?: string };

const THEIRS = "IN (SELECT value FROM json_each(?1))";
const OPERATOR = "An operator of Sharpen, not somebody of this server";
const OWN_NAME = "The name of whoever the row is about";

export const PLACES: Record<string, Place> = {
  _migrations: { kind: "other", plain: "name module applied_at" },

  // The person and their accounts.
  people: {
    kind: "other",
    theirs: "id merged_into",
    stays: { name: OWN_NAME },
    plain: "number team_id team_override origin created_at merged_at",
  },
  profiles: {
    kind: "other",
    theirs: "discord_id person_id",
    plain: "preferred_hollow current_hollow registered_at roles reminders",
  },
  members: {
    kind: "other",
    theirs: "id",
    stays: { name: OWN_NAME },
    plain: "avatar left_at gone_at",
  },
  member_sync_seen: { kind: "other", theirs: "discord_id" },
  player_merges: {
    kind: "other",
    theirs: "from_person to_person discord_id",
    gone: "actor_id",
    inside: "fields moved dropped",
    plain: "id at undone_at",
  },

  // Settings and phone.
  person_phones: {
    kind: "settings",
    theirs: "person_id",
    gone: "set_by",
    stays: { phone: "The number of whoever the row is about" },
    plain: "set_at",
  },
  person_phone_meta: {
    kind: "settings",
    theirs: "person_id",
    plain: "set_role refused_at told_day",
  },
  player_prefs: {
    kind: "settings",
    theirs: "person_id",
    plain:
      "sub_requests sub_positions sub_available_until sub_version discord_messages review_messages",
  },
  // A block made against them stays: `keepAway` moves it to `removed_blocks`, under the salted mark.
  person_blocks: {
    kind: "settings",
    theirs: "owner",
    inside: "target",
    plain: "id source blocked_at",
  },
  hone_privacy_seen: {
    kind: "settings",
    theirs: "person_id",
    plain: "version",
  },
  tour_progress: {
    kind: "settings",
    theirs: "discord_id",
    plain: "tour_id status step version updated_at",
  },
  announcement_dismissals: {
    kind: "settings",
    theirs: "discord_id",
    plain: "announcement_id version",
  },

  // Teams.
  player_kinds: {
    kind: "other",
    theirs: "person_id",
    gone: "updated_by",
    plain: "team_id kind source updated_at",
  },
  position_ranks: {
    kind: "other",
    theirs: "person_id",
    gone: "updated_by",
    plain: "position rank source updated_at",
  },
  team_players: {
    kind: "other",
    theirs: "person_id",
    gone: "added_by",
    plain: "team_id added_at",
  },
  // `waiting:` stands before the id in set_by.
  team_rank_overrides: {
    kind: "other",
    theirs: "person_id",
    gone: "set_by",
    plain: "team_id rank set_at",
  },
  team_subs: {
    kind: "other",
    theirs: "person_id",
    gone: "added_by",
    plain: "team_id position seq added_at",
  },
  join_requests: {
    kind: "other",
    theirs: "person_id",
    gone: "answered_by",
    plain: "id team_id asked_at state answered_at version",
  },
  review_flags: {
    kind: "other",
    naming: "subject",
    gone: "set_by",
    plain: "flag set_at",
  },
  captain_handovers: {
    kind: "other",
    theirs: "from_person to_person",
    plain:
      "team_id id first_day last_day starts_at ends_at back_at made_at ended_at ended rang_what rang_day rang back_told channel_id message_id no_channel_id no_message_id",
  },
  team_question_votes: {
    kind: "answers",
    theirs: "person_id",
    plain: "question_id answer at",
  },
  team_questions: {
    kind: "other",
    gone: "asked_by",
    words: "text answers",
    plain: "id team_id game_id asked_at until_at at_drop closed_at",
  },

  // Answers and attendance.
  availability: {
    kind: "answers",
    theirs: "person_id",
    gone: "set_by",
    words: "note",
    plain:
      "game_id status timing running_late_at guest source set_at first_set_at after_publish reconfirm version wait_seq moved_up_at running_late_minutes away_id",
  },
  availability_log: {
    kind: "answers",
    theirs: "person_id",
    gone: "set_by",
    plain: "id game_id status timing source at",
  },
  event_answers: {
    kind: "answers",
    theirs: "person_id",
    plain: "event_id status set_at version",
  },
  // Goes before `availability`: its triggers write there.
  time_away: {
    kind: "answers",
    theirs: "person_id",
    plain: "id first_day last_day starts_at ends_at at",
  },
  attendance: {
    kind: "answers",
    theirs: "person_id",
    gone: "recorded_by resolved_by",
    plain:
      "game_id status source recorded_at device_at sheet_played disagreement resolved_at version",
  },
  nudges: {
    kind: "messages",
    theirs: "person_id",
    gone: "by",
    plain: "game_id at",
  },
  sub_ask_people: {
    kind: "answers",
    theirs: "person_id",
    gone: "answered_by",
    plain:
      "ask_id seq state asked_at until answered_at tapped_at channel_id message_id",
  },
  sub_ask_sends: {
    kind: "messages",
    theirs: "person_id",
    naming: "notice_id",
    plain: "game_id at",
  },
  // Their claims are given back to the shared ledger as well, outside this store.
  sub_ask_claims: {
    kind: "answers",
    theirs: "discord_id",
    naming: "id press",
    plain: "ask_id starts_at ends_at state at",
  },
  sub_ask_counts: {
    kind: "messages",
    theirs: "discord_id",
    naming: "id",
    plain: "at sent",
  },
  sub_asks: {
    kind: "other",
    gone: "started_by",
    plain:
      "id game_id kind position mode state started_at ended_at reopened captain_channel captain_message places",
  },

  // Lineups and duties.
  roster_slots: {
    kind: "lineups",
    empty: "person_id vacated_by",
    plain: "game_id slot position line rank_used source locked",
  },
  rosters: {
    kind: "lineups",
    gone: "published_by updated_by",
    inside: "needs_review published_slots published_issues",
    plain:
      "game_id state generator input_hash revision published_revision published_at publishes updated_at paused",
  },
  game_duties: {
    kind: "lineups",
    theirs: "person_id",
    // `pass:` lists, also with `~` before an id.
    inside: "set_by",
    plain: "game_id duty counted set_at version skipped",
  },
  duty_optins: {
    kind: "lineups",
    theirs: "person_id",
    plain: "team_id duty at",
  },
  game_awards: {
    kind: "lineups",
    theirs: "person_id",
    gone: "set_by",
    plain: "game_id award set_at version",
  },
  lineup_ratings: {
    kind: "lineups",
    theirs: "person_id",
    plain: "team_id role mu n_eff",
  },
  lineup_pairs: {
    kind: "lineups",
    theirs: "person_id partner_id",
    plain: "team_id unit score together",
  },
  lineup_excluded: {
    kind: "lineups",
    theirs: "person_id",
    plain: "at inherited",
  },
  lineup_excluded_via: { kind: "lineups", theirs: "person_id via" },
  lineup_model: {
    kind: "lineups",
    again: "version content_hash computed_at",
    plain: "team_id",
  },
  lineup_dirty: {
    kind: "lineups",
    again: "since fails retry_at",
    plain: "team_id",
  },
  // Receipts name people by number only; without its row here a number names nobody.
  lineup_receipt_people: {
    kind: "lineups",
    theirs: "person_id",
    plain: "n team_id at",
  },
  lineup_receipts: {
    kind: "lineups",
    plain: "id team_id game_id kind at generator weights body",
  },
  lineup_forecasts: {
    kind: "lineups",
    theirs: "person_id",
    plain: "game_id team_id mean rated",
  },
  lineup_checks: {
    kind: "lineups",
    plain:
      "game_id team_id starts_at at counted_at skaters miss_mean miss_rated source format",
  },

  // How many came to games: numbers of a game or a team, and sums over teams.
  who_comes_looks: {
    kind: "other",
    plain: "game_id team_id look at will ins average came",
  },
  who_comes: {
    kind: "other",
    plain: "team_id format counted_at counts silent",
  },

  // Suspensions and penalties.
  suspensions: {
    kind: "suspensions",
    theirs: "person_id",
    gone: "entered_by updated_by",
    words: "note lift_reason",
    stays: { replaced_by: "The suspension that took its place" },
    plain:
      "id provider league_ref team_id source league_key state on_date games open_ended edited appeal_sent_on lifted_at created_at updated_at version",
  },
  suspension_games: {
    kind: "suspensions",
    theirs: "person_id",
    gone: "marked_by",
    words: "reason",
    plain: "game_id suspension_id state source marked_at version",
  },
  // Goes before `suspensions`, which leads to it.
  suspension_rules: {
    kind: "suspensions",
    via: {
      suspension_id: `suspension_id IN (SELECT id FROM suspensions WHERE person_id ${THEIRS})`,
    },
    plain: "schema_version rulebook resolved frozen_at",
  },
  discipline_events: {
    kind: "suspensions",
    theirs: "person_id",
    gone: "decided_by",
    words: "dismiss_reason",
    plain:
      "id kind team_id game_id local_date ordinal minimum open_ended league_decides basis warning suspension_id decided_at version opened_at facts",
  },
  league_approvals: {
    kind: "suspensions",
    theirs: "person_id",
    gone: "noted_by",
    words: "note",
    plain: "team_id season_ref game_id noted_at",
  },
  playoff_exemptions: {
    kind: "suspensions",
    theirs: "person_id",
    gone: "noted_by",
    plain: "team_id season_ref noted_at",
  },
  penalties: {
    kind: "suspensions",
    empty: "person_id",
    typed: "player_ref sheet_name",
    gone: "entered_by",
    plain:
      "id game_id team_id seq period clock infraction seconds class source pim_mismatch created_at superseded_at",
  },

  // Games.
  games: {
    kind: "other",
    gone: "result_by roll_call_confirmed_by forfeit_reason_by",
    words: "rink opponent note locker_room jersey forfeit_reason",
    plain:
      "id team_id provider league_ref season_ref game_ref starts_at ends_at time_zone local_date local_time previous_starts_at moved_at opponent_ref opponent_team_id home kind status goals_for goals_against decided_in result result_source source edited league_hash missing_syncs time_issue roll_call_confirmed_at revision gameday_revision created_at updated_at archived_at final_at time_at time_by rink_at rink_by locker_at locker_by dress_minutes",
  },
  game_changes: {
    kind: "other",
    // `attendance:<id>` and the like.
    naming: "field",
    gone: "actor_id",
    inside: "before after",
    plain: "id game_id at source",
  },
  game_announcements: {
    kind: "other",
    gone: "created_by updated_by",
    words: "text",
    plain: "id team_id game_id created_at updated_at version change_number",
  },
  game_room_reports: {
    kind: "other",
    // It points at the record itself, where the fixed word is nobody.
    empty: "reported_by",
    words: "label",
    plain: "game_id version reported_at",
  },
  game_player_stats: {
    kind: "other",
    empty: "person_id",
    typed: "player_ref sheet_name",
    plain:
      "provider league_ref game_ref league_team_ref sheet_number goalie goals assists pim shots_against goals_against saves minutes source sheet_hash fetched_at",
  },
  game_goals: {
    kind: "other",
    typed: "scorer_ref assist1_ref assist2_ref",
    plain:
      "provider league_ref game_ref seq league_team_ref period clock strength source",
  },
  night_goals: {
    kind: "other",
    empty: "scorer_id assist1_id assist2_id",
    gone: "by_id",
    plain: "game_id seq at",
  },
  game_evening_counts: {
    kind: "other",
    plain: "game_id team_id local_date count at",
  },
  game_field_values: {
    kind: "other",
    league: "value kept",
    plain: "game_id field source seen_at changed_at",
  },
  game_rink_events: {
    kind: "other",
    league: "rink sheet locker_room opponent",
    plain:
      "team_id company event_id game_id side starts_at ends_at changed_at fetched_at matched tie gone_at",
  },

  // The league.
  player_league_links: {
    kind: "other",
    theirs: "person_id",
    gone: "confirmed_by",
    league: "player_ref",
    plain: "provider league_ref confirmed_at conflict",
  },
  link_suggestions: {
    kind: "other",
    theirs: "subject_id",
    naming: "evidence",
    gone: "dismissed_by",
    league: "target_ref",
    plain: "kind confidence source created_at dismissed_at",
  },
  league_players: {
    kind: "other",
    league: "player_ref name",
    plain: "provider league_ref seen_at",
  },
  league_roster: {
    kind: "other",
    league: "player_ref",
    plain:
      "provider league_ref season_ref league_team_ref roster_number position first_seen last_seen removed_at",
  },
  division_goalies: {
    kind: "other",
    league: "player_ref name",
    plain:
      "provider league_ref season_ref division_ref league_team_ref games save_pct goals_against fetched_at",
  },
  division_skaters: {
    kind: "other",
    league: "player_ref name",
    plain:
      "provider league_ref season_ref division_ref league_team_ref games goals assists points pim fetched_at",
  },
  division_pages: {
    kind: "other",
    plain: "provider league_ref season_ref division_ref standings_ref",
  },
  division_reads: {
    kind: "other",
    plain: "provider league_ref season_ref division_ref fetched_at",
  },
  division_results: {
    kind: "other",
    plain:
      "provider league_ref season_ref division_ref game_ref home_ref away_ref home_score away_score fetched_at local_start home_name away_name",
  },
  league_suspension_rows: {
    kind: "other",
    league: "player_ref",
    plain:
      "provider league_ref league_key league_team_ref season_ref on_date division games first_seen last_seen missing_at",
  },
  forgotten_league_players: {
    kind: "other",
    league: "player_ref",
    plain: "provider league_ref",
  },
  hidden_league_players: {
    kind: "other",
    league: "player_ref",
    plain: "provider league_ref",
  },
  league_review: {
    kind: "other",
    gone: "decided_by",
    inside: "player_ref subject detail",
    plain:
      "id game_id team_id kind field created_at updated_at decision decided_at",
  },
  league_jobs: {
    kind: "other",
    naming: "id payload request_key",
    gone: "requested_by",
    plain: "team_id kind due_at cls state attempts last_error updated_at",
  },
  league_sync_log: {
    kind: "other",
    inside: "detail",
    plain: "id job_id team_id kind outcome at",
  },
  league_seasons: {
    kind: "other",
    gone: "started_by",
    league: "name source_name",
    plain:
      "provider league_ref season_ref kind state started_at first_game_at last_game_at discovered_at archived_at season_type regular_ref roster_locked_on removed_at restored_at removal_version",
  },
  league_teams: {
    kind: "other",
    gone: "division_number_by",
    league: "name division",
    plain:
      "provider league_ref season_ref league_team_ref logo_file logo_hash seen_at division_number",
  },

  // Film.
  hone_numbers: {
    kind: "film",
    theirs: "person_id",
    plain: "job number goalie disputed color sheet",
  },
  // A linked number sent with an order, with nobody's id.
  hone_film_hints: {
    kind: "film",
    stays: { number: "A sweater number; `forgetFilm` drops theirs" },
    plain: "job goalie",
  },
  hone_sheet_news: { kind: "film", plain: "game_id" },
  hone_sheet_asks: { kind: "film", plain: "job key ask" },
  hone_saved_sheets: {
    kind: "film",
    plain:
      "provider league_ref season_ref game_ref key tries next_at numbers outcome",
  },
  hone_film_sides: {
    kind: "film",
    theirs: "person_id",
    plain: "team_id game side",
  },
  review_told: {
    kind: "film",
    theirs: "person_id",
    plain: "game_id team_id told_at again_at",
  },
  game_film: { kind: "film", theirs: "person_id", plain: "game_id report" },
  hone_practice: {
    kind: "film",
    theirs: "owner",
    inside: "data",
    plain: "team_id staff revision",
  },
  hone_focus: {
    kind: "film",
    theirs: "owner",
    plain: "team_id revision selection at",
  },
  hone_skates: {
    kind: "film",
    theirs: "owner owner_person",
    inside: "plan",
    plain: "id team_id staff at",
  },
  hone_skaters: { kind: "film", theirs: "person_id", plain: "skate" },
  hone_scrimmage_links: {
    kind: "film",
    theirs: "person_id",
    plain: "team_id local_date number",
  },
  // Goes before `player_league_links`, which leads to it.
  hone_scrimmage_roster: {
    kind: "film",
    via: {
      slot: `EXISTS (SELECT 1 FROM player_league_links k WHERE k.person_id ${THEIRS}
        AND hone_scrimmage_roster.slot->>0=k.provider AND hone_scrimmage_roster.slot->>1=k.league_ref
        AND hone_scrimmage_roster.slot->>4=k.player_ref)`,
    },
    plain: "team_id local_date number hidden",
  },
  // The evidence of every review they were matched in. Goes before `hone_numbers`, which leads to it.
  hone_runs: {
    kind: "film",
    via: {
      job: `job IN (SELECT job FROM hone_numbers WHERE person_id ${THEIRS})`,
    },
    plain:
      "mode kind versions settings commit_sha seconds evidence files bytes digest at expires",
  },
  clip_sends: {
    kind: "film",
    theirs: "person_id sender_person",
    words: "words",
    plain: "team_id clip_id id game_id habit drawing refused created_at",
  },
  hone_jobs: {
    kind: "film",
    gone: "owner",
    inside: "request quote",
    plain:
      "id team_id game_id fixture level kind state created updated starts_at ends_at home_ref away_ref home_name away_name our_side coverage error cache active revision team_changed",
  },
  hone_uploads: {
    kind: "film",
    gone: "owner",
    // Without the person and the sweater number.
    inside: "goalie_camera",
    plain: "id team_id created bytes upload parts completed job held",
  },
  hone_options: {
    kind: "film",
    gone: "actor",
    inside: "data",
    plain: "team_id revision",
  },
  hone_scrimmages: {
    kind: "film",
    inside: "report",
    plain: "team_id local_date revision",
  },
  hone_path_films: {
    kind: "film",
    plain: "team_id film job recording parts seen checked made",
  },
  hone_paths: {
    kind: "film",
    stays: {
      number:
        "A sweater number; `forgetFilm` closes the paths that wore theirs",
    },
    plain: "team_id film path color reads sure first last",
  },
  hone_taps: {
    kind: "film",
    theirs: "person_id",
    plain: "team_id film path first answer at waits",
  },
  hone_sweaters: {
    kind: "film",
    theirs: "person_id",
    plain: "team_id game_id answer number color at",
  },
  hone_ratings: {
    kind: "film",
    theirs: "person_id",
    words: "comment",
    stays: {
      subject:
        "Which play, step or lineup it is about, by game and sweater; `forgetFilm` takes the ones about their sweater",
      number: "A sweater number; `forgetFilm` takes the ones about theirs",
    },
    plain:
      "id team_id kind game key fixture second verdict reason said role maker made films first at sent_id sent_at sent_known",
  },
  // Codes alone, of a rating: a trigger takes them with it.
  hone_ratings_read: {
    kind: "film",
    plain: "rating_id at version state tries mood theme want thumb",
  },
  // Words made of comments: the same trigger empties it when any rating goes.
  hone_ratings_ideas: {
    kind: "film",
    words: "ideas",
    plain: "id at version made_of",
  },
  // A random id that only the learning store knows, until the store has dropped it.
  hone_ratings_gone: { kind: "film", plain: "sent_id dropped" },
  // Counted votes alone.
  hone_ratings_choice: { kind: "film", plain: "kind item dir since rest" },
  hone_rating_hours: {
    kind: "film",
    theirs: "discord_id",
    plain: "since count",
  },
  hone_number_fixes: {
    kind: "film",
    gone: "by",
    stays: {
      number:
        "A sweater number; a change to or from one of theirs goes with its path",
    },
    plain: "team_id film path first moment at waits",
  },
  hone_bodies: {
    kind: "film",
    plain: "team_id film state tries next_at shut seen stale run",
  },
  hone_again: {
    kind: "film",
    plain: "team_id film state versions tries next_at run busy",
  },
  hone_goal_moments: {
    kind: "film",
    plain: "team_id film made moments tied board agreed ties tries next_at",
  },
  hone_scout_reads: {
    kind: "film",
    stays: {
      game: "Another team's game on the league's schedule",
      rows: "Figures of a whole team, never of one player",
    },
    plain:
      "job team_id opponent month micros minutes at asked reason read_at cleared",
  },
  hone_scout_teams: {
    kind: "film",
    plain: "team_id opponent reason next",
  },
  hone_budget_bodies: {
    kind: "film",
    plain: "run team_id month held spent at",
  },
  hone_forgotten: {
    kind: "film",
    stays: {
      number:
        "Which sweater in which film is not read, never whose: without it the film is read again",
    },
    plain: "team_id film color at",
  },
  hone_clips: {
    kind: "film",
    stays: {
      id: "The team's film; `forgetFilm` takes the clips that only they kept",
    },
    plain:
      "job source angle start end at score expires samples source_only stills",
  },
  hone_reads: {
    kind: "film",
    stays: {
      jersey: "A sweater number; `forgetFilm` clears theirs",
      unnamed: "A sweater number; `forgetFilm` clears theirs",
      unnamed_unit: "Sweater numbers; `forgetFilm` clears theirs",
    },
    plain:
      "clip side metric observed confidence unit at before_at after_at jersey_first jersey_last jersey_points kind playoff role",
  },
  // Moments name a path and a shift. Whose they are is decided by the film's numbers, and kept as sweaters alone.
  hone_advice: {
    kind: "film",
    stays: { told: "Sweaters; `forgetFilm` clears what was kept" },
    plain: "job record moments",
  },
  hone_studies: {
    kind: "film",
    stays: {
      motion: "Sweater numbers; `forgetFilm` clears theirs",
      lessons: "Sweater numbers; `forgetFilm` clears theirs",
      progress: "Sweater numbers; `forgetFilm` clears theirs",
    },
    plain:
      "id team_id source status due attempts lease cursor manifest inventory check_at home_color away_color revision",
  },
  hone_budget_aliases: {
    kind: "film",
    inside: "request",
    plain: "team_id job_id original_id",
  },
  hone_budget_jobs: {
    kind: "film",
    inside: "request",
    plain:
      "team_id job_id month fixture_id level held created_at metered actual completed settled_at unfinished",
  },
  hone_budget_months: { kind: "film", plain: "team_id month" },
  hone_budget_staging: {
    kind: "film",
    plain: "id team_id month request_id level micros state",
  },
  hone_film_auto: {
    kind: "film",
    plain: "team_id game_id job reason attempts at",
  },
  hone_game_focus: {
    kind: "film",
    plain: "team_id game_id revision selection at",
  },
  hone_replay_cleanup: {
    kind: "film",
    plain: "id team_id kind target next_attempt attempts leased",
  },
  hone_scrimmage_colors: {
    kind: "film",
    plain: "team_id local_date number color",
  },
  film_notes: { kind: "film", words: "note", plain: "game_id" },
  credit_entries: {
    kind: "film",
    gone: "account operator_id",
    plain:
      "id team_id reference month created_at amount included feature state settled_at",
  },
  server_hone: { kind: "film", plain: "id enabled" },
  team_hone: {
    kind: "film",
    plain: "team_id enabled plus_enabled plus_granted film_auto film_from",
  },

  // Sharpening.
  events: {
    kind: "sharpening",
    theirs: "user_id",
    // `manual:<sharpener>:…` in somebody else's row.
    inside: "session_id",
    plain: "id kind hollow_id created_at",
  },
  requests: {
    kind: "sharpening",
    theirs: "user_id",
    words: "note",
    plain: "hollow_id created_at",
  },
  reservations: {
    kind: "sharpening",
    theirs: "user_id",
    gone: "confirmed_by",
    words: "confirmation_note",
    plain:
      "session_id slot hollow_id completed_at hollow_change actual_hollow_id actual_pairs actual_cycles_per_blade outcome prior_hollow prior_known first_completed_at",
  },
  walkins: {
    kind: "sharpening",
    theirs: "user_id",
    gone: "added_by confirmed_by",
    words: "prior_note confirmation_note",
    plain:
      "session_id hollow_id added_at completed_at actual_hollow_id actual_pairs actual_cycles_per_blade outcome prior_hollow prior_known first_completed_at",
  },
  skate_labels: {
    kind: "sharpening",
    theirs: "profile_id",
    words: "label",
    plain: "code created_at id batch_id revoked_at published_at",
  },
  label_routes: { kind: "sharpening", plain: "code guild_id label_id" },
  pending_bookings: {
    kind: "sharpening",
    theirs: "user_id",
    plain: "id session_id hollow_id current_confirmation expires_at",
  },
  pending_completions: {
    kind: "sharpening",
    theirs: "user_id player_id",
    words: "note",
    plain:
      "id session_id slot hollow_id cycles pairs expires_at equipment_epoch",
  },
  sharpen_offers: {
    kind: "sharpening",
    theirs: "user_id",
    plain:
      "session_id team_id game_id score via shown_at expires_at outcome decided_at",
  },
  offer_messages: {
    kind: "sharpening",
    theirs: "user_id",
    plain: "session_id channel_id message_id attempts edited_at",
  },
  offer_tokens: {
    kind: "sharpening",
    theirs: "user_id",
    plain: "session_id application_id token issued_at attempts edited_at",
  },
  sessions: {
    kind: "sharpening",
    said: { config: "description" },
    plain: "id",
  },
  session_series: {
    kind: "sharpening",
    said: { template: "description" },
    plain: "id cursor generated wake_at",
  },
  hollows: {
    kind: "sharpening",
    plain:
      "id enabled uses ring_uses cycles_used cycle_capacity generation installed_at",
  },
  // A Discord ID stands inside `booking:`, `event:` and `manual:` ids: it becomes the fixed word and a new random part.
  usage_log: {
    kind: "sharpening",
    gone: "actor_id",
    inside: "id",
    plain: "hollow_id uses created_at cycles generation pool_id",
  },
  ring_history: {
    kind: "sharpening",
    gone: "actor_id",
    plain:
      "hollow_id generation ring_uses cycles_used cycle_capacity installed_at replaced_at",
  },
  ring_adjustments: {
    kind: "sharpening",
    gone: "actor_id",
    inside: "id",
    plain: "hollow_id generation remaining created_at",
  },
  equipment_jobs: {
    kind: "sharpening",
    stays: {
      id: "Sent to the pool before the change begins",
      payload: "Sent to the pool before the change begins",
    },
    plain: "pool_id kind reply_id next_attempt attempts",
  },

  // Messages waiting.
  notices: {
    kind: "messages",
    theirs: "user_id",
    naming: "id message",
    plain: "next_attempt attempts module ring starts_at",
  },
  settled_notices: {
    kind: "messages",
    theirs: "user_id",
    naming: "id",
    plain: "session_id sending_at channel_id message_id undone",
  },
  replies: {
    kind: "messages",
    naming: "id response",
    plain: "application_id token expires_at next_attempt attempts in_place",
  },
  // Another Captain's list that names them goes too and is made again.
  captain_lists: {
    kind: "messages",
    theirs: "person_id",
    naming: "id seen shown",
    plain: "team_id kind day game_id made_at channel_id message_id",
  },
  person_messages: {
    kind: "messages",
    theirs: "user_id",
    plain:
      "kind game_id channel_id message_id place asked starts_at room closed",
  },
  dm_channels: {
    kind: "messages",
    theirs: "user_id",
    plain: "channel_id blocked_at checked_at",
  },
  message_marks: {
    kind: "messages",
    theirs: "asker",
    stays: { person: "A salted hash that goes at midnight" },
    plain: "day",
  },
  message_days: { kind: "messages", plain: "day salt ends_at" },
  held_forms: {
    kind: "messages",
    theirs: "user_id",
    naming: "values",
    plain: "id form until",
  },
  pending_notes: {
    kind: "messages",
    theirs: "user_id",
    words: "note",
    plain: "game_id status late early expires_at",
  },
  ca_thread_members: {
    kind: "messages",
    theirs: "user_id",
    plain: "team_id",
  },
  ca_threads: { kind: "messages", plain: "team_id thread_id created_at" },
  // Open ones are worked out again; closed ones that name them go.
  ca_alerts: {
    kind: "messages",
    again: "id detail claimed_by",
    plain: "team_id game_id kind mention claimed_at resolved_at created_at",
  },
  // `seat:<team>:<person>` marks that a Captain had their first message.
  posts: {
    kind: "messages",
    naming: "id subject",
    plain:
      "kind channel_id message_id original expires_at publish_at revision published_revision published_phase next_attempt attempts active pin last_error module generation repost send_channel picture_key attachment_id edited_at lost sent_hash settle_by",
  },
  post_strays: {
    kind: "messages",
    plain: "message_id channel_id post_id next_attempt attempts",
  },
  // Drawn pictures carry names, and no search can read them: all of them go.
  pictures: { kind: "other", again: "key bytes used_at" },

  // What was done, and the receipts of presses.
  team_audit: {
    kind: "other",
    theirs: "person_id",
    gone: "actor_id",
    inside: "subject before after",
    plain: "id team_id at",
  },
  module_audit: {
    kind: "other",
    gone: "actor_id",
    inside: "subject before after",
    plain: "id at",
  },
  mutations: { kind: "other", naming: "id", inside: "result" },
  mutation_ages: { kind: "other", naming: "id", plain: "seen_at" },
  gameday_ops: {
    kind: "other",
    naming: "id",
    inside: "result",
    plain: "created_at",
  },

  // The team's and the server's own settings.
  teams: {
    kind: "other",
    gone: "channel_confirmed_by",
    words: "name",
    plain:
      "id role_id logo_emoji_id logo_emoji_name label_color jerseys channel_id channel_confirmed_at channel_conflict archived_at upload_image league_image logo_source",
  },
  team_events: {
    kind: "other",
    gone: "created_by updated_by",
    words: "title place note",
    plain:
      "id team_id starts_at ends_at cancelled_at created_at updated_at version game_id linked_starts_at",
  },
  season_goals: {
    kind: "other",
    gone: "set_by",
    plain: "team_id season kind number set_at version reached_game removed_at",
  },
  team_defaults: {
    kind: "other",
    gone: "set_by",
    plain: "kind choice version set_at from_date",
  },
  team_duties: { kind: "other", plain: "team_id duty" },
  team_duty_own: { kind: "other", plain: "team_id" },
  team_game_settings: {
    kind: "other",
    plain:
      "team_id open_days ping_role nudge nudge_minutes gameday roster_publish_minutes max_lines max_pairs goalies min_dressed max_dressed game_minutes max_skaters max_goalies",
  },
  team_league_links: {
    kind: "other",
    gone: "confirmed_by",
    plain:
      "team_id provider league_ref season_ref league_team_ref confirmed_at conflict sync",
  },
  team_league_sources: {
    kind: "other",
    gone: "set_by",
    plain:
      "team_id source zone link_json secret secret_iv parsed_with set_at inherited",
  },
  team_lineup_method: {
    kind: "other",
    gone: "set_by",
    plain: "team_id method set_at lineup_enabled match_positions",
  },
  team_rink_teams: {
    kind: "other",
    gone: "confirmed_by",
    league: "name season",
    plain: "team_id company rink_team_id confirmed_at told_at",
  },
  team_roles: {
    kind: "other",
    gone: "confirmed_by",
    plain: "team_id role_id confirmed_at conflict",
  },
  team_rulebooks: {
    kind: "other",
    gone: "set_by",
    plain: "team_id rulebook from_date set_at version inherited",
  },
  team_sub_lists: { kind: "other", plain: "team_id version updated_at" },
  rule_entries: {
    kind: "other",
    gone: "edited_by",
    words: "title body",
    plain:
      "rule_set_id key topic citation page league_decides overrides sort seed_title seed_body edited_at version source_url source_page_offset variation_keys",
  },
  rule_entry_overrides: {
    kind: "other",
    gone: "set_by",
    words: "title summary",
    plain: "rulebook entry_key from_date schema_version set_at version",
  },
  rule_overrides: {
    kind: "other",
    gone: "set_by",
    plain: "rulebook key from_date state value schema_version set_at version",
  },
  rule_vectors: { kind: "other", plain: "hash vector" },
  rule_sets: {
    kind: "other",
    gone: "created_by published_by",
    words: "title revision_label",
    plain:
      "id authority provider league_ref source_url source_sha256 page_offset state seed created_at published_at version",
  },
  rule_values: {
    kind: "other",
    gone: "set_by",
    plain: "rule_set_id key value entry_key set_at version",
  },
  rulebook_seen: { kind: "other", plain: "rulebook fingerprint seen_at" },
  rulebooks_enabled: {
    kind: "other",
    gone: "set_by",
    plain: "rulebook set_at",
  },
  season_rule_sets: {
    kind: "other",
    gone: "set_by",
    plain: "provider league_ref season_ref rule_set_id set_at",
  },
  logo_images: { kind: "other", plain: "hash bytes content_type created_at" },

  // Ice times.
  sp_going: {
    kind: "answers",
    theirs: "user_id",
    plain: "pack_id week_start rink_id session_key joined_at role",
  },
  sp_settings: {
    kind: "other",
    gone: "updated_by",
    plain:
      "id area channel_id post_day post_hour updated_at drop_in_channel_id group_keys follow follow_changed_at follow_synced_at",
  },
  sp_weeks: {
    kind: "other",
    league: "snapshot",
    plain: "pack_id week_start version fetched_at",
  },
  sp_arenas: {
    kind: "other",
    plain: "pack_id week_start rink_id kind parts going_rev reposted",
  },
  sp_cleanup: {
    kind: "other",
    plain: "channel_id message_id attempts next_attempt",
  },

  // Written only in the store that lists the servers.
  app_minimums: { kind: "other", plain: "app system build day held" },
  app_seen_builds: { kind: "other", plain: "app build seen_at typed" },
  platform_audit: {
    kind: "other",
    stays: { operator_id: OPERATOR },
    inside: "detail",
    plain: "id at action guild_id",
  },
  platform_credits: {
    kind: "other",
    plain: "guild_id left_at month granted used",
  },
  platform_deletions: {
    kind: "other",
    plain: "guild_id left_at granted_at deleted_at tables rows files",
  },
  platform_servers: {
    kind: "other",
    words: "name deletion_hold_reason",
    stays: { suspended_by: OPERATOR, deletion_hold_by: OPERATOR },
    plain:
      "guild_id icon installed_at removed_at suspended_at last_seen_gen last_activity_at summary updated_at deleted_at deletion_waiting_at deletion_hold_at",
  },
  platform_sync: { kind: "other", plain: "gen started_at finished_at" },
  // Sums of answers and of who came, per server.
  platform_who_comes: { kind: "other", plain: "guild_id at body" },

  // What is kept of a removed person, and of the removal.
  removed_salt: { kind: "other", plain: "id salt" },
  removed_people: { kind: "other", plain: "mark" },
  removed_blocks: {
    kind: "settings",
    theirs: "owner",
    plain: "id mark source blocked_at",
  },
  person_removals: {
    kind: "other",
    stays: {
      operator: OPERATOR,
      ids: "Kept until the outside steps end",
      claims: "Kept until the outside steps end",
    },
    plain: "id at count step remains",
  },
};

/**
 * Stored keys that can name a person, by how they begin. With "D" the key goes when it names them; with "K" they come
 * out of the value. A key that is not here and names them stops the removal.
 */
export const KEYS: Record<string, "D" | "K"> = {
  "give-up:": "D",
  "game-activity:": "D",
  "all-in:": "D",
  "answered-for:": "D",
  "answered-sends:": "D",
  "here:": "D",
  "late-told:": "D",
  "to-answer:": "D",
  "to-answer-shown:": "D",
  "gdroom:": "D",
  "gdplace:": "D",
  "gdat:": "D",
  "sweater-asking:": "D",
  "link-asked:": "D",
  "which-asked:": "D",
  "access-asked:": "D",
  "ca-add:": "D",
  "test-dm:": "D",
  "notice-said:": "D",
  "upload-moved:": "D",
  "tm-pick:": "D",
  "cap-all:": "D",
  "rule-searches": "K",
  "skipped:": "K",
  "first:": "K",
  "ca-dm:": "K",
  "ca-old:": "K",
  "ca-move:": "K",
  "ca-skip:": "K",
  "ca-gone:": "K",
  "ca-fail:": "K",
  "ca-spare:": "K",
  "disc-dm:": "K",
  "forum-post:": "K",
};

const list = (columns: string | Record<string, string> | undefined) =>
  typeof columns === "string" ? columns.split(" ") : Object.keys(columns ?? {});

/** Each column of a table with what it is to the removal. */
export const rolesOf = (place: Place) =>
  (Object.keys(FATES) as Role[]).flatMap((role) =>
    list(place[role]).map((column): [column: string, role: Role] => [
      column,
      role,
    ]),
  );

/** The columns of a table that have one of these roles. */
export const columnsWith = (place: Place, ...roles: Role[]) =>
  roles.flatMap((role) => list(place[role]));

/** What becomes of a table: the first of D, K, R and S that one of its columns has. */
export function fateOf(place: Place): Fate {
  const fates = new Set(rolesOf(place).map(([, role]) => FATES[role]));
  return (["D", "K", "R"] as const).find((fate) => fates.has(fate)) ?? "S";
}
