import { History, Link2, Plus, QrCode } from "lucide-react";
import { useState } from "react";
import {
  AddButton,
  Badge,
  Button,
  ConfirmDialog,
  Group,
} from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { wearOf } from "../../../../packages/ui/src/wear";
import { passes, WALK_IN } from "../../../../src/copy";
import { Ring } from "../../../hollows/ring";
import { usePlayerIdentity } from "../app";
import { GameDetailsLink } from "../game-link";
import { useNeedsSignal } from "../next/signal";
import { dayInWords } from "../next/words";
import { clock, dateShort, plural, useWrite } from "../shared";
import { suggestions } from "../skate-log";
import { hollowWords } from "./blade";
import { bookable, nextOpening, sessionName, useSkates } from "./context";
import { steelOf, usedOf } from "./cycle";
import { Elsewhere } from "./deck-parts";
import { Day } from "./marks";
import { requestable } from "./request";
import { SessionMark, sessionStatus } from "./reserve";
import { NoSkateArt, SkateArt } from "./skate-art";

const SHOWN = 12;

function AlsoBooked() {
  const { booked, zone, now, go, cancel } = useSkates();
  const changing = useNeedsSignal("Changing a slot needs a signal");
  const cancelling = useNeedsSignal("Cancelling needs a signal");
  if (booked.length < 2) return null;
  return (
    <Group name="Also booked">
      <ul className="stride-skates-rest__rows">
        {booked.slice(1).map((slot) => {
          const at = slot.at ?? slot.startsAt;
          const day = dayInWords(at, now, zone);
          return (
            <li
              key={slot.sessionId}
              data-wear={wearOf(slot.sessionId)}
              className="stride-skates-rest__row"
            >
              <Day at={at} zone={zone} />
              <div>
                <b>{slot.at === null ? day : clock(slot.at, zone)}</b>
                <small>
                  Slot {slot.slot}, {hollowWords(slot.hollow)}
                </small>
                {slot.at !== null && <Elsewhere at={slot.at} zone={zone} />}
              </div>
              <span className="stride-skates-rest__btns">
                {slot.canChange && (
                  <Button
                    blocked={changing}
                    aria-label={`Change hollow, ${day}`}
                    onClick={() =>
                      go({ is: "change", sessionId: slot.sessionId, slot })
                    }
                  >
                    Change hollow
                  </Button>
                )}
                {slot.canCancel && (
                  <Button
                    blocked={cancelling}
                    aria-label={`Cancel slot, ${day}`}
                    onClick={() => cancel(slot)}
                  >
                    Cancel slot
                  </Button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </Group>
  );
}

function Sessions() {
  const { data, sessions, now, zone, go, available } = useSkates();
  const noSignal = useNeedsSignal("Reserving needs a signal");
  const several = (usePlayerIdentity().data?.teams.length ?? 0) > 1;
  if (!sessions.length) return null;
  return (
    <Group name="Sessions">
      <ul className="stride-skates-rest__rows">
        {sessions.map((session) => {
          const free = bookable(session, now) && available.length > 0;
          const name = sessionName(session, zone);
          const words = (
            <>
              <b>{name}</b>
              <small>
                {several &&
                  session.game?.opponent &&
                  `${session.game.teamName}, `}
                {`${clock(session.startsAt, zone)}, `}
                {sessionStatus(session, now, zone)}
              </small>
              <Elsewhere at={session.startsAt} zone={zone} />
            </>
          );
          return (
            <li
              key={session.id}
              data-wear={wearOf(session.id)}
              className="stride-skates-rest__row"
            >
              <Day at={session.startsAt} zone={zone} />
              <SessionMark session={session} />
              {session.game ? (
                <GameDetailsLink
                  origin="sharpening"
                  gameId={session.game.id}
                  className="stride-skates-rest__who"
                >
                  {words}
                </GameDetailsLink>
              ) : (
                <span className="stride-skates-rest__who">{words}</span>
              )}
              <Button
                aria-label={`Reserve, ${name}, ${dayInWords(session.startsAt, now, zone)}`}
                disabled={!free || !data.registered}
                blocked={free && data.registered ? noSignal : undefined}
                onClick={() => go({ is: "reserve", sessionId: session.id })}
              >
                Reserve
              </Button>
            </li>
          );
        })}
      </ul>
    </Group>
  );
}

/** Sessions and further slots: always down the page. */
export function PageRows() {
  return (
    <>
      <AlsoBooked />
      <Sessions />
    </>
  );
}

function Pairs() {
  const skates = useSkates();
  const { data, log, zone, open, booked } = skates;
  if (!log.log) return null;
  const { log: own } = log;
  const none = own.pairs.length === 0;
  const stickers = data.stickers ?? [];
  // The page itself says that there is no pair, and adds the first one where nothing else is to do.
  const first =
    none && data.registered && !booked.length && !nextOpening(skates);
  if (first && !stickers.length) return null;
  const linkable = own.pairs.some(
    ({ id }) => suggestions(own, data, id).cuts.length > 0,
  );
  return (
    <Group
      name="Pairs"
      className="stride-skates__pairs"
      action={
        !first && (
          <AddButton onClick={() => open({ is: "pair" })}>Add pair</AddButton>
        )
      }
    >
      {!!stickers.length && (
        <p className="stride-skates-rest__stickers">
          <QrCode aria-hidden />
          {stickers.length > 1 ? "Stickers" : "Sticker"}: {stickers.join(", ")}
        </p>
      )}
      {none && !first && (
        <p className="stride-skates-rest__empty">No pairs yet</p>
      )}
      <ul className="stride-skates-rest__rows">
        {own.pairs.map((pair) => {
          const skates = usedOf(own, pair.id, data);
          const steel = steelOf(own, pair.id, data);
          const used = skates.length;
          return (
            <li
              key={pair.id}
              data-wear={wearOf(pair.id)}
              className="stride-skates-rest__row"
            >
              <div>
                <b>{pair.name}</b>
                {pair.interval <= 40 && (
                  <div className="stride-skates-rest__ticks" aria-hidden>
                    {Array.from({ length: pair.interval }, (_, index) => (
                      <i
                        // biome-ignore lint/suspicious/noArrayIndexKey: marks without a name
                        key={index}
                        className={index < used ? "is-on" : undefined}
                      />
                    ))}
                  </div>
                )}
                <small>
                  {used} of {plural(pair.interval, "skate")}
                  {steel.hollow && steel.cutAt !== null
                    ? `, ${hollowWords(steel.hollow)} on ${dateShort(steel.cutAt, zone)}`
                    : ""}
                </small>
              </div>
              {used >= pair.interval && <Badge tone="warning">Due</Badge>}
              <Button
                aria-label={`Edit ${pair.name}`}
                onClick={() => open({ is: "pair", pairId: pair.id })}
              >
                Edit
              </Button>
            </li>
          );
        })}
      </ul>
      {own.pairs.length > 0 && (
        <div className="stride-skates-rest__btns is-wide">
          <Button onClick={() => open({ is: "skate" })}>
            <Plus aria-hidden /> Log a skate
          </Button>
          {!data.history.length && own.entries.length > 0 && (
            <Button onClick={() => open({ is: "log" })}>
              <History aria-hidden /> Skate log
            </Button>
          )}
          {linkable && (
            <Button onClick={() => open({ is: "link" })}>
              <Link2 aria-hidden /> Link sharpening
            </Button>
          )}
        </div>
      )}
    </Group>
  );
}

function Requested() {
  const skates = useSkates();
  const { data, now, zone, go } = skates;
  const noSignal = useNeedsSignal("Requesting needs a signal");
  const { write, isBusy } = useWrite();
  const [asked, setAsked] = useState<string>();
  const [error, setError] = useState<Error>();
  const leaving = data.requests.find(({ hollowId }) => hollowId === asked);
  const more = requestable(skates).length > 0;
  if (!data.requests.length && !more) return null;
  return (
    <Group
      name="Requested"
      action={
        more && (
          <Button blocked={noSignal} onClick={() => go({ is: "request" })}>
            Request hollow
          </Button>
        )
      }
    >
      {data.requests.length > 0 && (
        <ul className="stride-skates-rest__rows">
          {data.requests.map(({ hollowId, hollow, note, createdAt }) => (
            <li
              key={hollowId}
              data-wear={wearOf(hollowId)}
              className="stride-skates-rest__row"
            >
              <Ring id={hollow} />
              <div>
                <b>{hollowWords(hollow)}</b>
                <small>
                  {[note, dayInWords(createdAt, now, zone)]
                    .filter(Boolean)
                    .join(", ")}
                </small>
              </div>
              <Button
                aria-label={`Withdraw ${hollowWords(hollow)}`}
                blocked={noSignal}
                onClick={() => {
                  setError(undefined);
                  setAsked(hollowId);
                }}
              >
                Withdraw
              </Button>
            </li>
          ))}
        </ul>
      )}
      {leaving && (
        <ConfirmDialog
          title="Withdraw request?"
          confirm="Withdraw request"
          cancel="Keep request"
          tone="danger"
          busy={isBusy("withdraw")}
          error={error}
          onClose={() => setAsked(undefined)}
          onConfirm={async () => {
            setError(undefined);
            const outcome = await write(
              "withdraw",
              "withdraw-request",
              { hollow: leaving.hollowId },
              { inlineFailure: true },
            );
            if (outcome.ok) {
              setAsked(undefined);
              outcome.notify(`Withdrew ${hollowWords(leaving.hollow)}`);
            } else if (outcome.kind === "failed" || outcome.kind === "changed")
              setError(new Error(outcome.message));
          }}
        >
          <p>
            {[hollowWords(leaving.hollow), leaving.note]
              .filter(Boolean)
              .join(", ")}
          </p>
        </ConfirmDialog>
      )}
    </Group>
  );
}

function Sharpened() {
  const { data, zone, log, open } = useSkates();
  const [shown, setShown] = useState(SHOWN);
  if (!data.history.length) return null;
  return (
    <Group
      name="Sharpenings"
      action={
        !!log.log?.pairs.length && (
          <Button onClick={() => open({ is: "log" })}>Skate log</Button>
        )
      }
    >
      <ul className="stride-skates-rest__rows">
        {data.history.slice(0, shown).map((row) => (
          <li
            key={`${row.sessionId}:${row.at}`}
            className="stride-skates-rest__row"
          >
            <Day at={row.at} zone={zone} month />
            <Ring id={row.hollow} />
            <div>
              <b>{hollowWords(row.hollow)}</b>
              <small>
                {[
                  row.sessionId.startsWith("manual:") && WALK_IN,
                  clock(row.at, zone),
                  row.outcome === "sharpened" &&
                    row.passes !== null &&
                    passes(row.passes),
                  (row.pairs ?? 1) > 1 && plural(row.pairs ?? 1, "pair"),
                ]
                  .filter(Boolean)
                  .join(", ")}
              </small>
            </div>
            {row.outcome === "sharpened" ? (
              <Badge tone="success">Sharpened</Badge>
            ) : (
              <em>Not sharpened</em>
            )}
          </li>
        ))}
      </ul>
      {data.history.length > shown && (
        <Button wide onClick={() => setShown(shown + 10)}>
          Show older
        </Button>
      )}
    </Group>
  );
}

/** Pairs, requests and what was sharpened: in the pane when there is one. */
export function EverythingElse() {
  return (
    <div className="stride-skates__rest">
      <Pairs />
      <Requested />
      <Sharpened />
    </div>
  );
}

function EmptyStall() {
  return (
    <div
      {...paintProps("black")}
      className="stride-skates-rest__stall layer-fill"
      role="img"
      aria-label="No skates here yet"
    >
      <NoSkateArt />
    </div>
  );
}

export function Stall() {
  const { log, pairId } = useSkates();
  const pairs = log.log?.pairs ?? [];
  const pair = pairs.find(({ id }) => id === pairId);
  if (!pairs.length) return <EmptyStall />;
  return (
    <div
      {...paintProps("snow")}
      className="stride-skates-rest__stall layer-fill"
      role="img"
      aria-label={pair ? `${pair.name}, on the ice` : "Your skates, on the ice"}
    >
      <SkateArt />
    </div>
  );
}
