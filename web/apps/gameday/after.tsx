import { Link, useSearch } from "@tanstack/react-router";
import { Trophy } from "lucide-react";
import { useState } from "react";
import { Badge, Button, ConfirmDialog, Empty, Sheet } from "../../ui";
import { usePageChange } from "../../use-page-search";
import { scopedSearch } from "../../workspace";
import { RallyActions } from "../device/phone";
import { useAttendance } from "./attendance";
import { calendarLink } from "./calendar-search";
import { useHome } from "./data";
import type { DockLine } from "./dock";
import { GameFrame, type ScreenProps } from "./frame";
import { effectiveMvp, MARK_BADGE, markWord, type Person } from "./ops";
import { Jersey } from "./parts";
import { Penalties } from "./penalties";
import { GameSuspensions } from "./player-discipline";
import { ResultRow } from "./result";

type Filter = "here" | "late" | "no_show" | "none";
const FILTERS: [Filter, string][] = [
  ["here", "Here"],
  ["late", "Late"],
  ["no_show", "No-show"],
  ["none", "Not marked"],
];

export function After(props: ScreenProps) {
  const scope = useSearch({ strict: false });
  const { game, guild, ops, send, change, online } = props;
  const update = usePageChange();
  const filter = FILTERS.find(([id]) => id === scope.attendance)?.[0];
  const [picker, setPicker] = useState(false);
  const {
    lineup,
    ids,
    marks,
    statusOf,
    missing,
    confirmed,
    closed,
    receipt,
    edit,
    layers,
    showAll,
    now,
  } = useAttendance(props);
  const saved = new Map(game.attendance.map((row) => [row.personId, row]));
  const matches = (id: string, value: Filter) =>
    value === "none" ? !statusOf(id) : statusOf(id) === value;
  const count = (value: Filter) =>
    ids.filter((id) => matches(id, value)).length;
  const mvp = effectiveMvp(game, ops);
  const candidates = game.people.filter((person) =>
    game.mvpCandidates.includes(person.id),
  );
  const noMvp = !mvp && !candidates.length;
  const done = confirmed && (Boolean(game.mvp?.personId) || noMvp);
  const home = useHome(guild, done && !closed ? game.teamId : undefined);
  const next =
    !home.error && home.data
      ? [home.data.today, ...home.data.upcoming].find(
          (item) =>
            item &&
            item.id !== game.id &&
            item.startsAt * 1000 > Math.max(now, game.startsAt * 1000) &&
            item.status !== "cancelled" &&
            item.status !== "postponed",
        )
      : null;
  const status: DockLine = receipt ?? {
    text: [
      confirmed
        ? `Confirmed${game.rollCall.by ? ` by ${game.rollCall.by}` : ""}`
        : "Attendance open",
      mvp ? `MVP ${mvp.name}` : confirmed && noMvp ? "No eligible MVP" : null,
    ]
      .filter(Boolean)
      .join(" · "),
  };
  if (closed)
    return (
      <GameFrame props={props} actions={null}>
        {online && <RallyActions game={game} />}
        <Empty
          action={
            <Link className="button button--secondary" {...change}>
              Change game
            </Link>
          }
        >
          {closed}
        </Empty>
      </GameFrame>
    );
  const actions = !confirmed ? (
    missing.length > 0 ? (
      <Button variant="primary" onClick={showAll}>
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
  ) : !done ? (
    <Button
      variant="primary"
      disabled={Boolean(mvp)}
      onClick={() => setPicker(true)}
    >
      <Trophy size={17} aria-hidden /> Choose MVP
    </Button>
  ) : !home.data && home.isLoading ? (
    <Button variant="primary" disabled>
      Next game
    </Button>
  ) : next ? (
    <Link
      className="button button--primary"
      to="/apps/gameday/$gameId"
      params={{ gameId: next.id }}
      search={scopedSearch(scope, guild, { team: game.teamId })}
    >
      Next game
    </Link>
  ) : (
    <Link
      className="button button--primary"
      {...calendarLink(scope, guild, game.teamId)}
    >
      Calendar
    </Link>
  );

  const shown = lineup
    .map((group) => ({
      ...group,
      rows: group.rows.filter(
        (row) => !filter || matches(row.person.id, filter),
      ),
    }))
    .filter((group) => group.rows.length);
  const saveMvp = (personId: string | null) => {
    setPicker(false);
    void send({
      action: "mvp-set",
      gameId: game.id,
      personId,
      expectedVersion: game.mvp?.version ?? null,
    });
  };

  return (
    <GameFrame
      props={props}
      status={status}
      actions={actions}
      aside={
        <>
          <Penalties game={game} ops={ops} send={send} />
          <GameSuspensions guild={guild} game={game} />
        </>
      }
      options={
        confirmed &&
        !noMvp && (
          <Button onClick={() => setPicker(true)}>
            {!candidates.length
              ? "Clear MVP"
              : mvp
                ? "Change MVP"
                : "Choose MVP"}
          </Button>
        )
      }
      layers={
        <>
          {layers}
          {picker && mvp && !candidates.length && (
            <ConfirmDialog
              title="Clear MVP?"
              confirm="Clear MVP"
              onClose={() => setPicker(false)}
              onConfirm={() => saveMvp(null)}
            >
              <p>{mvp.name}</p>
            </ConfirmDialog>
          )}
          {picker && candidates.length > 0 && (
            <MvpPicker
              rows={candidates}
              chosen={mvp?.id ?? null}
              onClose={() => setPicker(false)}
              onSave={saveMvp}
            />
          )}
        </>
      }
    >
      {online && <RallyActions game={game} />}
      <ResultRow
        game={game}
        nowMs={now}
        ops={ops}
        online={online}
        send={send}
      />
      <header className="gd-title">
        <h2>Attendance</h2>
        <span>
          {count("here")} of {ids.length} here
        </span>
      </header>
      <fieldset className="filter-chips">
        <legend className="sr-only">Show</legend>
        <div className="segmented">
          {FILTERS.map(([value, label]) => (
            <Button
              key={value}
              variant="secondary"
              aria-pressed={filter === value}
              onClick={() =>
                update({ attendance: filter === value ? undefined : value })
              }
            >
              {label} <b>{count(value)}</b>
            </Button>
          ))}
        </div>
      </fieldset>
      {shown.length === 0 ? (
        <Empty>
          {ids.length
            ? "Nobody."
            : game.lineupEnabled === false
              ? "Nobody answered in."
              : "No lineup for this game."}
        </Empty>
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
                    value && value !== "here" ? MARK_BADGE[value] : undefined;
                  const by = saved.get(row.person.id)?.by;
                  const note = [
                    mvp?.id === row.person.id ? "MVP" : null,
                    !value || value === "late" ? row.timing : null,
                    value === "here" ? markWord(value) : null,
                    state?.queued
                      ? "To send"
                      : value && by
                        ? `Marked by ${by}`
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
                        onClick={() => edit(row)}
                      >
                        <Jersey number={row.person.number} />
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
      <fieldset className="work-choice work-choice--list pick-list">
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
            <Jersey number={person.number} />
            <span className="work-option-label">
              <strong>{person.name}</strong>
            </span>
          </label>
        ))}
      </fieldset>
    </Sheet>
  );
}
