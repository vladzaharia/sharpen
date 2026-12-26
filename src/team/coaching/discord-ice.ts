import {
  counted,
  GOING,
  KIND_NAMES,
  UPLOAD_GOALIE_CLIP,
  YOUR_CREDITS,
} from "../../copy";
import { clock, dayLabel } from "../../core/game-clock";
import { creditWords } from "../../credits/catalog";
import type { Payer } from "../../credits/film";
import { creditBalance } from "../../credits/ledger";
import { escapeMarkdown } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import type { MessageRows } from "../../protocol";
import { filmClock } from "../film-facts";
import {
  likelyRinkFilmMinutes,
  longSession,
  tightFilm,
} from "./budget-pricing";
import { check, keyOf, row, type Training } from "./discord-controls";
import { label } from "./discord-sessions";
import {
  type IceCatalog,
  type IcePreview,
  type IcePrint,
  type IceSession,
  iceHighlights,
  iceJumps,
} from "./ice-api";
import { printed } from "./ice-prints";
import { iceCatalog, iceChange } from "./ice-service";
import { printKey, printLabel, validColor } from "./replay-print";
import { outcome } from "./video-status";

const unavailable = "Open ice is unavailable.";
const changed = "Session changed. Choose it again.";
const expired = "Request expired. Check the session again.";
const moved = "Jerseys changed. Choose again.";
const pageSize = 25;
const nobody = "nobody";
const payerName = (p: Payer) => (p === "team" ? "Team credits" : YOUR_CREDITS);

function details(c: Training, s: IceSession) {
  return [
    `${textEmoji("rink")} ${escapeMarkdown(s.venue)} · ${escapeMarkdown(s.surface)}`,
    `${KIND_NAMES[s.kind]} · ${c.when(s.startsAt)} to ${clock(s.endsAt, c.zone(s.startsAt), "context")}`,
    s.going ? `${textEmoji("answer_in")} ${GOING}` : "",
  ];
}

function picker(c: Training, events: IceSession[]) {
  const index = c.arg ? events.findIndex((s) => s.id === c.arg) : 0;
  check(index >= 0, changed);
  const page = Math.floor(index / pageSize) * pageSize;
  const options = events.slice(page, page + pageSize).map((s) => ({
    label: `${KIND_NAMES[s.kind]} · ${dayLabel(s.startsAt, Date.now() / 1000)} · ${clock(s.startsAt)}–${clock(s.endsAt)} PT`,
    description: [
      s.going && GOING,
      s.status && outcome(s.status, s),
      s.venue,
      s.surface,
    ]
      .filter(Boolean)
      .join(" · "),
    value: s.id,
  }));
  const newer = events[page - pageSize];
  const older = events[page + pageSize];
  return c.page("Open ice", options.length ? [] : ["No recent sessions"], [
    ...(options.length
      ? [c.select("ice-session", "Choose a session", options)]
      : []),
    row(
      ...(newer ? [c.button("ice-page", "Newer sessions", newer.id)] : []),
      ...(older ? [c.button("ice-page", "Older sessions", older.id)] : []),
      c.button("ice-refresh", "Refresh"),
      c.home,
    ),
  ]);
}

// The first digest only locates a session. Match the whole choice against
// the current projection, including the exact jersey and recording edition.
function choice(c: Training, s: IceSession, p: IcePrint, action: string) {
  const { guildId, teamId, userId, personId, staff } = c.actor;
  return `${keyOf(s.id)}.${keyOf([
    guildId,
    teamId,
    userId,
    personId,
    staff,
    s.id,
    s.replay,
    s.version ?? s.assign,
    p.number,
    p.color,
    p.at,
    p.mine,
    p.taken,
    action,
  ])}`;
}

const jersey = (p: IcePrint) => printLabel(printKey(p.number, p.color));
function jerseys(s: IceSession) {
  if (!s.replay) return [];
  return (s.prints ?? [])
    .filter(
      (p) =>
        validColor(p.color) &&
        printed(p.number) &&
        Number.isFinite(p.at) &&
        p.at >= 0 &&
        p.at < s.endsAt - s.startsAt,
    )
    .toSorted((a, b) => Number(!!b.mine) - Number(!!a.mine));
}

function canChange(s: IceSession, p: IcePrint) {
  return (
    !!s.version && !p.taken && (!!p.mine || !s.prints?.some((q) => q.mine))
  );
}

// Who has a jersey, for a Captain or Alternate. Someone off the roster has no name here.
const wornBy = (c: Training, p: IcePrint) => {
  const name =
    p.wearer && c.practice.roster.find((x) => x.id === p.wearer)?.name;
  return [
    !p.mine && (name || (p.taken && "Already matched")),
    p.unsure && "Not confirmed",
  ];
};

// Captains and Alternates only: they say who wore a jersey, or that nobody did. Nobody has two in one session.
function wearers(c: Training, s: IceSession, p: IcePrint, page: number) {
  const self = c.actor.personId;
  const others = new Set(
    jerseys(s)
      .filter((q) => q !== p)
      .map((q) => (q.mine ? self : q.wearer)),
  );
  const options = [
    ...(p.taken || p.mine ? [{ label: "Nobody", value: nobody }] : []),
    ...c.practice.roster
      .filter((person) => !others.has(person.id))
      .map((person) => ({
        label: label(person),
        value: person.id,
        ...(person.id === self && { description: "You" }),
      })),
  ];
  const shown = options.slice(page * pageSize, (page + 1) * pageSize);
  check(shown.length || !page, changed);
  if (!shown.length) return [];
  const turn = (name: string, to: number) =>
    c.button("ice-people", name, `${choice(c, s, p, "people")}.${to}`);
  const turns = [
    ...(page ? [turn("Previous players", page - 1)] : []),
    ...((page + 1) * pageSize < options.length
      ? [turn("More players", page + 1)]
      : []),
  ];
  return [
    c.select("ice-assign", "Worn by", shown, choice(c, s, p, "assign")),
    ...(turns.length ? [row(...turns)] : []),
  ];
}

function session(
  c: Training,
  s: IceSession,
  anchor?: IcePrint,
  selected = false,
  people = 0,
) {
  const prints = jerseys(s);
  const mine = prints.find((p) => p.mine);
  const lines = details(c, s);
  const rows: MessageRows = [];
  const links = [c.open("Open session", { ice: s.id })];
  if (s.replay)
    links.push(c.open("Watch replay", { reel: s.replay, replay: 0 }));
  if (s.status) lines.push(outcome(s.status, s));
  if (s.status && s.paid) lines.push(payerName(s.paid));
  const review = [
    s.reviewed !== undefined && counted(s.reviewed, "clip"),
    s.reviewedSeconds !== undefined &&
      `${filmClock(s.reviewedSeconds)} reviewed`,
    s.observations !== undefined && counted(s.observations, "observation"),
  ]
    .filter(Boolean)
    .join(" · ");
  if (review) lines.push(`**Shared review** · ${review}`);
  if (mine && !(selected && anchor === mine))
    lines.push(`**Your jersey** · ${jersey(mine)}`);
  if (mine && s.personal !== undefined)
    lines.push(`**Personal coaching** · ${counted(s.personal, "observation")}`);
  const highlights = iceHighlights(s);
  for (const { name, total, example } of highlights.slice(0, 3)) {
    lines.push(
      [`**${name}**`, total, example?.total].filter(Boolean).join(" · "),
    );
  }
  const example = highlights.find((h) => h.example)?.example;
  if (!selected && example && s.replay)
    links.push(
      c.open("My example", {
        reel: s.replay,
        replay: example.start,
        jersey: example.wearer,
      }),
    );

  if (prints.length) {
    const index = anchor ? prints.indexOf(anchor) : 0;
    check(index >= 0, changed);
    const start = Math.floor(index / pageSize) * pageSize;
    const options = prints.slice(start, start + pageSize).map((p) => ({
      label: jersey(p),
      description: [
        filmClock(Math.floor(p.at)),
        p.mine && "Your jersey",
        ...wornBy(c, p),
      ]
        .filter(Boolean)
        .join(" · "),
      value: choice(c, s, p, "pick"),
      default: selected && p === anchor,
    }));
    rows.push(c.select("ice-jersey", "Choose a jersey", options, s.id));
    const previous = prints[start - pageSize];
    const more = prints[start + pageSize];
    if (previous || more)
      rows.push(
        row(
          ...(previous
            ? [
                c.button(
                  "ice-more",
                  "Previous jerseys",
                  choice(c, s, previous, "page"),
                ),
              ]
            : []),
          ...(more
            ? [c.button("ice-more", "More jerseys", choice(c, s, more, "page"))]
            : []),
        ),
      );
  }
  const actions = [];
  if (selected && anchor && s.replay) {
    lines.push(
      [
        `**${anchor.mine ? "Your jersey · " : ""}${jersey(anchor)}**`,
        filmClock(Math.floor(anchor.at)),
        ...wornBy(c, anchor).map((x) => x && escapeMarkdown(x)),
      ]
        .filter(Boolean)
        .join(" · "),
    );
    const times = iceJumps(anchor, s.endsAt - s.startsAt);
    for (const at of times)
      links.push(
        c.open(
          times.length === 1
            ? "Jump to jersey"
            : `Watch ${filmClock(Math.floor(at))}`,
          {
            reel: s.replay,
            replay: at,
            jersey: anchor,
          },
        ),
      );
    const assigns = c.staff && !!s.assign;
    if (assigns) {
      lines.push(
        "Only the player, Captains and Alternates can see the coaching for this jersey.",
      );
      rows.push(...wearers(c, s, anchor, people));
    }
    if (canChange(s, anchor)) {
      const verb = anchor.mine ? "unmatch" : "match";
      if (anchor.mine)
        lines.push("This removes your match for this recording.");
      else if (!assigns)
        lines.push(
          "Only you, Captains and Alternates can see your coaching for this jersey.",
        );
      actions.push(
        c.button(
          `ice-${verb}`,
          anchor.mine ? "Remove my match" : "Match my jersey",
          choice(c, s, anchor, verb),
          anchor.mine ? 4 : 1,
        ),
      );
    } else if (!anchor.taken && mine && s.version)
      lines.push("Remove your match before choosing another jersey.");
    actions.push(c.button("ice-back", "Back to session", s.id));
  } else {
    if (s.requestable)
      actions.push({
        ...c.button("ice-ask", "Review request", s.id, 1),
        ...(s.long && { disabled: true }),
      });
    if (s.long) lines.push(longSession);
    if (s.goalieCamera)
      links.push(
        c.open(
          s.goalieCamera === "upload" ? UPLOAD_GOALIE_CLIP : "Goalie clips",
          { iceCamera: s.id },
        ),
      );
    if (!s.status && !s.requestable && !s.replay && !s.goalieCamera)
      lines.push("Review unavailable");
    actions.push(c.button("ice-session", "Refresh", s.id));
  }
  rows.push(
    row(...actions, c.button("ice-page", "Sessions", s.id)),
    row(...links),
  );
  const panel = c.page("Open ice", lines, rows);
  if (s.replay) panel.data.flags |= 1 << 2; // Suppress embeds.
  return panel;
}

// Keep one short-lived preview per account and team in the Workshop's
// pruned ledger. Neither the server confirmation nor any jersey data goes
// into a component id. A replay of an older press cannot re-arm it.
type Pending = {
  request: IcePreview;
  interaction: string;
  scope: string;
};
function pendingKey(c: Training) {
  const { guildId, teamId, userId } = c.actor;
  return JSON.stringify(["ice-preview", guildId, teamId, userId]);
}
function pending(c: Training, s: IceSession) {
  const saved = c.sql
    .exec<{ result: string }>(
      "SELECT result FROM gameday_ops WHERE id=? AND created_at>?",
      pendingKey(c),
      (c.actor.now - 15 * 60) * 1000,
    )
    .toArray()[0];
  check(saved, expired);
  const value = JSON.parse(saved.result) as Pending;
  check(
    value.scope === keyOf([c.actor.personId, c.staff]) &&
      value.request.teamId === c.actor.teamId &&
      value.request.sessionId === s.id,
    expired,
  );
  return value;
}

function token(p: IcePreview) {
  return `${keyOf(p.sessionId)}.${keyOf([p.id, p.confirmation])}`;
}

// What each account would have left, so the choice says what it costs.
function payerSelect(c: Training, request: IcePreview, arg: string) {
  const { teamId, userId: own, now } = c.actor;
  const option = (value: Payer, label: string) => {
    const { available } = creditBalance(
      c.sql,
      { teamId, userId: value === "team" ? null : own },
      now,
    );
    const short = request.credits - available;
    return {
      short: short > 0,
      option: {
        label,
        value,
        description:
          short > 0 ? `${short} short` : `${available - request.credits} left`,
        default: value === request.payer,
      },
    };
  };
  const choices = [
    option("team", "Team credits"),
    option("player", YOUR_CREDITS),
  ];
  return {
    short: choices.some((x) => x.short && x.option.default),
    row: c.select(
      "ice-payer",
      "Credits from",
      choices.map((x) => x.option),
      arg,
    ),
  };
}

// A Captain or Alternate who names a payer replaces the question they are on.
function preview(c: Training, s: IceSession, payer?: Payer) {
  check(s.requestable, changed);
  const { core, i } = c.context;
  c.once(() => {
    if (payer) check(token(pending(c, s).request) === c.arg, expired);
    const id = crypto.randomUUID();
    const request = iceChange(core, c.actor, {
      action: "preview",
      sessionId: s.id,
      id,
      ...(payer && { payer }),
    });
    check(
      "confirmation" in request &&
        request.id === id &&
        request.teamId === c.actor.teamId &&
        request.sessionId === s.id,
      changed,
    );
    const value: Pending = {
      request,
      interaction: i.id,
      scope: keyOf([c.actor.personId, c.staff]),
    };
    c.sql.exec(
      "INSERT OR REPLACE INTO gameday_ops(id,result,created_at) VALUES(?,?,?)",
      pendingKey(c),
      JSON.stringify(value),
      c.actor.now * 1000,
    );
  });
  const { request, interaction } = pending(c, s);
  check(interaction === i.id, expired);
  if (request.duplicate)
    return c.page("Already requested", details(c, s), [
      row(c.button("ice-back", "Back to session", s.id)),
    ]);
  const arg = token(request);
  const payers = c.staff ? payerSelect(c, request, arg) : undefined;
  const run = c.button("ice-run", "Request review", arg, 1);
  return c.page(
    "Request a review?",
    [
      ...details(c, s),
      payers
        ? creditWords(request.credits)
        : `${creditWords(request.credits)} · ${payerName(request.payer)}`,
      `${request.minutes} min of video · Up to ${counted(request.clips, "clip")}`,
      ...(request.minutes > likelyRinkFilmMinutes ? [tightFilm] : []),
      "The whole team can watch the recording and see the shared review.",
      "Only you, Captains and Alternates can see your personal coaching.",
    ],
    [
      ...(payers ? [payers.row] : []),
      row(
        c.button("ice-cancel", "Cancel", arg),
        payers?.short ? { ...run, disabled: true } : run,
      ),
    ],
  );
}

function current(c: Training, catalog: IceCatalog, id: string) {
  const s = catalog.events.find((event) => event.id === id);
  check(catalog.teamId === c.actor.teamId && s, changed);
  return s;
}

function finish(c: Training, s: IceSession, action: string) {
  let updated: IceCatalog | undefined;
  c.once(() => {
    const { core } = c.context;
    if (action === "ice-run" || action === "ice-cancel") {
      const { request } = pending(c, s);
      check(!request.duplicate && token(request) === c.arg, expired);
      c.sql.exec("DELETE FROM gameday_ops WHERE id=?", pendingKey(c));
      if (action === "ice-cancel") return;
      const { id, sessionId, confirmation } = request;
      const result = iceChange(core, c.actor, {
        action: "run",
        id,
        sessionId,
        confirmation,
        ...(c.staff && { payer: request.payer }),
      });
      check("events" in result, changed);
      updated = result;
      return;
    }
    const verb = action === "ice-match" ? "match" : "unmatch";
    const p = jerseys(s).find((item) => choice(c, s, item, verb) === c.arg);
    check(
      p && s.version && canChange(s, p) && !!p.mine === (verb === "unmatch"),
      moved,
    );
    const result = iceChange(core, c.actor, {
      action: verb,
      sessionId: s.id,
      number: p.number,
      color: p.color,
      version: s.version,
    });
    check("events" in result, changed);
    updated = result;
  });
  return session(c, updated ? current(c, updated, s.id) : s);
}

// The jersey stays open with its new wearer, so the next choice undoes this one.
function assign(c: Training, s: IceSession) {
  const p = jerseys(s).find((item) => choice(c, s, item, "assign") === c.arg);
  let updated: IceCatalog | undefined;
  c.once(() => {
    check(p && s.assign && c.value, moved);
    const result = iceChange(c.context.core, c.actor, {
      action: "assign",
      sessionId: s.id,
      number: p.number,
      color: p.color,
      version: s.assign,
      person: c.value === nobody ? null : c.value,
    });
    check("events" in result, changed);
    updated = result;
  });
  const now = updated ? current(c, updated, s.id) : s;
  const same = jerseys(now).find(
    (q) => q.number === p?.number && q.color === p.color,
  );
  return session(c, now, same, !!same);
}

export function iceAction(c: Training, action: string) {
  const { core, i } = c.context;
  check(c.data.plus && !c.actor.review && i.type === 3, unavailable);
  const select =
    action === "ice-jersey" ||
    action === "ice-payer" ||
    action === "ice-assign" ||
    (action === "ice-session" && !c.arg);
  check(select ? i.data?.values?.length === 1 && c.value : !i.data?.values);
  const catalog = iceCatalog(core, c.actor);
  check(catalog.teamId === c.actor.teamId, unavailable);
  switch (action) {
    case "ice":
    case "ice-page":
    case "ice-refresh":
      return picker(c, catalog.events);
    case "ice-session":
    case "ice-back":
      return session(c, current(c, catalog, c.value ?? c.arg));
    case "ice-jersey": {
      const s = current(c, catalog, c.arg);
      const p = jerseys(s).find(
        (item) => choice(c, s, item, "pick") === c.value,
      );
      check(p, changed);
      return session(c, s, p, true);
    }
  }
  check((i.message?.flags ?? 0) & 64);
  if (action === "ice-ask") return preview(c, current(c, catalog, c.arg));
  const [locator] = c.arg.split(".");
  const s = catalog.events.find((event) => keyOf(event.id) === locator);
  check(s, changed);
  if (action === "ice-payer") {
    check(c.staff && (c.value === "team" || c.value === "player"), changed);
    return preview(c, s, c.value);
  }
  if (action === "ice-more") {
    const p = jerseys(s).find((item) => choice(c, s, item, "page") === c.arg);
    check(p, changed);
    return session(c, s, p);
  }
  if (action === "ice-assign") {
    check(c.staff, changed);
    return assign(c, s);
  }
  if (action === "ice-people") {
    const [, , page] = c.arg.split(".");
    const p = jerseys(s).find(
      (item) => `${choice(c, s, item, "people")}.${page}` === c.arg,
    );
    check(c.staff && p && /^\d{1,2}$/.test(page ?? ""), changed);
    return session(c, s, p, true, Number(page));
  }
  check(["ice-run", "ice-cancel", "ice-match", "ice-unmatch"].includes(action));
  return finish(c, s, action);
}
