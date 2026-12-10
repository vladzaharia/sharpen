import { Link } from "@tanstack/react-router";
import { Trophy } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { JerseyNumber } from "../../player";
import { plural } from "../../team/format";
import { Badge, Button, ConfirmDialog, Empty, Sheet } from "../../ui";
import {
  effectiveMarks,
  MARK_WORDS,
  type Mark,
  markWord,
  type Person,
  rollGroups,
} from "./ops";
import { GameFrame, type ScreenProps } from "./tabs";

type Filter = "here" | "late" | "no_show" | "none";
const FILTERS: [Filter, string][] = [
  ["here", "Here"],
  ["late", "Late"],
  ["no_show", "No-show"],
  ["none", "Not marked"],
];
// Late is a warning; No-show and Excused are outcomes, not failures.
const BADGE = {
  late: ["Late", "warning"],
  no_show: ["No-show", "neutral"],
  excused: ["Excused", "neutral"],
} as const;

export function After(props: ScreenProps) {
  const { game, ops, live, send, change } = props;
  const [filter, setFilter] = useState<Filter | null>(null);
  const [sheet, setSheet] = useState<Person | null>(null);
  const [picker, setPicker] = useState(false);
  const [allShowed, setAllShowed] = useState(false);
  const [receipt, setReceipt] = useState<{
    person: Person;
    text: string;
    undo: Mark;
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const { lineup } = useMemo(() => rollGroups(game), [game]);
  const rows = useMemo(() => lineup.flatMap((group) => group.rows), [lineup]);
  const ids = useMemo(() => rows.map((row) => row.person.id), [rows]);
  const marks = useMemo(
    () => effectiveMarks(game.attendance, ops, game.id, ids, live),
    [game.attendance, game.id, ops, ids, live],
  );
  const saved = new Map(game.attendance.map((row) => [row.personId, row]));
  const statusOf = (id: string): Mark => marks.get(id)?.status ?? null;
  const matches = (id: string, value: Filter) =>
    value === "none" ? !statusOf(id) : statusOf(id) === value;
  const count = (value: Filter) =>
    ids.filter((id) => matches(id, value)).length;
  const missing = ids.filter((id) => !statusOf(id));
  const confirmed = Boolean(game.rollCall.at);
  const closed = game.status === "cancelled" || game.status === "postponed";

  // The award the device sees: the saved one, or the change waiting to be sent.
  let mvpId = game.mvp?.personId ?? null;
  for (const { payload } of ops) {
    const op = payload as {
      action?: string;
      gameId?: string;
      personId?: string | null;
    };
    if (op.action === "mvp-set" && op.gameId === game.id)
      mvpId = op.personId ?? null;
  }
  const mvp = game.people.find((person) => person.id === mvpId);
  const played = ids.filter((id) =>
    ["here", "late"].includes(statusOf(id) ?? ""),
  );
  const candidates = rows.filter((row) =>
    played.length ? played.includes(row.person.id) : true,
  );
  const done = confirmed && Boolean(mvp);

  const mark = (person: Person, status: Mark) => {
    setReceipt({
      person,
      text: `${person.number ? `#${person.number} ` : ""}${person.name} · ${status ? markWord(status) : "Cleared"}`,
      undo: statusOf(person.id),
    });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setReceipt(null), 6000);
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
      {receipt && (
        <div className="dock-line" role="status">
          <span>{receipt.text}</span>
          <Button
            variant="quiet"
            onClick={() => {
              setReceipt(null);
              mark(receipt.person, receipt.undo);
              setReceipt(null);
            }}
          >
            Undo
          </Button>
        </div>
      )}
      <div className="dock-line" role="status">
        <span>
          {done
            ? "Done"
            : confirmed
              ? `Confirmed${game.rollCall.by ? ` by ${game.rollCall.by}` : ""}`
              : "Attendance open"}
          {mvp ? ` · MVP ${mvp.name}` : ""}
        </span>
      </div>
    </>
  );

  const actions = closed ? null : !confirmed ? (
    missing.length > 0 ? (
      <Button variant="primary" onClick={() => setAllShowed(true)}>
        All showed
      </Button>
    ) : (
      <Button
        variant="primary"
        onClick={() =>
          void send({ action: "attendance-confirm", gameId: game.id })
        }
      >
        Confirm attendance
      </Button>
    )
  ) : !mvp ? (
    <Button variant="primary" onClick={() => setPicker(true)}>
      <Trophy size={17} aria-hidden /> Choose MVP
    </Button>
  ) : (
    <>
      <Link className="button button--primary" {...change}>
        Next game
      </Link>
      <Link
        className="button button--secondary"
        to="/apps"
        search={change.search}
      >
        Apps
      </Link>
    </>
  );

  const shown = lineup
    .map((group) => ({
      ...group,
      rows: group.rows.filter(
        (row) => !filter || matches(row.person.id, filter),
      ),
    }))
    .filter((group) => group.rows.length);

  return (
    <GameFrame
      props={props}
      status={status}
      actions={actions}
      options={
        confirmed && (
          <Button onClick={() => setPicker(true)} disabled={closed}>
            {mvp ? "Change MVP" : "Choose MVP"}
          </Button>
        )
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
            <MvpPicker
              rows={candidates.map((row) => row.person)}
              chosen={mvpId}
              onClose={() => setPicker(false)}
              onSave={(personId) => {
                setPicker(false);
                void send({
                  action: "mvp-set",
                  gameId: game.id,
                  personId,
                  expectedVersion: game.mvp?.version ?? null,
                });
              }}
            />
          )}
          {allShowed && (
            <ConfirmDialog
              title="All showed"
              confirm="All showed"
              onClose={() => setAllShowed(false)}
              onConfirm={() => {
                setAllShowed(false);
                void send({
                  action: "attendance-all-showed",
                  gameId: game.id,
                  noShow: [],
                });
              }}
            >
              <p>Mark {plural(missing.length, "player")} here and confirm.</p>
            </ConfirmDialog>
          )}
        </>
      }
    >
      <fieldset className="filter-chips">
        <legend className="sr-only">Show</legend>
        <div className="segmented">
          {FILTERS.map(([value, label]) => (
            <Button
              key={value}
              variant="secondary"
              aria-pressed={filter === value}
              onClick={() => setFilter(filter === value ? null : value)}
            >
              {label} <b>{count(value)}</b>
            </Button>
          ))}
        </div>
      </fieldset>
      {shown.length === 0 ? (
        <Empty>{rows.length ? "Nobody." : "No lineup for this game."}</Empty>
      ) : (
        <div className="player-panel">
          {shown.map((group) => (
            <section key={group.title} className="player-section">
              <h3 className="player-group">{group.title}</h3>
              <ul className="player-rows">
                {group.rows.map((row) => {
                  const state = marks.get(row.person.id);
                  const value = state?.status ?? null;
                  const badge =
                    value && value !== "here" ? BADGE[value] : undefined;
                  const by = saved.get(row.person.id)?.by;
                  const note = [
                    mvpId === row.person.id ? "MVP" : null,
                    value && by && !state?.queued
                      ? `${markWord(value)} · ${by}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ");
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
                        {row.person.number ? (
                          <JerseyNumber number={row.person.number} />
                        ) : (
                          <span className="jersey-number-gap" aria-hidden />
                        )}
                        <span className="player-name">
                          <strong>{row.person.name}</strong>
                          {note && <small>{note}</small>}
                        </span>
                        {badge && <Badge tone={badge[1]}>{badge[0]}</Badge>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </GameFrame>
  );
}

/** Radio rows and Save MVP; Clear takes the award away. */
function MvpPicker({
  rows,
  chosen,
  onSave,
  onClose,
}: {
  rows: Person[];
  chosen: string | null;
  onSave: (personId: string | null) => void;
  onClose: () => void;
}) {
  const [pick, setPick] = useState(chosen);
  return (
    <Sheet
      title="MVP"
      onClose={onClose}
      footer={
        <>
          {chosen && <Button onClick={() => onSave(null)}>Clear</Button>}
          <Button
            variant="primary"
            disabled={!pick || pick === chosen}
            onClick={() => onSave(pick)}
          >
            Save MVP
          </Button>
        </>
      }
    >
      <fieldset className="work-choice work-choice--list">
        <legend className="sr-only">MVP</legend>
        {rows.map((person) => (
          <label className="work-option" key={person.id}>
            <input
              type="radio"
              name="mvp"
              value={person.id}
              checked={pick === person.id}
              onChange={() => setPick(person.id)}
            />
            {person.number ? (
              <JerseyNumber number={person.number} />
            ) : (
              <span className="jersey-number-gap" aria-hidden />
            )}
            <span className="work-option-label">
              <strong>{person.name}</strong>
            </span>
          </label>
        ))}
      </fieldset>
    </Sheet>
  );
}
