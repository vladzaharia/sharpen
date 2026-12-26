import {
  GOING_EXPIRED,
  GOING_NO_SESSIONS,
  GOING_WEEK_ENDED,
  ICE_JERSEY,
  SCHEDULE_NOT_AVAILABLE,
} from "../copy";
import { today as clubToday, dateLabel } from "../core/game-clock";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { publicRinkPath } from "../core/rink-guides";
import {
  type Button,
  type Buttons,
  cut,
  list,
  name,
  only,
  pick,
  press,
  refusal,
  sentence,
  text,
  ticket,
} from "../discord/parts";
import { refused, refuse as refuseFor } from "../discord/refusals";
import { escapeMarkdown, webUrl } from "../discord-layout";
import { privateMessage } from "../discord-ui";
import { besides } from "../pictures/attach";
import type { Interaction, Message } from "../protocol";
import { suggestSweater } from "../team/coaching/ice-source";
import { refusalRows } from "../team/dm";
import type { ArenaWeek } from "./arena-week";
import {
  type GoingRole,
  goingGate,
  pickedSince,
  pickRefusal,
  type SessionOption,
  setPicks,
} from "./going";
import { PACKS } from "./packs/index";
import { arenaPostId, arenaWeekOf } from "./posts";
import {
  arenaVenues,
  dayLabel,
  goingButtonId,
  namesSheet,
  siteOf,
  timeId,
} from "./render";
import { kindChannel, spSettings } from "./settings";
import { localDate, mondayOf } from "./time";
import {
  called,
  club,
  dayNumber,
  few,
  type IceTime,
  kindName,
  ownSweater,
  plural,
  type Skating,
  shut,
  skatingOf,
  spotsOf,
  timesOf,
  upper,
  weekday,
  whenAt,
  whenOf,
} from "./times";
import type { SessionKind } from "./types";

/** Discord's most options in one select. */
const MOST = 25;
const PICKER =
  /^sp:(going|going-day|going-pick|dropin|dropin-day|dropin-pick|dropin-goalie):(\d{4}-\d{2}-\d{2}):([a-z0-9-]+)(?::(\d{4}-\d{2}-\d{2}))?(?::t([0-9a-z]{1,12}))?$/;
const ONE =
  /^sp:(go|goal|off):(sp|di):(\d{4}-\d{2}-\d{2}):([a-z0-9-]+):([0-9a-f]+)$/;

/** Every going control of either kind: the post's buttons, the day select and the time selects. */
export const isGoingId = (customId: string) =>
  /^sp:(?:(?:going|dropin)[-:]|(?:go|goal|off):)/.test(customId);

/** The id prefix of a kind's pickers. */
const PREFIX: Record<SessionKind, string> = {
  "stick-puck": "going",
  "drop-in": "dropin",
};
type Side = { core: Core; i: Interaction; user: string; now: number };

/** A refusal before the arena is known. */
export const refuse = (i: Interaction, title: string) =>
  privateMessage(refused(title, refusalRows(false)), i);

const another = (week: ArenaWeek, label?: string) =>
  press("another", goingButtonId(week.monday, week.rink.id, week.kind), {
    label,
  });
const site = (week: ArenaWeek) => press("site", siteOf(week));
/** The rink's guide, where there is one. */
function guide(week: ArenaWeek, times: IceTime[]): Button[] {
  const [first] = arenaVenues(
    week,
    times.map(({ session }) => session.surface),
  ).guides;
  return first
    ? [press("guide", webUrl(publicRinkPath(first[0].id, first[1]), ""))]
    : [];
}
const row = (...buttons: Button[]) => buttons as unknown as Buttons;
/** The private answer with the reader's own sweater beside its first line. */
const own = ({ core, user }: Side, message: Message) =>
  only(core.respond ? besides(message, ownSweater(core, user)) : message);

const seen = ({ core }: Side, week: ArenaWeek) =>
  `Everyone who can read <#${kindChannel(core, week.kind)}> sees it`;
const BOOKED = "Spots are booked at the arena";
const booked = (side: Side, week: ArenaWeek) =>
  `${seen(side, week)}. ${BOOKED}`;
/** Where to walk in, "Main Rink, rooms 1 and 3", at an arena with several sheets. */
const placeOf = (week: ArenaWeek, { session }: IceTime) => {
  if (!namesSheet(week, timesOf(week))) return;
  const rooms = (session.lockerRooms ?? "")
    .split(/\s*(?:&|,| and )\s*/)
    .filter(Boolean);
  return [
    session.surface && escapeMarkdown(session.surface),
    rooms.length && `room${rooms.length > 1 ? "s" : ""} ${list(rooms)}`,
  ]
    .filter(Boolean)
    .join(", ");
};
const goes = (time: IceTime, user: string) => club(time).includes(user);
/** The others who go. `write` leaves a name as typed where Discord shows plain text. */
const others = (
  time: IceTime,
  user: string,
  skating: Skating,
  write: (who: string) => string = name,
) =>
  few(
    called(
      club(time).filter((id) => id !== user),
      skating,
      write,
    ),
  );
const daysOf = (times: IceTime[], today: string) =>
  list([...new Set(times.map((time) => whenOf(time, today)))]);

/** The team jersey line for a skater whose own print Hone+ could match; else nothing. */
const jersey = ({ core, i, user }: Side, times: IceTime[]) =>
  times.some((time) => time.skate.includes(user)) &&
  suggestSweater(core, i.guild_id, user, i.member?.roles) &&
  ICE_JERSEY;

/** What was saved: one time and who else skates, or each time on a line. */
function saved(
  side: Side,
  week: ArenaWeek,
  times: IceTime[],
  stays?: string,
): Message {
  const { user, core } = side;
  const skating = skatingOf(core, week);
  const [one] = times;
  if (times.length === 1 && one) {
    const goal = one.inGoal.includes(user);
    const who = others(one, user, skating);
    const what = `${goal ? "in goal" : "going"} ${whenAt(one, week.today)}`;
    const more = club(one).length - 1;
    // The longest that stands as a first line.
    const say = [
      `You're ${what}${who && `, with ${who}`}`,
      `${upper(what)}, with ${who}`,
      `You're ${what}, with ${plural(more, "other")}`,
    ].find((line) => line.replace(/<@\d+>/g, "@member").length <= 60);
    return own(
      side,
      sentence({
        mark: "answer_in",
        say: say ?? `You're ${what}`,
        note: [
          placeOf(week, one),
          stays,
          booked(side, week),
          jersey(side, times),
        ]
          .filter(Boolean)
          .join("\n"),
        buttons: row(
          site(week),
          press("notgoing", timeId("off", week, one)),
          ...guide(week, [one]),
        ),
      }),
    );
  }
  const days = `You're going ${daysOf(times, week.today)}`;
  return own(
    side,
    sentence({
      mark: "answer_in",
      say:
        days.length <= 60
          ? days
          : `You're going ${plural(times.length, "time")} this week`,
      note: [
        ...times.map((time) => {
          const who = others(time, user, skating);
          return `${upper(whenAt(time, week.today))}${time.inGoal.includes(user) ? ", in goal" : ""}${who ? `, with ${who}` : ""}`;
        }),
        stays,
        booked(side, week),
        jersey(side, times),
      ]
        .filter(Boolean)
        .join("\n"),
      buttons: row(another(week), site(week), ...guide(week, times)),
    }),
  );
}

const notGoing = (side: Side, week: ArenaWeek, off: IceTime[]) =>
  own(
    side,
    sentence({
      mark: "answer_out",
      say: `You're not going ${daysOf(off, week.today)}`,
      note: "A spot you booked is still yours at the arena",
      buttons: row(another(week), site(week)),
    }),
  );

function unchanged(
  side: Side,
  week: ArenaWeek,
  mine: IceTime[],
  stays?: string,
) {
  const days = `Nothing changed. You go ${daysOf(mine, week.today)}`;
  return own(
    side,
    sentence({
      say: !mine.length
        ? "Nothing changed. You are not going this week"
        : days.length <= 60
          ? days
          : `Nothing changed. You go ${plural(mine.length, "time")} this week`,
      note: mine.length
        ? [upper(list(mine.map((time) => whenAt(time, week.today)))), stays]
            .filter(Boolean)
            .join("\n")
        : undefined,
      buttons: row(another(week)),
    }),
  );
}

const full = (week: ArenaWeek, time: IceTime) =>
  refuseFor(
    "ice_full",
    { when: upper(whenAt(time, week.today)) },
    {
      another: goingButtonId(week.monday, week.rink.id, week.kind),
      site: siteOf(week),
    },
  );
const late = (week: ArenaWeek, time: IceTime) =>
  refuseFor(
    "ice_started",
    { when: upper(whenOf(time, week.today)), at: time.clock },
    { another: goingButtonId(week.monday, week.rink.id, week.kind) },
  );
const outdated = (week: ArenaWeek) =>
  refusal({
    say: "This list is out of date. Nothing was saved",
    buttons: row(another(week, "Open it again")),
  });

/** Why the arena's week can't be acted on, with the way on. */
function closed(
  { core, i, now }: Side,
  why: string,
  rinkId: string | undefined,
  kind: SessionKind,
  again: string,
): Message {
  const { area } = spSettings(core.storage.sql);
  const pack = area ? PACKS[area] : undefined;
  const rink = pack?.rinks.find(({ id }) => id === rinkId);
  if (!pack || !rink || why === GOING_EXPIRED)
    return refused(GOING_EXPIRED, refusalRows(false));
  const url = siteOf({ rink, kind });
  if (why === SCHEDULE_NOT_AVAILABLE)
    return refuseFor(
      "ice_unread",
      { rink: rink.short ?? rink.name },
      { again, site: url },
    );
  if (why === GOING_WEEK_ENDED) {
    const monday = mondayOf(localDate(Math.floor(now / 1000), pack.timeZone));
    const post = core.storage.sql
      .exec<{ channel_id: string; message_id: string }>(
        "SELECT channel_id, message_id FROM posts WHERE id = ? AND active = 1 AND message_id IS NOT NULL",
        arenaPostId(kind, monday, rink.id),
      )
      .toArray()[0];
    return refusal({
      say: "That week is over. Nothing was saved",
      buttons: row(
        post && i.guild_id
          ? press(
              "week",
              `https://discord.com/channels/${i.guild_id}/${post.channel_id}/${post.message_id}`,
            )
          : press("site", url),
      ),
    });
  }
  return refusal({
    say: "No times are left this week. Nothing was saved",
    buttons: row(press("site", url)),
  });
}

/** The private list of times to go to: the day first when there are more than one select holds. */
function picker(
  side: Side,
  week: ArenaWeek,
  options: SessionOption[],
  day?: string,
): Message {
  const { user } = side;
  const { monday, today, kind, rink } = week;
  const offers = new Map(options.map((option) => [option.key, option]));
  const times = timesOf(week).filter((time) => {
    const option = offers.get(time.key);
    return option && (option.roles.length || goes(time, user));
  });
  const id = (action: string, date?: string) =>
    `sp:${PREFIX[kind]}${action}:${monday}:${rink.id}${date ? `:${date}` : ""}`;
  const days = [...new Set(times.map(({ date }) => date))];
  const chosen =
    times.length > MOST && day && days.includes(day) ? day : undefined;
  if (times.length > MOST && !chosen)
    return own(
      side,
      ticket({
        say: "Which day?",
        above: [
          pick(
            id("-day"),
            "Pick a day",
            days.map((date) => {
              const all = timesOf(week).filter(
                (time) => time.date === date && !time.started,
              );
              const mine = all.filter((time) => goes(time, user)).length;
              const first = all[0] as IceTime;
              const when = whenOf(first, today);
              return {
                value: date,
                label:
                  date === today
                    ? `${upper(when)}, ${dateLabel(date, clubToday())}`
                    : dayLabel(date),
                note: [
                  plural(all.length, "time"),
                  mine ? `you go to ${mine}` : all.every(shut) && "all full",
                ]
                  .filter(Boolean)
                  .join(", "),
              };
            }),
          ),
          { type: 1, components: [site(week), ...guide(week, times)] },
        ],
      }),
    );
  // Every place is taken and none of these times is the reader's.
  if (!times.length)
    return own(
      side,
      sentence({
        say: `${kindName(kind)} is full this week`,
        buttons: row(site(week), ...guide(week, timesOf(week))),
      }),
    );
  const shown = chosen ? times.filter(({ date }) => date === chosen) : times;
  const skating = skatingOf(side.core, week);
  const sheets = namesSheet(week, shown);
  // A list names when it was made, so that it decides nothing picked since.
  const made = `:t${side.now.toString(36)}`;
  const select = (role: GoingRole, action: string) => {
    const mine = (time: IceTime) =>
      (role === "goalie" ? time.inGoal : time.skate).includes(user);
    const open = shown.filter((time) => {
      const option = offers.get(time.key);
      return option && !pickRefusal(week, option, user, role);
    });
    return open.length
      ? [
          {
            type: 1 as const,
            components: [
              {
                type: 3 as const,
                custom_id: `${id(action, chosen)}${made}`,
                placeholder: "Pick your times",
                min_values: 0,
                max_values: open.length,
                options: open.map((time) => {
                  const who = others(time, user, skating, cut);
                  const most = club(time).filter((one) => one !== user).length;
                  const note = [
                    upper(spotsOf(time, kind)),
                    time.audience,
                    who && `${who} ${most > 1 ? "go" : "goes"}`,
                  ]
                    .filter(Boolean)
                    .join(", ");
                  return {
                    label: cut(
                      [
                        `${weekday(time.date)} ${dayNumber(time.date)}`,
                        time.clock,
                        sheets && time.session.surface,
                        time.name,
                      ]
                        .filter(Boolean)
                        .join(", "),
                      100,
                    ),
                    value: time.key,
                    ...(note && { description: cut(note, 100) }),
                    ...(mine(time) && { default: true }),
                  };
                }),
              },
            ],
          },
        ]
      : [];
  };
  const skate = select("skater", "-pick");
  const goal = kind === "drop-in" ? select("goalie", "-goalie") : [];
  return own(
    side,
    ticket({
      say:
        kind === "drop-in"
          ? "Which Drop-ins are you going to?"
          : "Which times are you going to?",
      note: [seen(side, week), jersey(side, shown)].filter(Boolean).join("\n"),
      above: [
        ...(kind === "drop-in" && skate.length
          ? [text("**As a skater**")]
          : []),
        ...skate,
        ...(goal.length ? [text("**In goal**"), ...goal] : []),
        {
          type: 1,
          components: [
            ...(chosen ? [press("days", id(""))] : []),
            site(week),
            ...guide(week, shown),
          ],
        },
      ],
    }),
  );
}

/** Saves one time for a member and answers with what stands after it. */
function pressOne(
  side: Side,
  week: ArenaWeek,
  options: SessionOption[],
  action: string,
  tag: string,
): Message {
  const { core, user, now } = side;
  const { monday, rink, kind } = week;
  const time = timesOf(week).find((one) => one.tag === tag);
  if (!time) return outdated(week);
  if (time.started) return late(week, time);
  const option = options.find(({ key }) => key === time.key);
  if (!option) return outdated(week);
  const off = action === "off";
  if (off && !goes(time, user))
    return unchanged(
      side,
      week,
      timesOf(week).filter((one) => !one.started && goes(one, user)),
    );
  const role = action === "goal" ? "goalie" : "skater";
  if (!off && pickRefusal(week, option, user, role)) return full(week, time);
  const picked = off ? [] : [time.key];
  setPicks(
    core,
    monday,
    rink.id,
    user,
    [time.key],
    picked,
    now,
    kind,
    role === "goalie" ? picked : [],
  );
  const after = again(side, week);
  const stands = timesOf(after).find((one) => one.tag === tag) as IceTime;
  return off ? notGoing(side, after, [stands]) : saved(side, after, [stands]);
}
/** The same week with the picks as they stand now. */
const again = ({ core, now }: Side, week: ArenaWeek) => {
  const { area } = spSettings(core.storage.sql);
  return (
    (area &&
      arenaWeekOf(core, area, week.monday, week.rink.id, now, week.kind)) ||
    week
  );
};

/** Saves the times of one list. The times on offer come from the id and the stored week, never from the payload. */
function pressList(
  side: Side,
  week: ArenaWeek,
  options: SessionOption[],
  values: string[],
  goalie: boolean,
  day?: string,
  made?: string,
): Message {
  const { core, user, now } = side;
  const { monday, rink, kind } = week;
  const before = timesOf(week);
  const known = new Map(before.map((time) => [time.key, time]));
  const offers = new Map(options.map((option) => [option.key, option]));
  const offered = before
    .filter(({ key, date }) => offers.has(key) && (!day || date === day))
    .map(({ key }) => key);
  for (const key of values) {
    const time = known.get(key);
    if (time?.started) return late(week, time);
    const option = offers.get(key);
    if (!time || !option || !offered.includes(key)) return outdated(week);
    if (pickRefusal(week, option, user, goalie ? "goalie" : "skater"))
      return full(week, time);
  }
  // Each list sets its own role; a time chosen here moves out of the other one.
  const kept =
    kind === "drop-in"
      ? offered.filter((key) => {
          const time = known.get(key) as IceTime;
          return (
            !values.includes(key) &&
            (goalie ? time.skate : time.inGoal).includes(user)
          );
        })
      : [];
  const since = made
    ? pickedSince(
        core.storage.sql,
        monday,
        rink.id,
        user,
        Number.parseInt(made, 36),
      )
    : new Set<string>();
  // Picked after the list was made and left unticked in it: it stays.
  const later = offered.filter(
    (key) => since.has(key) && !values.includes(key) && !kept.includes(key),
  );
  const changed = setPicks(
    core,
    monday,
    rink.id,
    user,
    offered,
    [...values, ...kept, ...later],
    now,
    kind,
    goalie ? [...values, ...later] : kept,
  );
  const after = again(side, week);
  const mine = timesOf(after).filter(
    (time) => !time.started && goes(time, user),
  );
  const left = mine.filter((time) => later.includes(time.key));
  const stays = left.length
    ? `${upper(list(left.map((time) => whenAt(time, week.today))))} ${left.length > 1 ? "stay" : "stays"} on, picked after this list`
    : undefined;
  if (!changed) return unchanged(side, after, mine, stays);
  return mine.length
    ? saved(side, after, mine, stays)
    : notGoing(
        side,
        after,
        before.filter((time) => !time.started && goes(time, user)),
      );
}

/** Answers a going control: one press saves one time, the lists save theirs, and the rest only show. */
export function routeGoing(core: Core, i: Interaction, user: string): object {
  const custom = i.data?.custom_id ?? "";
  const side: Side = { core, i, user, now: Date.now() };
  const answer = (message: Message) =>
    message.pictures && core.respond
      ? core.respond(message)
      : privateMessage(message, i);
  const one = ONE.exec(custom);
  const listed = PICKER.exec(custom);
  if (!one && !listed) return refuse(i, GOING_EXPIRED);
  const [action = "", monday = "", rinkId = ""] = one
    ? [one[1], one[3], one[4]]
    : [listed?.[1], listed?.[2], listed?.[3]];
  const kind: SessionKind =
    one?.[2] === "di" || action.startsWith("dropin") ? "drop-in" : "stick-puck";
  const save = one || /-(pick|goalie)$/.test(action);
  const run = (): object => {
    const gate = goingGate(core, monday, rinkId, kind, side.now);
    if ("refusal" in gate) {
      // A single press names a time, so its own words say it has started.
      const { area } = spSettings(core.storage.sql);
      const week =
        one && area && gate.refusal === GOING_NO_SESSIONS
          ? arenaWeekOf(core, area, monday, rinkId, side.now, kind)
          : null;
      return answer(
        week
          ? pressOne(side, week, [], action, one?.[5] ?? "")
          : closed(
              side,
              gate.refusal,
              gate.rinkId,
              kind,
              // A button sends no times: a list's save is tried again from the list.
              !one && save ? goingButtonId(monday, rinkId, kind) : custom,
            ),
      );
    }
    const { week, options } = gate;
    if (one) return answer(pressOne(side, week, options, action, one[5] ?? ""));
    const values = i.data?.values ?? [];
    return answer(
      save
        ? pressList(
            side,
            week,
            options,
            values,
            action.endsWith("-goalie"),
            listed?.[4],
            listed?.[5],
          )
        : picker(side, week, options, values[0]),
    );
  };
  return save
    ? runMutation(core.storage, "mutations", `sp-int:${i.id}`, run)
    : run();
}
