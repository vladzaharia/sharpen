import { ArrowLeft, Check, ChevronDown, IceSkate, Plus } from "lucide-react";
import { Menu, MenuItem } from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { HOLLOW_CATALOG } from "../../../../src/hollows";
import { dateShort, plural } from "../shared";
import { FLAT, hollowWords, sense } from "./blade";
import type { BladeView } from "./blade-stage";
import { useSkates } from "./context";
import { dueWords, steelOf, usedOf } from "./cycle";
import { Blade } from "./steel";

const TASKS = {
  reserve: "Reserve a slot",
  change: "Change hollow",
  request: "Request a hollow",
};

/** The pair in the holder: which one, and when it was sharpened. */
function Holder({ cut }: { cut: string }) {
  const { data, log, pairId, hold, open, deck, go, busy } = useSkates();
  const pairs = log.log?.pairs ?? [];
  const pair = pairs.find(({ id }) => id === pairId);
  const name = <span>{pair?.name ?? "My skates"}</span>;
  if (deck.is !== "home") {
    const from = deck.is === "change" ? deck.from : undefined;
    return (
      <div {...paintProps("black")} className="stride-skates__holder is-task">
        {/* Its own key: the name's button at home must not inherit its focus. */}
        <button
          key="back"
          type="button"
          aria-label="Go back"
          disabled={busy}
          onClick={() =>
            go(
              from && deck.is === "change"
                ? { is: from, sessionId: deck.sessionId }
                : { is: "home" },
            )
          }
        >
          <ArrowLeft aria-hidden />
        </button>
        <h2>{TASKS[deck.is]}</h2>
        {pair && <em>{pair.name}</em>}
      </div>
    );
  }
  return (
    <div {...paintProps("black")} className="stride-skates__holder">
      {!pairs.length ? (
        <button type="button" disabled>
          <IceSkate aria-hidden />
          {name}
        </button>
      ) : (
        <Menu
          label="Pair"
          align="start"
          trigger={
            <button type="button">
              <IceSkate aria-hidden />
              {name}
              <ChevronDown aria-hidden className="stride-skates__chevron" />
            </button>
          }
        >
          {pairs.map((one) => {
            const used = log.log ? usedOf(log.log, one.id, data).length : 0;
            return (
              <MenuItem key={one.id} onClick={() => hold(one.id)}>
                <span className="stride-skates-rest__pick">
                  <b>{one.name}</b>
                  <small>
                    {used} of {plural(one.interval, "skate")}
                  </small>
                </span>
                {one.id === pairId && <Check aria-label="Chosen" />}
              </MenuItem>
            );
          })}
          <MenuItem onClick={() => open({ is: "pair" })}>
            <Plus aria-hidden />
            Add pair
          </MenuItem>
        </Menu>
      )}
      {cut && <em>{cut}</em>}
    </div>
  );
}

/** The blade as it is under this pair, on the ice it stands on. */
export function Hero({ asking }: { asking: string }) {
  const { data, zone, log, pairId, deck, want, told, onSkates, available } =
    useSkates();
  const { refusal, sessions, booked } = useSkates();
  const pair = log.log?.pairs.find(({ id }) => id === pairId);
  const used = log.log && pair ? usedOf(log.log, pair.id, data).length : null;
  const label = (id: string | null) =>
    HOLLOW_CATALOG.find((hollow) => hollow.id === id)?.label;
  const cut = steelOf(log.log, pairId, data);
  // Without the device's log, the blade is the one the account says.
  const steel = log.log ? cut : { ...cut, hollow: label(onSkates) ?? null };
  const worn = pair && used !== null ? Math.min(1, used / pair.interval) : 0;
  // Where this pair's cut is not known, what the shop or the person says stands in, named as that.
  const other = steel.hollow
    ? null
    : data.current
      ? { hollow: data.current.label, is: "Shop hollow" }
      : data.saved
        ? { hollow: data.saved.label, is: "Preferred hollow" }
        : null;
  const shown = steel.hollow ?? other?.hollow;
  const now: BladeView = shown
    ? { hollow: shown, worn }
    : { hollow: FLAT, word: "?" };
  const cutDay = steel.cutAt === null ? "" : dateShort(steel.cutAt, zone);
  const noPair = log.status === "ready" && !pair;
  const due = pair && used !== null && used >= pair.interval;

  let blades: BladeView[] = [now];
  let mode = deck.is === "home" && booked.length ? "is-booked" : "";
  let ice: { say: string; by?: string } = { say: "" };
  let aria = `${pair?.name ?? "My skates"}: ${other ? `${other.is} ${hollowWords(other.hollow)}` : steel.hollow ? `${hollowWords(steel.hollow)} hollow` : "hollow not known"}${pair ? `, ${used} of ${plural(pair.interval, "skate")}` : ""}`;

  const reserving = deck.is === "reserve";
  const from = label(onSkates) ?? label(told) ?? steel.hollow ?? undefined;
  const to = label(want) ?? available[0]?.label ?? FLAT;
  // What I get stands beside what I have, wherever the two are not the same.
  const both =
    deck.is === "change" ||
    (reserving &&
      !!from &&
      from !== to &&
      available.some(({ id }) => id === want));
  if (reserving) mode = both ? "is-reserve is-both" : "is-reserve";
  if (both) {
    if (!reserving) mode = "is-change";
    const says = sense(from, to);
    blades = [
      from
        ? { hollow: from, worn, kind: "old" }
        : { hollow: FLAT, word: "?", kind: "old" },
      { hollow: to },
    ];
    ice = { say: "Now", by: says };
    aria = `Hollow changes from ${from ? hollowWords(from) : "not known"} to ${hollowWords(to)}. ${says}`;
  } else if (deck.is === "request") {
    mode = "is-request";
    const to = label(asking) ?? FLAT;
    blades = [{ hollow: to, kind: "ask" }];
    ice = { say: "Not on offer yet" };
    aria = `${hollowWords(to)} hollow, not on offer yet`;
  } else if (!data.registered) {
    mode = "is-empty";
    blades = [{ hollow: FLAT, word: "New here", kind: "ask" }];
    ice = { say: "Register to reserve a slot" };
  } else if (noPair && !shown && !reserving) {
    mode = "is-empty";
    blades = [{ hollow: FLAT, word: "No pair", kind: "ask" }];
    ice = {
      say: sessions.length
        ? ""
        : available.length
          ? "No sessions open"
          : "No hollows",
    };
  } else if (pair && used !== null)
    ice = { say: dueWords(used, pair.interval) };
  else if (cutDay) ice = { say: "Last sharpened", by: cutDay };
  else ice = { say: "Never sharpened here" };

  const atHome = deck.is === "home";
  return (
    <div
      {...paintProps("accent")}
      data-dress="flush"
      className="stride-skates__hero"
    >
      <div className="stride-skates__slope">
        <Holder
          cut={
            !atHome
              ? ""
              : other
                ? other.is
                : !pair
                  ? ""
                  : cutDay
                    ? `Sharpened ${cutDay}`
                    : steel.never
                      ? "Never sharpened here"
                      : ""
          }
        />
        <Blade
          className={`${mode}${refusal ? " is-refused" : ""}`}
          label={aria}
          blades={blades}
        />
        {ice.say && (
          <p
            {...paintProps(
              due && !both && (atHome || reserving) ? "warning" : "snow",
            )}
            className={`stride-skates__ice${both ? " is-two is-chosen" : ""}`}
          >
            <span>{ice.say}</span>
            {ice.by && (both ? <span>{ice.by}</span> : <small>{ice.by}</small>)}
          </p>
        )}
      </div>
    </div>
  );
}

/** The holder and the bare ice, while the pair is read. */
export const HeroWaits = () => (
  <div
    {...paintProps("accent")}
    data-dress="flush"
    className="stride-skates__hero"
    aria-busy="true"
  >
    <div className="stride-skates__slope">
      <div {...paintProps("black")} className="stride-skates__holder">
        <button type="button" disabled>
          <IceSkate aria-hidden />
          <span>My skates</span>
        </button>
      </div>
      <Blade
        className=""
        label=""
        blades={[{ hollow: FLAT, word: "\u00a0" }]}
      />
      <p {...paintProps("snow")} className="stride-skates__ice">
        <span>{"\u00a0"}</span>
      </p>
    </div>
  </div>
);
