import { useMemo, useState } from "react";
import { JerseyNumber } from "../../player";
import { clock, plural } from "../../team/format";
import { Badge, Button, Empty, InFlight, Sheet, toast } from "../../ui";
import {
  type AnswerState,
  answerWord,
  bannerAlerts,
  effectiveAnswers,
  effectiveLineup,
  type GameAlert,
  type LineupRow,
  moveOp,
  slotTitle,
  viewerOf,
} from "./lineup-model";
import { effectiveMarks, type Game, markWord, type Person } from "./ops";
import { GameFrame, type ScreenProps, SyncStatus } from "./tabs";

type Chip = "in" | "maybe" | "none" | "out";
const CHIPS: [Chip, string][] = [
  ["in", "In"],
  ["maybe", "Maybe"],
  ["none", "No reply"],
  ["out", "Out"],
];
const chipOf = (status: string | undefined): Chip =>
  status === "in"
    ? "in"
    : status === "maybe"
      ? "maybe"
      : status === "out" || status === "scratch"
        ? "out"
        : "none";

export function Lineup(props: ScreenProps) {
  const { game, online, ops, pending, send, direct } = props;
  const [chip, setChip] = useState<Chip | null>(null);
  const [swap, setSwap] = useState<{ slot: string; name: string } | null>(null);
  const [sheet, setSheet] = useState<{
    person: Person;
    slot: string | null;
  } | null>(null);
  const [alerts, setAlerts] = useState(false);
  const [busy, setBusy] = useState(false);

  const all = useMemo(() => [...ops, ...pending], [ops, pending]);
  const people = useMemo(
    () => new Map(game.people.map((person) => [person.id, person])),
    [game.people],
  );
  const lineup = useMemo(() => effectiveLineup(game, all), [game, all]);
  const answers = useMemo(() => effectiveAnswers(game, all), [game, all]);
  const published = useMemo(
    () =>
      new Map(
        (game.roster?.published?.slots ?? []).map((s) => [s.personId, s.slot]),
      ),
    [game.roster?.published],
  );
  const banners = bannerAlerts(game);
  const roster = game.roster;
  const closed = game.status === "cancelled" || game.status === "postponed";
  const started = Date.now() >= game.startsAt * 1000;
  const frozen = closed || started;
  const staged = roster?.staged ?? 0;
  const isPublished = roster?.state === "published";
  const inCount = game.people.filter(
    (person) => answers.get(person.id)?.status === "in",
  ).length;
  const waiting = all.some(
    (op) => (op.payload as { action?: string }).action === "roster-move",
  );

  const run = async (payload: Parameters<typeof direct>[0], done: string) => {
    setBusy(true);
    try {
      const result = (await direct(payload)) as { conflict?: unknown };
      toast(result.conflict ? "The lineup changed. Try again." : done);
    } catch (error) {
      toast((error as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const tapRow = (row: LineupRow) => {
    const person = row.personId ? people.get(row.personId) : undefined;
    if (swap) {
      if (swap.slot !== row.slot)
        void send(moveOp(game, swap.slot, row.slot, lineup.revision));
      setSwap(null);
      return;
    }
    if (person) setSheet({ person, slot: row.slot });
  };

  const rowView = (row: LineupRow) => {
    const person = row.personId ? people.get(row.personId) : undefined;
    const answer = row.personId ? answers.get(row.personId) : undefined;
    const before = row.personId ? published.get(row.personId) : undefined;
    const note =
      isPublished && row.personId && before !== row.slot
        ? "Not published"
        : null;
    return (
      <li
        key={row.slot}
        className={`player-row${row.queued || answer?.queued ? " is-queued" : ""}`}
      >
        <button
          type="button"
          className="player-row-label"
          aria-pressed={swap?.slot === row.slot}
          disabled={!person && !swap}
          onClick={() => tapRow(row)}
        >
          {person?.number ? (
            <JerseyNumber number={person.number} />
          ) : (
            <span className="jersey-number-gap" aria-hidden />
          )}
          <span className="player-name">
            <strong>{person?.name ?? "Open"}</strong>
            {(row.position || note) && (
              <small>{[row.position, note].filter(Boolean).join(" · ")}</small>
            )}
          </span>
          {answer && answer.status !== "in" && (
            <Badge tone={chipOf(answer.status) === "out" ? "error" : "neutral"}>
              {answerWord(answer.status)}
            </Badge>
          )}
        </button>
      </li>
    );
  };

  const listed = chip
    ? game.people.filter(
        (person) => chipOf(answers.get(person.id)?.status) === chip,
      )
    : [];
  const count = (value: Chip) =>
    game.people.filter(
      (person) => chipOf(answers.get(person.id)?.status) === value,
    ).length;

  const first = banners[0];
  const status = (
    <>
      <div className="dock-line" role="status">
        {swap ? (
          <>
            <span>Swap {swap.name} with</span>
            <Button variant="quiet" onClick={() => setSwap(null)}>
              Cancel
            </Button>
          </>
        ) : (
          <span>
            {!roster
              ? `In ${inCount}`
              : isPublished
                ? `Published ${clock(roster.published?.at ?? game.startsAt, game.timeZone)}${staged ? ` · ${staged} not published` : ""}`
                : `In ${inCount} · Draft`}
          </span>
        )}
      </div>
      {first && (
        <div className="dock-alert">
          <AlertBanner
            alert={first}
            {...props}
            answers={answers}
            people={people}
          />
          {banners.length > 1 && (
            <Button variant="quiet" onClick={() => setAlerts(true)}>
              {plural(banners.length - 1, "more alert")}
            </Button>
          )}
        </div>
      )}
      <SyncStatus {...props} />
    </>
  );

  const actions = !roster ? (
    <Button
      variant="primary"
      disabled={!online || frozen || busy}
      onClick={() =>
        void run(
          {
            action: "roster-rebuild",
            gameId: game.id,
            expectedRevision: null,
          },
          "Lineup built",
        )
      }
    >
      Build lineup
    </Button>
  ) : (
    <>
      <Button
        variant="primary"
        disabled={
          !online || frozen || busy || waiting || (isPublished && staged === 0)
        }
        onClick={() =>
          void run(
            {
              action: isPublished ? "roster-update" : "roster-publish",
              gameId: game.id,
              expectedRevision: roster.revision,
            },
            isPublished ? "Lineup updated" : "Lineup published",
          )
        }
      >
        {busy ? (
          <InFlight>Saving…</InFlight>
        ) : isPublished ? (
          "Update lineup"
        ) : (
          "Publish lineup"
        )}
      </Button>
      {!isPublished && (
        <Button
          disabled={!online || frozen || busy || waiting}
          onClick={() =>
            void run(
              {
                action: "roster-rebuild",
                gameId: game.id,
                expectedRevision: roster.revision,
              },
              "Lineup rebuilt",
            )
          }
        >
          Rebuild
        </Button>
      )}
    </>
  );

  return (
    <GameFrame
      game={game}
      change={props.change}
      status={status}
      actions={actions}
      layers={
        <>
          {sheet && (
            <PlayerSheet
              {...props}
              answers={answers}
              person={sheet.person}
              slot={sheet.slot}
              revision={lineup.revision}
              onSwap={() => {
                setSwap({
                  slot: sheet.slot as string,
                  name: sheet.person.name,
                });
                setSheet(null);
              }}
              onClose={() => setSheet(null)}
            />
          )}
          {alerts && (
            <Sheet title="Alerts" onClose={() => setAlerts(false)}>
              <ul className="alert-list">
                {banners.map((alert) => (
                  <li key={alert.id}>
                    <AlertBanner
                      alert={alert}
                      {...props}
                      answers={answers}
                      people={people}
                    />
                  </li>
                ))}
              </ul>
            </Sheet>
          )}
        </>
      }
    >
      <fieldset className="filter-chips">
        <legend className="sr-only">Show</legend>
        {CHIPS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className="chip"
            aria-pressed={chip === value}
            onClick={() => setChip(chip === value ? null : value)}
          >
            {label} {count(value)}
          </button>
        ))}
      </fieldset>
      {chip ? (
        listed.length === 0 ? (
          <Empty>Nobody.</Empty>
        ) : (
          <ul className="player-rows">
            {listed.map((person) => (
              <li className="player-row" key={person.id}>
                <button
                  type="button"
                  className="player-row-label"
                  onClick={() => setSheet({ person, slot: null })}
                >
                  {person.number && <JerseyNumber number={person.number} />}
                  <span className="player-name">
                    <strong>{person.name}</strong>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : !roster ? (
        <Empty>No lineup yet.</Empty>
      ) : (
        lineup.groups.map((group) => (
          <section className="roster-group" key={group.title}>
            <h3>{group.title}</h3>
            <ul className="player-rows">{group.rows.map(rowView)}</ul>
          </section>
        ))
      )}
    </GameFrame>
  );
}

const fresh = (game: Game, alert: GameAlert) => {
  const viewer = viewerOf(game);
  return {
    mine: Boolean(viewer?.personId) && alert.claimedById === viewer?.personId,
    other:
      Boolean(alert.claimedById) &&
      Boolean(viewer?.personId) &&
      alert.claimedById !== viewer?.personId,
  };
};

/** One open alert with its own actions; the first Captain to claim it holds it. */
export function AlertBanner({
  alert,
  game,
  send,
  online,
  answers,
  people,
}: {
  alert: GameAlert;
  game: Game;
  send: ScreenProps["send"];
  online: boolean;
  answers: Map<string, AnswerState>;
  people: Map<string, Person>;
}) {
  const name = alert.personId ? people.get(alert.personId)?.name : undefined;
  const { mine, other } = fresh(game, alert);
  const min = game.team?.minDressed ?? 0;
  const inCount = game.people.filter(
    (person) => answers.get(person.id)?.status === "in",
  ).length;
  const text =
    alert.kind === "late-out"
      ? `${name ?? "A player"} is out${alert.slot ? ` · ${slotTitle(alert.slot)}` : ""}`
      : alert.kind === "late-in"
        ? `${name ?? "A player"} answered In`
        : alert.kind === "goalie-out"
          ? "Goalie is out"
          : alert.kind === "below-min"
            ? `${inCount} in · minimum ${min}`
            : "The game sheet differs";
  const base = { gameId: game.id, alertId: alert.id } as const;
  const suggest = alert.suggest;
  const who = suggest ? people.get(suggest.personId)?.name : undefined;
  return (
    <div className="alert-banner">
      <span className="alert-text">
        {text}
        {alert.claimedBy && (
          <small>
            {mine ? "You have this" : `${alert.claimedBy} has this`}
          </small>
        )}
      </span>
      {!other && online && (
        <span className="alert-actions">
          {alert.kind === "late-out" && !alert.claimedById && (
            <Button
              onClick={() => void send({ action: "alert-claim", ...base })}
            >
              Claim
            </Button>
          )}
          {alert.kind === "late-out" && suggest && (
            <Button
              variant="primary"
              onClick={() =>
                void send({
                  action: "alert-apply",
                  ...base,
                  slot: suggest.slot,
                  personId: suggest.personId,
                  revision: suggest.revision,
                })
              }
            >
              Move in {who ?? "player"}
            </Button>
          )}
          {alert.kind === "late-in" && (
            <>
              <Button
                variant="primary"
                onClick={() =>
                  void send({ action: "alert-add-spare", ...base })
                }
              >
                Add as spare
              </Button>
              <Button
                onClick={() => void send({ action: "alert-keep-off", ...base })}
              >
                Keep off
              </Button>
            </>
          )}
        </span>
      )}
    </div>
  );
}

/** A player: what they answered, where they play, and the Captain's actions for them. */
function PlayerSheet({
  person,
  slot,
  revision,
  game,
  ops,
  pending,
  answers,
  send,
  onSwap,
  onClose,
}: ScreenProps & {
  person: Person;
  slot: string | null;
  revision: number;
  answers: Map<string, AnswerState>;
  onSwap: () => void;
  onClose: () => void;
}) {
  const answer = answers.get(person.id);
  const marks = effectiveMarks(
    game.attendance,
    [...ops, ...pending],
    game.id,
    [],
  );
  const row = game.answers.find((item) => item.personId === person.id);
  const frozen = Date.now() >= game.startsAt * 1000;
  const to = (target: string) => {
    void send(moveOp(game, slot as string, target, revision));
    onClose();
  };
  return (
    <Sheet title={person.name} onClose={onClose}>
      <p className="game-line">
        {[
          slot ? slotTitle(slot) : null,
          `Answered ${answerWord(answer?.status)}${row?.by && !answer?.queued ? ` by ${row.by}` : ""}`,
          `Roll call ${markWord(marks.get(person.id)?.status ?? null)}`,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <div className="more-actions">
        {(["in", "maybe", "out"] as const).map((status) => (
          <Button
            key={status}
            variant={
              chipOf(answer?.status) === chipOf(status)
                ? "primary"
                : "secondary"
            }
            disabled={frozen}
            onClick={() => {
              void send({
                action: "availability-for",
                gameId: game.id,
                personId: person.id,
                status,
                expectedVersion: answer?.version ?? null,
              });
              onClose();
            }}
          >
            {answerWord(status)}
          </Button>
        ))}
        {slot && (
          <>
            <Button disabled={frozen} onClick={onSwap}>
              Swap
            </Button>
            <Button
              disabled={frozen || slotTitle(slot) === "Spare"}
              onClick={() => to("spare")}
            >
              Spare
            </Button>
            <Button
              disabled={frozen || slotTitle(slot) === "Not playing"}
              onClick={() => to("scratch")}
            >
              Not playing
            </Button>
          </>
        )}
      </div>
    </Sheet>
  );
}
