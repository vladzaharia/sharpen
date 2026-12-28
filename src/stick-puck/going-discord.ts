import {
  GOING,
  GOING_EXPIRED,
  GOING_NO_SESSIONS,
  GOING_WEEK_ENDED,
  I_WENT,
  ICE_JERSEY,
  ICE_NOT_STARTED,
  IN_GOAL_THEN,
  SCHEDULE_NOT_AVAILABLE,
  TIMES_AHEAD,
  TIMES_I_WENT_TO,
  WENT,
} from "../copy";
import { today as clubToday, dateLabel, dayOfDate } from "../core/game-clock";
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
import { postedGear } from "./labels";
import { PACKS } from "./packs/index";
import { arenaWeekOf, rinksOf, weekPostId } from "./posts";
import {
  arenaVenues,
  dayLabel,
  goingButtonId,
  goingWeekId,
  namesSheet,
  pastButtonId,
  siteOf,
  timeId,
  wentWeekId,
} from "./render";
import { kindChannel, spSettings } from "./settings";
import { addDays, localDate, mondayOf } from "./time";
import {
  called,
  club,
  few,
  type IceTime,
  kindName,
  lineOf,
  ownSweater,
  plural,
  pressAt,
  type Skating,
  shut,
  skatingOf,
  spotsOf,
  timesOf,
  upper,
  wentAt,
  wentTimes,
  whenAt,
  whenOf,
} from "./times";
import type { SessionKind } from "./types";

/** A kind's name that a narrow screen does not break, for a question that names it. */
const unbroken = (kind: SessionKind) =>
  kindName(kind).replaceAll(" ", "\u00a0");
/** Discord's most options in one select. */
const MOST = 25;
const PICKER =
  /^sp:(going|going-day|going-pick|dropin|dropin-day|dropin-pick|dropin-goalie|dropin-past|going-past|going-went|dropin-went|dropin-wentgoal):(\d{4}-\d{2}-\d{2}):([a-z0-9-]+)(?::(\d{4}-\d{2}-\d{2}))?(?::t([0-9a-z]{1,12}))?$/;
const ONE =
  /^sp:(go|goal|off|went|wasgoal):(sp|di):(\d{4}-\d{2}-\d{2}):([a-z0-9-]+):([0-9a-f]+)$/;
/** The two buttons of a week's post and the "Which rink?" each may open. */
const WEEK = /^sp:ice-(going|went)(-rink2?)?:(sp|di):(\d{4}-\d{2}-\d{2})$/;

/** Every going control of either kind: the post's buttons, the day select and the time selects. */
export const isGoingId = (customId: string) =>
  /^sp:(?:(?:going|dropin)[-:]|ice-(?:going|went)[-:]|(?:go|goal|off|went|wasgoal):)/.test(
    customId,
  );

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
/** After "I went" the way on leads to the other times that were. */
const anotherPast = (week: ArenaWeek) =>
  press("another", pastButtonId(week), { label: TIMES_I_WENT_TO });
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
      `You’re ${what}${who && `, with ${who}`}`,
      `${upper(what)}, with ${who}`,
      `You’re ${what}, with ${plural(more, "other")}`,
    ].find((line) => line.replace(/<@\d+>/g, "@member").length <= 60);
    return own(
      side,
      sentence({
        mark: "answer_in",
        say: say ?? `You’re ${what}`,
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
  const days = `You’re going ${daysOf(times, week.today)}`;
  return own(
    side,
    sentence({
      mark: "answer_in",
      say:
        days.length <= 60
          ? days
          : `You’re going ${plural(times.length, "time")} this week`,
      note: [
        ...times.map((time) => {
          const who = others(time, user, skating);
          return `${lineOf(whenAt(time, week.today))}${time.inGoal.includes(user) ? ", in goal" : ""}${who ? `, with ${who}` : ""}`;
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
      say: `You’re not going ${daysOf(off, week.today)}`,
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
  return own(
    side,
    sentence({
      say: "Nothing changed",
      note: [
        mine.length
          ? `You go ${list(mine.map((time) => whenAt(time, week.today)))}`
          : "You’re not going this week",
        stays,
      ]
        .filter(Boolean)
        .join("\n"),
      buttons: row(another(week)),
    }),
  );
}

/** The times that were, each on a line, and who else went. */
function savedWent(side: Side, week: ArenaWeek, times: IceTime[]): Message {
  const { user, core } = side;
  const skating = skatingOf(core, week);
  const [one] = times;
  const alone = times.length === 1 && one;
  const goal = alone ? alone.inGoal.includes(user) : false;
  const said = alone
    ? `You ${goal ? "were in goal" : "went"} ${wentAt(alone, week.today)}`
    : `You went ${plural(times.length, "time")}`;
  const who = alone && others(alone, user, skating);
  const long = `${said}, with ${who}`;
  const fits = long.replace(/<@\d+>/g, "@member").length <= 60;
  return own(
    side,
    sentence({
      mark: "answer_in",
      say: who && fits ? long : said,
      note: [
        ...(alone
          ? [who && !fits && `With ${who}`]
          : times.map((time) => {
              const met = others(time, user, skating);
              return `${lineOf(wentAt(time, week.today))}${time.inGoal.includes(user) ? ", in goal" : ""}${met ? `, with ${met}` : ""}`;
            })),
        seen(side, week),
      ]
        .filter(Boolean)
        .join("\n"),
      buttons: row(
        ...(alone ? [press("notwent", timeId("off", week, alone))] : []),
        anotherPast(week),
      ),
    }),
  );
}

const didNotGo = (side: Side, week: ArenaWeek, off: IceTime[]) =>
  own(
    side,
    sentence({
      mark: "answer_out",
      say:
        off.length === 1
          ? `You didn’t go ${wentAt(off[0] as IceTime, week.today)}`
          : `You didn’t go ${plural(off.length, "time")}`,
      buttons: row(anotherPast(week)),
    }),
  );

const full = (week: ArenaWeek, time: IceTime) =>
  refuseFor(
    "ice_full",
    { when: upper(whenAt(time, week.today)) },
    {
      another: goingButtonId(week.monday, week.rink.id, week.kind),
      site: siteOf(week),
    },
  );
/** "I'm going" for a time that has begun: what one can say of it now. */
const late = (week: ArenaWeek, time: IceTime, goalie: boolean) =>
  refusal({
    say: `${upper(whenOf(time, week.today))}’s ice started at ${time.clock}. You were not added`,
    buttons: row(
      ...(wentTimes(week, [time]).length
        ? [
            goalie
              ? press("wentgoal", timeId("wasgoal", week, time), {
                  label: `${IN_GOAL_THEN} ${pressAt(time, week.today)}`,
                })
              : press("went", timeId("went", week, time), {
                  label: `${I_WENT} ${pressAt(time, week.today)}`,
                }),
          ]
        : []),
      another(week),
    ),
  });
/** "I went" before it begins, from an id nobody was given. */
const early = (week: ArenaWeek, time: IceTime) =>
  refusal({
    say: `${ICE_NOT_STARTED}. Nothing was saved`,
    note: upper(whenAt(time, week.today)),
    buttons: row(another(week)),
  });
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
    return refuseFor("ice_unread", { rink: rink.name }, { again, site: url });
  if (why === GOING_WEEK_ENDED) {
    const monday = mondayOf(localDate(Math.floor(now / 1000), pack.timeZone));
    const post = core.storage.sql
      .exec<{ channel_id: string; message_id: string }>(
        "SELECT channel_id, message_id FROM posts WHERE id = ? AND active = 1 AND message_id IS NOT NULL",
        weekPostId(kind, monday),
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

/** What to bring where every time asks the same, once for all of them. */
const gearOf = (times: IceTime[]) => {
  const asked = new Set(
    times.map(({ session }) => postedGear(session.posting)),
  );
  const [gear] = asked;
  return asked.size === 1 && gear ? gear.replaceAll(" · ", ". ") : undefined;
};

/** The private list of times: the day first when there are more than one select holds. The times that were are a view of their own. */
function picker(
  side: Side,
  week: ArenaWeek,
  options: SessionOption[],
  day?: string,
  back = false,
): Message {
  const { user, core, now } = side;
  const { monday, today, kind, rink } = week;
  const offers = new Map(options.map((option) => [option.key, option]));
  const times = timesOf(week).filter((time) => {
    const option = offers.get(time.key);
    return option && (option.roles.length || goes(time, user));
  });
  const id = (action: string, date?: string) =>
    `sp:${PREFIX[kind]}${action}:${monday}:${rink.id}${date ? `:${date}` : ""}`;
  const skating = skatingOf(core, week);
  // A list names when it was made, so that it decides nothing picked since.
  const made = `:t${now.toString(36)}`;
  const begun = pastShown(week, now);
  const past = (
    say: string,
    action: string,
    mine: (time: IceTime) => boolean,
  ) =>
    begun.length
      ? [
          text(`**${say}**`),
          {
            type: 1 as const,
            components: [
              {
                type: 3 as const,
                custom_id: `${id(action)}${made}`,
                placeholder: "Pick the times you went to",
                min_values: 0,
                max_values: begun.length,
                options: begun.map((time) => {
                  const who = others(time, user, skating, cut);
                  return {
                    label: cut(
                      [
                        dayOfDate(time.date, null),
                        time.clock,
                        namesSheet(week, begun) && time.session.surface,
                        time.name,
                      ]
                        .filter(Boolean)
                        .join(", "),
                      100,
                    ),
                    value: time.key,
                    ...(who && { description: cut(`${who} went`, 100) }),
                    ...(mine(time) && { default: true }),
                  };
                }),
              },
            ],
          },
        ]
      : [];
  const went =
    kind === "drop-in"
      ? [
          ...past("Went as a skater", "-went", ({ skate }) =>
            skate.includes(user),
          ),
          ...past("Went in goal", "-wentgoal", ({ inGoal }) =>
            inGoal.includes(user),
          ),
        ]
      : past(WENT, "-went", (time) => goes(time, user));
  const which = `Which ${unbroken(kind)}?`;
  // Sunday evening is over on Monday: its list stays open for its seven days.
  const before = addDays(monday, -7);
  const last = goingGate(core, before, rink.id, kind, now);
  const earlier =
    "past" in last && last.past.length
      ? [press("lastweek", goingButtonId(before, rink.id, kind))]
      : [];
  // The times that were are a list of their own, behind a button.
  const split = begun.length > 0;
  const more = split
    ? [press("another", pastButtonId(week), { label: TIMES_I_WENT_TO })]
    : earlier;
  if (back && split && times.length)
    return own(
      side,
      ticket({
        say: `Which ${unbroken(kind)} did you go to?`,
        note: seen(side, week),
        above: [
          ...went,
          {
            type: 1,
            components: [
              press("another", goingButtonId(monday, rink.id, kind), {
                label: TIMES_AHEAD,
              }),
              ...earlier,
              site(week),
            ],
          },
        ],
      }),
    );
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
          {
            type: 1,
            components: [...more, site(week), ...guide(week, times)],
          },
        ],
      }),
    );
  // Every place is taken and none of these times is the reader's, or all have begun.
  if (!times.length && begun.length)
    return own(
      side,
      ticket({
        say: timesOf(week).some(({ started }) => !started)
          ? `${kindName(kind)} is full this week`
          : `Which ${unbroken(kind)} did you go to?`,
        note: seen(side, week),
        above: [...went, { type: 1, components: [...earlier, site(week)] }],
      }),
    );
  if (!times.length)
    return own(
      side,
      sentence({
        say: `${kindName(kind)} is full this week`,
        buttons: row(...earlier, site(week), ...guide(week, timesOf(week))),
      }),
    );
  const shown = chosen ? times.filter(({ date }) => date === chosen) : times;
  const sheets = namesSheet(week, shown);
  const gear = gearOf(shown);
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
                    !gear &&
                      postedGear(time.session.posting).replace(" · ", ", "),
                    who && `${who} ${most > 1 ? "go" : "goes"}`,
                  ]
                    .filter(Boolean)
                    .join(", ");
                  return {
                    label: cut(
                      [
                        dayOfDate(time.date, null),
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
      say: which,
      note: [gear, seen(side, week), jersey(side, shown)]
        .filter(Boolean)
        .join("\n"),
      above: [
        ...(skate.length
          ? [text(`**${kind === "drop-in" ? `${GOING} as a skater` : GOING}**`)]
          : []),
        ...skate,
        ...(goal.length ? [text(`**${GOING} in goal**`), ...goal] : []),
        {
          type: 1,
          components: [
            ...(chosen ? [press("days", id(""))] : more),
            site(week),
            ...guide(week, shown),
          ],
        },
      ],
    }),
  );
}

/** The times that had begun when the list was made and can still be marked, as many as a select holds. */
const pastShown = (week: ArenaWeek, made: number) =>
  wentTimes(week, timesOf(week))
    .filter(({ session }) => session.startsAt * 1000 <= made)
    .slice(-MOST);

/** Saves which of the week's past times a member went to. */
function pressWent(
  side: Side,
  week: ArenaWeek,
  values: string[],
  goalie: boolean,
  made: string | undefined,
): Message {
  const { core, user, now } = side;
  const { monday, rink, kind } = week;
  const at = made ? Number.parseInt(made, 36) : now;
  const times = pastShown(week, at);
  const offered = times.map(({ key }) => key);
  if (!values.every((key) => offered.includes(key))) return outdated(week);
  const since = pickedSince(core.storage.sql, monday, rink.id, user, at);
  // The other list's times, and what was marked after this list was made, stay.
  const stays = times.filter(
    (time) =>
      !values.includes(time.key) &&
      goes(time, user) &&
      (since.has(time.key) ||
        (kind === "drop-in" &&
          (goalie ? time.skate : time.inGoal).includes(user))),
  );
  const changed = setPicks(
    core,
    monday,
    rink.id,
    user,
    offered,
    [...values, ...stays.map(({ key }) => key)],
    now,
    kind,
    [
      ...(goalie ? values : []),
      ...stays
        .filter((time) => time.inGoal.includes(user))
        .map(({ key }) => key),
    ],
  );
  const after = again(side, week);
  const mine = wentTimes(after, timesOf(after)).filter((time) =>
    goes(time, user),
  );
  if (mine.length) return savedWent(side, after, mine);
  return changed
    ? didNotGo(
        side,
        after,
        times.filter((time) => goes(time, user)),
      )
    : own(
        side,
        sentence({
          say: "Nothing changed",
          buttons: row(anotherPast(after)),
        }),
      );
}

/** Saves one time for a member and answers with what stands after it. */
function pressOne(
  side: Side,
  week: ArenaWeek,
  options: SessionOption[],
  past: SessionOption[],
  action: string,
  tag: string,
): Message {
  const { core, user, now } = side;
  const { monday, rink, kind } = week;
  const time = timesOf(week).find((one) => one.tag === tag);
  if (!time) return outdated(week);
  const off = action === "off";
  const said = action === "went" || action === "wasgoal";
  const goalie = action === "goal" || action === "wasgoal";
  if (said && !time.started) return early(week, time);
  if (time.started) {
    // Who said they go went: pressing again changes nothing.
    if (!off && goes(time, user) && action !== "wasgoal")
      return savedWent(side, week, [time]);
    if (!said && !off) return late(week, time, goalie);
    if (off && !goes(time, user)) return didNotGo(side, week, [time]);
  }
  const option = [...options, ...past].find(({ key }) => key === time.key);
  if (!option) return outdated(week);
  if (off && !goes(time, user))
    return unchanged(
      side,
      week,
      timesOf(week).filter((one) => !one.started && goes(one, user)),
    );
  const role = goalie ? "goalie" : "skater";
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
  if (time.started) return (off ? didNotGo : savedWent)(side, after, [stands]);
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
    if (time?.started) return late(week, time, goalie);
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

/** "3 times, next today 6:00 AM" of a rink: its times ahead that the member can take or has. */
function ahead(side: Side, week: ArenaWeek, options: SessionOption[]) {
  const offers = new Map(options.map((option) => [option.key, option]));
  const times = timesOf(week).filter(
    (time) => offers.get(time.key)?.roles.length || goes(time, side.user),
  );
  const open = times.filter(({ started }) => !started);
  const [next] = open;
  return (
    next && {
      week,
      at: next.session.startsAt,
      note: `${plural(open.length, "time")}, next ${brief(whenAt(next, week.today))}`,
    }
  );
}
/** "2 past times, last Wed 10:15 AM" of a rink: its times that can be marked. */
function behind(side: Side, week: ArenaWeek) {
  const times = pastShown(week, side.now);
  const last = times.at(-1);
  return (
    last && {
      week,
      at: -last.session.startsAt,
      note: `${plural(times.length, "past time")}, last ${brief(wentAt(last, week.today))}`,
    }
  );
}
const brief = (when: string) => when.replace(/\sat\s/, " ");

/** The week's own buttons: which rink, or the one rink's list at once. */
function pressWeek(
  side: Side,
  kind: SessionKind,
  monday: string,
  went: boolean,
): Message {
  const { core, now } = side;
  const { area } = spSettings(core.storage.sql);
  const rinks = area ? rinksOf(core, PACKS[area], kind) : [];
  const gates = (week: string) =>
    rinks.map(({ id }) => ({ id, gate: goingGate(core, week, id, kind, now) }));
  const all = gates(monday);
  const open = all.flatMap(({ gate }) => ("week" in gate ? [gate] : []));
  const found = {
    going: open.flatMap(
      ({ week, options }) => ahead(side, week, options) ?? [],
    ),
    went: open.flatMap(({ week }) => behind(side, week) ?? []),
  };
  // A week with nothing ahead is asked what was, and the other way round; one that is only full says so.
  const full =
    !went &&
    !found.going.length &&
    open.find(({ week }) => timesOf(week).some(({ started }) => !started));
  if (full) return picker(side, full.week, full.options);
  const past = went ? found.went.length > 0 : !found.going.length;
  const fits = (past ? found.went : found.going).sort((a, b) => a.at - b.at);
  const [only] = fits;
  if (!only) {
    const why = [
      GOING_NO_SESSIONS,
      SCHEDULE_NOT_AVAILABLE,
      GOING_WEEK_ENDED,
    ].flatMap(
      (refusal) =>
        all.find(({ gate }) => "refusal" in gate && gate.refusal === refusal) ??
        [],
    )[0];
    return closed(
      side,
      why && "refusal" in why.gate ? why.gate.refusal : GOING_EXPIRED,
      why?.id,
      kind,
      (went ? wentWeekId : goingWeekId)(kind, monday),
    );
  }
  if (fits.length === 1) {
    const gate = open.find(({ week }) => week === only.week);
    return picker(side, only.week, gate?.options ?? [], undefined, past);
  }
  const before = addDays(monday, -7);
  const other = past ? found.going.length : found.went.length;
  const buttons = [
    ...(other
      ? [
          press("another", (past ? goingWeekId : wentWeekId)(kind, monday), {
            label: past ? TIMES_AHEAD : TIMES_I_WENT_TO,
          }),
        ]
      : []),
    // As in one rink's list: last week is a step behind the times that were.
    ...((past || !other) &&
    gates(before).some(({ gate }) => "past" in gate && gate.past.length)
      ? [press("lastweek", wentWeekId(kind, before))]
      : []),
  ];
  return own(
    side,
    ticket({
      say: "Which rink?",
      above: [
        // Vancouver has more rinks than one select holds.
        ...["", "2"].flatMap((more, at) => {
          const some = fits.slice(at * MOST, (at + 1) * MOST);
          return some.length
            ? [
                pick(
                  `sp:ice-${past ? "went" : "going"}-rink${more}:${kind === "drop-in" ? "di" : "sp"}:${monday}`,
                  more ? "More rinks" : "Pick a rink",
                  some.map(({ week: { rink }, note }) => ({
                    label: rink.name,
                    value: rink.id,
                    note,
                  })),
                ),
              ]
            : [];
        }),
        ...(buttons.length ? [{ type: 1 as const, components: buttons }] : []),
      ],
    }),
  );
}

/** Answers a going control: one press saves one time, the lists save theirs, and the rest only show. */
export function routeGoing(core: Core, i: Interaction, user: string): object {
  const pressed = i.data?.custom_id ?? "";
  const side: Side = { core, i, user, now: Date.now() };
  const answer = (message: Message) =>
    message.pictures && core.respond
      ? core.respond(message)
      : privateMessage(message, i);
  const [, view, rink, short, week = ""] = WEEK.exec(pressed) ?? [];
  const weekKind: SessionKind = short === "di" ? "drop-in" : "stick-puck";
  if (view && !rink)
    return answer(pressWeek(side, weekKind, week, view === "went"));
  // A chosen rink opens the list that its own button opens.
  const chosen = { monday: week, rink: { id: i.data?.values?.[0] ?? "" } };
  const custom = !view
    ? pressed
    : view === "went"
      ? pastButtonId({ ...chosen, kind: weekKind } as ArenaWeek)
      : goingButtonId(week, chosen.rink.id, weekKind);
  const one = ONE.exec(custom);
  const listed = PICKER.exec(custom);
  if (!one && !listed) return refuse(i, GOING_EXPIRED);
  const [action = "", monday = "", rinkId = ""] = one
    ? [one[1], one[3], one[4]]
    : [listed?.[1], listed?.[2], listed?.[3]];
  const kind: SessionKind =
    one?.[2] === "di" || action.startsWith("dropin") ? "drop-in" : "stick-puck";
  const save = one || /-(pick|goalie|went|wentgoal)$/.test(action);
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
          ? pressOne(side, week, [], [], action, one?.[5] ?? "")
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
    const { week, options, past } = gate;
    if (one)
      return answer(pressOne(side, week, options, past, action, one[5] ?? ""));
    const values = view ? [] : (i.data?.values ?? []);
    if (/-went(goal)?$/.test(action))
      return answer(
        pressWent(
          side,
          week,
          values,
          action.endsWith("-wentgoal"),
          listed?.[5],
        ),
      );
    if (action.endsWith("-past"))
      return answer(picker(side, week, options, undefined, true));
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
