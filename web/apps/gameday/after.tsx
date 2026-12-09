import { useMemo, useState } from "react";
import { JerseyNumber } from "../../player";
import { Badge, Button, Empty, Sheet } from "../../ui";
import {
  effectiveMarks,
  MARK_WORDS,
  type Mark,
  markWord,
  type Person,
  rollGroups,
} from "./ops";
import { GameFrame, type ScreenProps, SyncStatus } from "./tabs";

type Filter = "all" | "here" | "late" | "no_show" | "excused" | "none";
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["here", "Here"],
  ["late", "Late"],
  ["no_show", "No-show"],
  ["excused", "Excused"],
  ["none", "Not marked"],
];
const BADGE = {
  late: ["Late", "warning"],
  no_show: ["No-show", "error"],
  excused: ["Excused", "neutral"],
} as const;

export function After(props: ScreenProps) {
  const { game, ops, pending, send } = props;
  const [filter, setFilter] = useState<Filter>("all");
  const [sheet, setSheet] = useState<Person | null>(null);
  const [picker, setPicker] = useState(false);

  const rows = useMemo(() => {
    const { lineup } = rollGroups(game);
    return lineup.flatMap((group) => group.rows);
  }, [game]);
  const ids = useMemo(() => rows.map((row) => row.person.id), [rows]);
  const all = useMemo(() => [...ops, ...pending], [ops, pending]);
  const marks = useMemo(
    () => effectiveMarks(game.attendance, all, game.id, ids),
    [game.attendance, game.id, all, ids],
  );
  const statusOf = (id: string): Mark => marks.get(id)?.status ?? null;
  const count = (value: Filter) =>
    ids.filter((id) =>
      value === "all"
        ? true
        : value === "none"
          ? !statusOf(id)
          : statusOf(id) === value,
    ).length;
  const shown = rows.filter((row) => {
    const status = statusOf(row.person.id);
    return filter === "all"
      ? true
      : filter === "none"
        ? !status
        : status === filter;
  });

  // The award the device sees: the saved one with an unsent change applied.
  let mvpId = game.mvp?.personId ?? null;
  let mvpVersion = game.mvp?.version ?? null;
  for (const { payload } of all) {
    const op = payload as {
      action?: string;
      gameId?: string;
      personId?: string | null;
    };
    if (op.action === "mvp-set" && op.gameId === game.id) {
      mvpId = op.personId ?? null;
      mvpVersion = mvpVersion === null ? 0 : mvpVersion + 1;
    }
  }
  const mvp = game.people.find((person) => person.id === mvpId);
  const setMvp = (personId: string | null) => {
    void send({
      action: "mvp-set",
      gameId: game.id,
      personId,
      expectedVersion: mvpVersion,
    });
    setPicker(false);
  };
  const played = ids.filter((id) =>
    ["here", "late"].includes(statusOf(id) ?? ""),
  );
  const candidates = rows.filter((row) =>
    played.length ? played.includes(row.person.id) : true,
  );

  const mark = (person: Person, status: Mark) => {
    void send({
      action: "attendance-mark",
      gameId: game.id,
      personId: person.id,
      status,
      expectedVersion: marks.get(person.id)?.version ?? null,
      deviceAt: Date.now(),
    });
    setSheet(null);
  };

  const status = (
    <>
      <div className="dock-line" role="status">
        <span>
          Here {count("here") + count("late")}/{ids.length}
          {count("none") ? ` · ${count("none")} not marked` : ""}
        </span>
      </div>
      <SyncStatus {...props} />
    </>
  );

  return (
    <GameFrame
      game={game}
      change={props.change}
      status={status}
      actions={
        <Button variant="primary" onClick={() => setPicker(true)}>
          {mvp ? `MVP ${mvp.name}` : "Set MVP"}
        </Button>
      }
      layers={
        <>
          {sheet && (
            <Sheet title={sheet.name} onClose={() => setSheet(null)}>
              <div className="more-actions">
                {(["here", "late", "no_show", "excused"] as const).map(
                  (value) => (
                    <Button
                      key={value}
                      variant={
                        statusOf(sheet.id) === value ? "primary" : "secondary"
                      }
                      onClick={() => mark(sheet, value)}
                    >
                      {MARK_WORDS[value]}
                    </Button>
                  ),
                )}
                <Button
                  disabled={!statusOf(sheet.id)}
                  onClick={() => mark(sheet, null)}
                >
                  Clear
                </Button>
              </div>
            </Sheet>
          )}
          {picker && (
            <Sheet
              title="MVP"
              onClose={() => setPicker(false)}
              footer={
                <Button disabled={!mvp} onClick={() => setMvp(null)}>
                  Clear
                </Button>
              }
            >
              <ul className="player-rows">
                {candidates.map((row) => (
                  <li className="player-row" key={row.person.id}>
                    <button
                      type="button"
                      className="player-row-label"
                      aria-pressed={mvpId === row.person.id}
                      onClick={() => setMvp(row.person.id)}
                    >
                      {row.person.number && (
                        <JerseyNumber number={row.person.number} />
                      )}
                      <span className="player-name">
                        <strong>{row.person.name}</strong>
                      </span>
                      {mvpId === row.person.id && (
                        <Badge tone="success">MVP</Badge>
                      )}
                    </button>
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
        {FILTERS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className="chip"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {label} {count(value)}
          </button>
        ))}
      </fieldset>
      {shown.length === 0 ? (
        <Empty>{rows.length ? "Nobody." : "No lineup."}</Empty>
      ) : (
        <ul className="player-rows">
          {shown.map((row) => {
            const state = marks.get(row.person.id);
            const value = state?.status ?? null;
            const badge = value && value !== "here" ? BADGE[value] : undefined;
            return (
              <li
                key={row.person.id}
                className={`player-row player-row--${value ?? "none"}${state?.queued ? " is-queued" : ""}`}
              >
                <button
                  type="button"
                  className="player-row-label"
                  onClick={() => setSheet(row.person)}
                >
                  <span className="roll-mark" aria-hidden />
                  {row.person.number && (
                    <JerseyNumber number={row.person.number} />
                  )}
                  <span className="player-name">
                    <strong>{row.person.name}</strong>
                    {value === "here" && <small>{markWord(value)}</small>}
                  </span>
                  {mvpId === row.person.id && <Badge tone="success">MVP</Badge>}
                  {badge && <Badge tone={badge[1]}>{badge[0]}</Badge>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </GameFrame>
  );
}
