import { ButtonBuilder, StringSelectMenuBuilder } from "@discordjs/builders";
import {
  clock,
  dayAndTime,
  dayLabel,
  gameDateTime,
  weekdayOf,
} from "../../core/game-clock";
import { runMutation } from "../../core/ledger";
import { playerPaths } from "../../core/player-paths";
import { fitted, rowsOfFour, ticket } from "../../discord/parts";
import { escapeMarkdown, keepOrder, webUrl } from "../../discord-layout";
import { privateMessage } from "../../discord-ui";
import { InputError } from "../../errors";
import { PICTURE_FILE, type PictureSpec } from "../../pictures/spec";
import type { Message, MessageRows } from "../../protocol";
import type { Position } from "../../training/platform";
import { DEFAULT_TIMEZONE } from "../../zones";
import type { TeamContext } from "../discord";
import { leagueOnly } from "../night-goals";
import { applyPractice, notePassed } from "./practice";
import type { PracticeChange } from "./practice-api";
import { hasReview, positionView } from "./practice-reads";
import type { Kept } from "./ratings";
import { keyOf } from "./report-key";
import { challenge } from "./service";
import type { Metric } from "./topics";
import { type CoachingActor, type HoneData, honeView } from "./view";

export { keyOf };

type ButtonStyle = 1 | 2 | 4;
export type Option = {
  label: string;
  value: string;
  description?: string;
  default?: boolean;
};
export const row = (
  ...components: MessageRows[number]["components"]
): MessageRows[number] => ({ type: 1, components });
export const button = (id: string, label: string, style: ButtonStyle = 2) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).toJSON();
export const link = (label: string, url: string) =>
  new ButtonBuilder().setStyle(5).setLabel(label).setURL(url).toJSON();
export const trainingButton = (team = "-", plus = false) =>
  button(`tm:me:${team}:train`, plus ? "Hone+" : "Training");
export const select = (id: string, placeholder: string, options: Option[]) =>
  new StringSelectMenuBuilder()
    .setCustomId(id)
    .setPlaceholder(placeholder)
    .addOptions(
      options.map((o) => ({
        ...o,
        label: o.label.slice(0, 100),
        description: o.description?.slice(0, 100),
      })),
    );

export function check(
  ok: unknown,
  message = "This control expired.",
): asserts ok {
  if (!ok) throw new InputError(message);
}

export class Training {
  private authorized: HoneData;
  private reviewPosition?: Position;
  data: HoneData;
  readonly arg: string;
  readonly value: string | undefined;
  constructor(
    readonly context: TeamContext,
    readonly actor: CoachingActor,
    readonly captain: boolean,
    /** Set while the page of a pressed answer is drawn again. */
    readonly kept?: Kept,
  ) {
    this.authorized = honeView(
      leagueOnly(context.core.storage.sql),
      actor,
      undefined,
      kept,
    );
    this.data = positionView(this.authorized, actor.staff);
    this.arg = context.target.arg ?? "";
    this.value = context.i.data?.values?.[0];
  }

  /** The zone a time is told in: the game's own where the team plays then, else the server's. */
  zone(at?: number) {
    const game =
      at === undefined
        ? undefined
        : this.sql
            .exec<{ time_zone: string }>(
              "SELECT time_zone FROM games WHERE team_id=? AND starts_at=? AND archived_at IS NULL LIMIT 1",
              this.actor.teamId,
              at,
            )
            .toArray()[0];
    return (
      game?.time_zone ??
      this.context.core.storage.kv.get<{ timeZone?: string }>("settings")
        ?.timeZone ??
      DEFAULT_TIMEZONE
    );
  }
  /** "Saturday" of a training page, in that zone; "Sat" when short. */
  weekday(at: number, long = true) {
    return weekdayOf(gameDateTime(at, this.zone(at)), long);
  }
  /** "Sat Dec 19", with the year when it is another one. */
  day(at: number) {
    return dayLabel(at, this.data.now, this.zone(at));
  }
  /** "Sat Dec 19, 12:30 PM" */
  when(at: number) {
    return dayAndTime(at, this.data.now, this.zone(at), "context");
  }
  /** "12:30 PM" */
  time(at: number) {
    return clock(at, this.zone(at), "context");
  }

  get staff() {
    return this.actor.staff;
  }
  get practice() {
    return this.data.practice;
  }
  get sql() {
    return this.context.core.storage.sql;
  }

  // Rebuild each press from this member's fresh grant. A review position
  // only changes this reply, never the coaching preference or practice plan.
  hasReview(position: Position) {
    return !this.staff && hasReview(this.authorized, position);
  }
  reviewAs(position: Position) {
    check(this.hasReview(position), "Review unavailable.");
    const { position: saved, usual } = this.authorized.practice;
    this.reviewPosition = position !== (saved ?? usual) ? position : undefined;
    this.data = positionView(this.authorized, false, position);
  }
  get otherPosition() {
    return this.reviewPosition !== undefined;
  }
  /** The list of film on Reviews: the replays where there are any. */
  allFilm() {
    return this.open(
      "All film",
      this.data.replays?.length ? "replays" : "watch",
    );
  }

  switchReviews() {
    const current = this.practice.position;
    if (!current || this.staff) return [];
    const other = current === "goalie" ? "skater" : "goalie";
    return this.hasReview(other)
      ? [
          this.button(
            "review",
            other === "skater" ? "Skater reviews" : "Goalie reviews",
            other,
          ),
        ]
      : [];
  }

  id(action = "", arg: string | number = "", staff = this.staff) {
    const suffix = action ? `-${action}` : "";
    return `tm:me:${this.actor.teamId}:${staff ? "group" : "train"}${suffix}${arg === "" ? "" : `:${arg}`}`;
  }
  button(
    action: string,
    label: string,
    arg: string | number = "",
    style: ButtonStyle = 2,
  ) {
    return button(this.id(action, arg), label, style);
  }
  select(
    action: string,
    label: string,
    options: Option[],
    arg: string | number = "",
  ) {
    return row(select(this.id(action, arg), label, options).toJSON());
  }
  get home() {
    return this.button(
      "",
      this.staff ? "Group ice" : this.data.plus ? "Hone+" : "Training",
    );
  }
  get plan() {
    return this.button("plan", this.staff ? "Group plan" : "My plan");
  }

  game(id: string) {
    const game = encodeURIComponent(id);
    const path = this.staff
      ? `/apps/gameday/${game}`
      : `${playerPaths.games}/${game}`;
    const url = new URL(webUrl(path, this.actor.guildId));
    url.searchParams.set("team", this.actor.teamId);
    if (this.staff) url.searchParams.set("tab", "game");
    return link("Open game", url.href);
  }

  open(
    label: string,
    section:
      | { drill: number; group: string }
      | { focus: string; recording?: string }
      | { scout: string; key: Metric }
      | { matchup: string }
      | { example: string; key: string }
      | { ice: string }
      | { findings: Position }
      | {
          reel: string;
          replay: number;
          jersey?: { number: number; color: number };
        }
      | { session: number | string }
      | { scrimmage: string; number?: number; replay?: number }
      | "replays"
      | { away: string; role?: "goalie" | "skater" }
      | "goalies"
      | { camera: string }
      | { iceCamera: string }
      | "watch"
      | "coaching"
      | "library"
      | "plan"
      | "shared"
      | "log"
      | "review"
      | "scouting"
      | "team"
      | "prep"
      | "matchups"
      | "privacy",
    game?: string,
  ) {
    const url = new URL(
      webUrl(
        this.staff ? "/apps/gameday/team/hone" : playerPaths.hone,
        this.actor.guildId,
      ),
    );
    url.searchParams.set("team", this.actor.teamId);
    if (typeof section === "string") {
      url.searchParams.set("section", section);
      if (game) url.searchParams.set("game", game);
      if (section === "goalies") url.searchParams.set("detail", "findings");
      if (section === "replays" && game) url.searchParams.set("replay", "0");
    } else if ("scout" in section || "matchup" in section) {
      check(this.staff && this.data.hone && this.data.plus);
      url.searchParams.set(
        "section",
        "scout" in section ? "scouting" : "matchups",
      );
      url.searchParams.set(
        "detail",
        "scout" in section
          ? `${keyOf(section.scout)}.${section.key}`
          : keyOf(section.matchup),
      );
      if (game) url.searchParams.set("game", game);
    } else if ("example" in section) {
      check(
        this.staff && this.data.hone && this.data.plus && !this.actor.review,
      );
      url.searchParams.set("section", "example");
      url.searchParams.set("game", section.example);
      url.searchParams.set("detail", section.key);
    } else if ("findings" in section) {
      check(!this.staff && this.data.hone && this.data.plus);
      url.searchParams.set("section", "findings");
      url.searchParams.set("detail", section.findings);
    } else if ("camera" in section || "iceCamera" in section) {
      check(this.data.plus && !this.actor.review);
      url.searchParams.set("section", "camera");
      if ("iceCamera" in section)
        url.searchParams.set("detail", section.iceCamera);
      else url.searchParams.set("game", section.camera);
    } else if ("ice" in section) {
      check(this.data.plus && !this.actor.review);
      url.searchParams.set("section", "ice");
      url.searchParams.set("detail", section.ice);
    } else if ("reel" in section) {
      url.searchParams.set("section", "replays");
      url.searchParams.set("game", section.reel);
      url.searchParams.set("replay", String(section.replay));
      if (section.jersey) {
        check(this.data.plus && !this.actor.review);
        const { number, color } = section.jersey;
        url.searchParams.set("perspective", "player");
        url.searchParams.set("detail", `${number}.${color}`);
      }
    } else if ("focus" in section) {
      url.searchParams.set("section", "focus");
      url.searchParams.set("detail", section.focus);
      if (section.recording) url.searchParams.set("game", section.recording);
    } else if ("away" in section) {
      url.searchParams.set("section", "away");
      url.searchParams.set("detail", section.away);
      if (section.role) url.searchParams.set("role", section.role);
    } else if ("scrimmage" in section) {
      url.searchParams.set("section", "scrimmages");
      url.searchParams.set("game", section.scrimmage);
      if (section.number !== undefined)
        url.searchParams.set("detail", String(section.number));
      if (section.replay !== undefined)
        url.searchParams.set("replay", String(section.replay));
    } else if ("session" in section) {
      url.searchParams.set("section", "sessions");
      url.searchParams.set("detail", String(section.session));
    } else {
      url.searchParams.set("section", String(section.drill));
      url.searchParams.set("detail", section.group);
    }
    // Keep dated examples in the same view when Stride's default differs.
    const role = this.reviewPosition;
    if (role) {
      if (section === "watch") url.searchParams.set("detail", role);
      if (
        section === "review" ||
        section === "coaching" ||
        section === "replays" ||
        (typeof section === "object" && "focus" in section)
      )
        url.searchParams.set("role", role);
    }
    return link(label, url.href);
  }

  /** A page about the team. Its name is the first fact, unless the title has it. */
  page(title: string, lines: string[], rows: MessageRows, named = false) {
    // A public component or a modal without a private source must never edit the original.
    return privateMessage(
      ticket({
        say: title,
        facts: fitted(
          [named ? "" : escapeMarkdown(this.data.name), ...lines].filter(
            Boolean,
          ),
        ),
        above: rowsOfFour(keepOrder(rows)),
      }),
      this.context.i,
    );
  }

  /** The page with a picture on top. A drawn file cannot go with the answer, so it follows. */
  pictured(
    reply: { data: Message & { flags: number } },
    spec: PictureSpec | undefined,
  ): object {
    const { i, core } = this.context;
    if (!spec || !core.respond) return reply;
    const top = {
      type: 12 as const,
      items: [
        {
          media: { url: `attachment://${PICTURE_FILE}` },
          description: spec.alt,
        },
      ],
    };
    return privateMessage(
      {
        ...reply.data,
        components: [top, ...(reply.data.components ?? [])],
        pictures: [spec],
      },
      i,
      core.respond,
    );
  }

  stamp(extra: string | number = "") {
    const rev = this.practice.revision.toString(36);
    return extra === "" ? rev : `${rev}.${extra}`;
  }

  // Workshop.handle wraps the entire press. The nested ledger protects a
  // duplicate delivery without caching a roster, plan, review or old grant.
  once(write: () => void) {
    const { teamId, userId, staff } = this.actor;
    const { core, i } = this.context;
    runMutation(
      core.storage,
      "gameday_ops",
      JSON.stringify(["training", teamId, userId, staff, i.id]),
      () => {
        write();
        return true;
      },
    );
  }

  change(change: PracticeChange, expected = this.arg) {
    this.once(() => {
      const revision = this.arg.split(".")[0];
      check(
        revision === this.stamp() && this.arg === expected,
        "Your plan changed. Open it again.",
      );
      this.data.practice = applyPractice(
        this.sql,
        { ...this.actor, priorities: this.practice.priorities },
        this.practice.revision,
        change,
      );
    });
    if (change.op === "position") this.reload();
  }

  /** Kept in the run's own JSON: the plan's revision, and its ids, stand. */
  passed(drills: number) {
    this.once(() => notePassed(this.sql, this.actor, drills));
    this.reload();
  }

  update(write: () => void) {
    this.once(write);
    this.reload();
  }

  private reload() {
    this.reviewPosition = undefined;
    this.authorized = honeView(leagueOnly(this.sql), this.actor);
    this.data = positionView(this.authorized, this.staff);
  }

  dispute(game: string) {
    check(this.data.plus && !this.staff, "Review unavailable.");
    this.update(() => challenge(this.sql, this.actor, game));
  }
}
