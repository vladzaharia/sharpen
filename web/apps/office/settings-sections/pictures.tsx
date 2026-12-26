import { useQuery } from "@tanstack/react-query";
import { BellOff, Hash, Moon } from "lucide-react";
import {
  KIND_NAMES,
  POST_EXAMPLE,
  UNKNOWN_CHANNEL,
} from "../../../../src/copy";
import { clock, clockParts, dayLabel } from "../../../../src/core/game-clock";
import { officeAccess } from "../../../../src/core/office";
import { sessionStatus } from "../../../../src/session-state";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { dashboardQuery } from "../../../client";
import type { PageData } from "../../../settings/data";
import { ownOf } from "../../../settings/data";
import { Styles } from "../../../shell/styles";
import { useWorkspace } from "../../../workspace";
import { Example } from "../post-example";
import type { Picture } from "./beside";
import { Beside } from "./beside";
import css from "./extra.css?url";
import {
  CARDS_TO_TEAMS,
  clockWords,
  destinations,
  fromNoon,
  minutesOf,
  quietBands,
  spanWords,
} from "./reads";

type Values = Record<string, unknown>;
const set = (values: Values, id: string) => String(values[id] ?? "");
const count = (values: Values, id: string) => {
  const number = Number(values[id]);
  return Number.isInteger(number) && number >= 0 ? number : undefined;
};

const named = (data: PageData, id: string) => {
  if (!id) return "Not posted";
  if (id === CARDS_TO_TEAMS) return "Each team's channel";
  const found = [...data.channels, ...(data.forums ?? [])].find(
    (channel) => channel.id === id,
  );
  return found ? `#${found.name}` : UNKNOWN_CHANNEL;
};

function Where({ data, values }: { data: PageData; values: Values }) {
  return (
    <ul className="office-extra__rows">
      {destinations(values).map(([channel, what]) => (
        <li key={channel || "none"}>
          {channel ? <Hash aria-hidden /> : <BellOff aria-hidden />}
          <span className="office-extra__rows-words">
            <strong>{named(data, channel).replace(/^#/, "")}</strong>
            <small>{what.join(", ")}</small>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The time of day there now, in minutes past midnight. */
const nowIn = (zone: string) => {
  try {
    const { time, suffix } = clockParts(Date.now() / 1000, zone);
    const [hour = 0, minute = 0] = time.split(":").map(Number);
    return ((hour % 12) + (suffix === "PM" ? 12 : 0)) * 60 + minute;
  } catch {
    return;
  }
};

function Quiet({ values }: { values: Values }) {
  const start = set(values, "quietStart");
  const end = set(values, "quietEnd");
  if (!start || !end) return null;
  const now = nowIn(set(values, "timeZone") || DEFAULT_TIMEZONE);
  const bands = quietBands(start, end);
  return (
    <div className="office-quiet">
      <div className="office-extra__quiet-night" aria-hidden>
        {bands.map((band) => (
          <span
            key={band.from}
            className="office-extra__quiet-band"
            style={{ left: `${band.from}%`, width: `${band.width}%` }}
          />
        ))}
        {bands.length > 0 && <Moon />}
        {now !== undefined && (
          <span
            className="office-extra__quiet-now"
            style={{ left: `${fromNoon(now)}%` }}
          />
        )}
      </div>
      <div className="office-extra__quiet-hours" aria-hidden>
        {["Noon", "6 PM", "Midnight", "6 AM", "Noon"].map((hour, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed scale
          <span key={at}>{hour}</span>
        ))}
      </div>
      <dl className="office-extra__facts">
        {now !== undefined && (
          <div>
            <dt>Now</dt>
            <dd>{clockWords(now)}</dd>
          </div>
        )}
        <div>
          <dt>
            {clockWords(minutesOf(start))} to {clockWords(minutesOf(end))}
          </dt>
          <dd>Sent {clockWords(minutesOf(end))}</dd>
        </div>
      </dl>
    </div>
  );
}

/** Moments in the order they come, the last one lit. */
function Spine({ steps }: { steps: [string, string][] }) {
  return (
    <ol className="office-extra__spine">
      {steps.map(([when, what]) => (
        <li key={what}>
          <strong>{when}</strong>
          <span>{what}</span>
        </li>
      ))}
    </ol>
  );
}

/** "Last booking and first slot": moments that fall together share one line. */
const together = (names: string[]) => {
  const said =
    names.length < 2
      ? (names[0] ?? "")
      : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return said.charAt(0).toUpperCase() + said.slice(1);
};

/** The next session on the calendar, from the read the menu already holds. */
function useNextSession() {
  const scope = useWorkspace();
  const read = useQuery({
    ...dashboardQuery(scope.guild),
    enabled: !!scope.guild && officeAccess(scope).sharpening,
  });
  const now = Date.now() / 1000;
  const next = read.data?.sessions
    .filter(
      (session) =>
        session.startsAt > now && sessionStatus(session, now) !== "cancelled",
    )
    .sort((a, b) => a.startsAt - b.startsAt)[0];
  return { next, now, zone: read.data?.settings.timeZone ?? DEFAULT_TIMEZONE };
}

function Bookings({ values }: { values: Values }) {
  const length = count(values, "slotMinutes");
  const most = count(values, "maxSlots");
  const book = count(values, "bookingCloseMinutes");
  const cancel = count(values, "cancellationCloseMinutes");
  const { next, now, zone } = useNextSession();
  const slots = next?.capacity || most;
  // Without a session ahead there is no clock time to give, only how long before its start.
  const at = (minutes: number) =>
    next
      ? clock(next.startsAt - minutes * 60, zone)
      : minutes
        ? `${spanWords(minutes)} before`
        : "Start";
  const moments = new Map<number, string[]>();
  const add = (minutes: number | undefined, what: string) => {
    if (minutes === undefined) return;
    moments.set(minutes, [...(moments.get(minutes) ?? []), what]);
  };
  add(cancel, "last cancellation");
  add(book, "last booking");
  add(0, "first slot");
  return (
    <>
      {next && !!slots && (
        <p className="office-extra__session">
          {dayLabel(next.startsAt, now, zone)}, {slots}{" "}
          {slots === 1 ? "slot" : "slots"}
        </p>
      )}
      <Spine
        steps={[...moments]
          .sort(([a], [b]) => b - a)
          .map(([minutes, what]): [string, string] => [
            at(minutes),
            together(what),
          ])}
      />
      {!!length && !!slots && slots <= 60 && (
        <>
          <ol className="office-extra__rack" aria-label="Slots">
            {Array.from({ length: slots }, (_, slot) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: slots differ only by place
              <li key={slot}>
                <span aria-hidden />
                {next
                  ? clock(next.startsAt + slot * length * 60, zone).replace(
                      /\s?[AP]M$/,
                      "",
                    )
                  : slot
                    ? `+${slot * length}`
                    : "Start"}
              </li>
            ))}
          </ol>
          <dl className="office-extra__facts">
            {next && (
              <div>
                <dt>Ends</dt>
                <dd>{clock(next.startsAt + slots * length * 60, zone)}</dd>
              </div>
            )}
            {!!most && (
              <div>
                <dt>
                  Longest session, {most} {most === 1 ? "slot" : "slots"}
                </dt>
                <dd>{spanWords(most * length)}</dd>
              </div>
            )}
          </dl>
        </>
      )}
    </>
  );
}

function Offers({ values }: { values: Values }) {
  const hold = count(values, "offerHoldDays");
  const sweep = count(values, "offerSweepHours");
  const extra = count(values, "offerExtra");
  return (
    <>
      <Spine
        steps={[
          ...(hold === undefined
            ? []
            : [
                [
                  `Sharpened in the last ${hold} ${hold === 1 ? "day" : "days"}`,
                  "No offer",
                ] as [string, string],
              ]),
          ...(sweep === undefined
            ? []
            : [
                [`${spanWords(sweep * 60)} before`, "Offers go out"] as [
                  string,
                  string,
                ],
              ]),
          ["Start", "The session"],
        ]}
      />
      {extra !== undefined && (
        <dl className="office-extra__facts">
          <div>
            <dt>Who is offered</dt>
            <dd>{extra ? `Free slots and ${extra} more` : "Free slots"}</dd>
          </div>
        </dl>
      )}
    </>
  );
}

function Weekly({ data, values }: { data: PageData; values: Values }) {
  const hour = count(values, "postHour");
  const own = ownOf(data)["ice-times"];
  const choices = (own?.groupChoices ?? []) as {
    value: string;
    label: string;
  }[];
  const groups = Array.isArray(values.groups) ? values.groups : [];
  const kinds = [
    ["stick-puck", "channelId"],
    ["drop-in", "dropInChannelId"],
  ] as const;
  return (
    <ul className="office-extra__rows">
      {kinds.map(([kind, field]) => {
        const also = choices
          .filter(
            ({ value }) =>
              value.startsWith(`${kind}:`) && groups.includes(value),
          )
          .map(({ label }) => label.split(" · ").at(-1));
        return (
          <li key={kind}>
            <span className="office-extra__rows-words">
              <strong>{KIND_NAMES[kind]}</strong>
              <small>
                {[hour === undefined ? "" : clockWords(hour * 60), ...also]
                  .filter(Boolean)
                  .join(", ")}
              </small>
            </span>
            <span className="office-extra__rows-value">
              {named(data, String(own?.[field] ?? ""))}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The picture of a section, drawn from what its form holds now. */
export function sectionPicture(
  data: PageData,
  values: Values,
): Picture | undefined {
  const picture =
    "captainsChannelId" in values || "announcementsChannelId" in values
      ? {
          title: "Where it goes",
          body: <Where data={data} values={values} />,
        }
      : "quietStart" in values
        ? { title: "Quiet hours", body: <Quiet values={values} /> }
        : "slotMinutes" in values
          ? { title: "A session", body: <Bookings values={values} /> }
          : "offerHoldDays" in values
            ? { title: "Before a session", body: <Offers values={values} /> }
            : "postDay" in values
              ? {
                  title: POST_EXAMPLE.out,
                  body: <Weekly data={data} values={values} />,
                }
              : undefined;
  if ("announcementDaysBefore" in values)
    return {
      title: POST_EXAMPLE.title,
      body: null,
      instead: (
        <Example
          heading
          values={{
            example: "session",
            ...(values.timeZone ? { zone: String(values.timeZone) } : {}),
          }}
          saved={ownOf(data)}
          channels={data.channels}
          channel={String(values.announcementChannelId || "")}
        />
      ),
    };
  if (!picture) return undefined;
  const drawn = {
    title: picture.title,
    body: (
      <div className="office-extra__picture">
        <Styles href={css} />
        {picture.body}
      </div>
    ),
  };
  if (!("postDay" in values)) return drawn;
  return {
    ...drawn,
    instead: (
      <Example
        heading
        values={{
          example: "week",
          postDay: String(values.postDay),
          postHour: String(values.postHour),
        }}
        saved={ownOf(data)}
        channels={data.channels}
        below={drawn.body}
        fallback={<Beside {...drawn} />}
      />
    ),
  };
}
