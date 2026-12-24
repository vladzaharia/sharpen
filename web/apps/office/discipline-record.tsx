import { Temporal } from "@js-temporal/polyfill";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  Calendar,
  Mail,
  Pencil,
  ShieldMinus,
  ShieldPlus,
  User,
  X,
} from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { Button, Empty, SelectField } from "../../../packages/ui/src";
import {
  appealSent,
  counted,
  DISC_REASONS,
  GAMES_SERVED,
  MAJORS,
  PENALTY_SOURCE_NAMES,
  penaltyClass,
  penaltyPeriod,
  THREE_PENALTY_GAMES,
} from "../../../src/copy";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { AppealDeadline } from "../../appeal-deadline";
import { RosterStyles, TeamCrest } from "../../office-roster";
import { Styles } from "../../shell/styles";
import { dateLabel as day } from "../../team/format";
import { scopedSearch, useWorkspace } from "../../workspace";
import type { Form } from "./discipline";
import css from "./discipline.css?url";
import { LeagueChanges } from "./discipline-changes";
import { type Ask, Asked } from "./discipline-confirms";
import {
  type Action,
  lengthOf,
  type Member,
  owedOf,
  type Suspension,
  type View,
} from "./discipline-data";
import { OfficePane } from "./parts/office-pane";

const MARKS = [
  { value: "served", label: "Served" },
  { value: "not-served", label: "Not served" },
  { value: "league-decides", label: "League decides" },
];
const LIFTED = {
  league: "Lifted by the league",
  appeal: "Appeal upheld",
  other: "Lifted",
};
const liftedWhy = (row: Suspension) =>
  LIFTED[row.liftReason as keyof typeof LIFTED] ?? "Lifted";

/** One line of a record: a sign, what it is, and what stands at its end. A press makes it a button. */
function Row({
  sign,
  name,
  under,
  end,
  onPress,
  disabled,
  expanded,
}: {
  sign?: ReactNode;
  name: ReactNode;
  under?: ReactNode;
  end?: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  expanded?: boolean;
}) {
  const body = (
    <>
      {sign}
      <span className="office-discipline__who">
        <b>{name}</b>
        {under && <small>{under}</small>}
      </span>
      {end && <span className="office-discipline__end">{end}</span>}
    </>
  );
  return (
    <li>
      {onPress ? (
        <button
          type="button"
          className="office-discipline__press"
          onClick={onPress}
          disabled={disabled}
          aria-expanded={expanded}
        >
          {body}
        </button>
      ) : (
        body
      )}
    </li>
  );
}

/** One player: what they sit out, what may follow, and what stood before. */
export function RecordPane({
  data,
  teamName,
  personId,
  name,
  member,
  today,
  action,
  edit,
  returned,
  onClose,
}: {
  data: View;
  teamName: string;
  personId: string;
  name: string;
  member?: Member;
  today: string;
  action: Action;
  edit: (form: Form) => void;
  /** The form its Suspend button opened has closed: the sheet opens on that button. */
  returned: boolean;
  onClose: () => void;
}) {
  const { busy, run, reset } = action;
  const { guild } = useWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const [asked, setAsked] = useState<Ask>();
  const [shown, setShown] = useState<readonly string[]>([]);
  const own = data.suspensions.filter(
    (row) =>
      row.personId === personId && (data.manager || row.state === "active"),
  );
  const served = (row: (typeof own)[number]) =>
    !row.openEnded &&
    row.served.filter((game) => game.state === "served").length >=
      Number(row.games);
  const active = own.filter((row) => row.state === "active" && !served(row));
  const before = own.filter((row) => !active.includes(row));
  const open = [...active, ...before.filter((row) => shown.includes(row.id))];
  const warnings = data.warnings.filter((row) => row.personId === personId);
  const dismissed = data.dismissed.filter((row) => row.personId === personId);
  const record = data.record.find((row) => row.personId === personId);
  const owed = owedOf(data, personId);
  const covered = (data.standing[personId]?.covered ?? []).filter(
    (id) => !own.some((row) => row.served.some((game) => game.gameId === id)),
  );
  const ask = (next: Ask) => {
    reset();
    setAsked(next);
  };
  // One lift and one dismissal stand under the record; more than one stand on their own rows.
  const only = active.length === 1 && !warnings.length ? active[0] : undefined;
  const warning = warnings.length === 1 ? warnings[0] : undefined;
  const ticks =
    active.length === 1 &&
    active[0] &&
    !active[0].openEnded &&
    Number(active[0].games) < 13
      ? {
          of: Number(active[0].games),
          done: active[0].served.filter((game) => game.state === "served")
            .length,
        }
      : undefined;
  const suspend = member && (
    <Button
      data-landing={returned || undefined}
      className="office-discipline__wide"
      variant={warning ? "primary" : "secondary"}
      disabled={busy}
      onClick={() => edit({ personId })}
    >
      Suspend
    </Button>
  );

  return (
    <OfficePane
      title={owed ? `${name} sits out` : name}
      fact={owed || teamName}
      onClose={onClose}
      busy={busy}
      refusal={!asked && action.error ? action.error.message : undefined}
      footer={
        data.manager &&
        (warning ? (
          <>
            <Button
              className="office-discipline__wide"
              disabled={busy}
              onClick={() => ask({ kind: "dismiss", id: warning.id })}
            >
              Dismiss
            </Button>
            {suspend}
          </>
        ) : only ? (
          <Button
            className="office-discipline__wide"
            disabled={busy}
            onClick={() => ask({ kind: "lift", id: only.id, row: only })}
          >
            Lift suspension
          </Button>
        ) : (
          suspend
        ))
      }
    >
      <Styles href={css} />
      {ticks && (
        <div
          className="office-discipline__ticks"
          role="img"
          aria-label={`${ticks.done} of ${ticks.of} served`}
        >
          {Array.from({ length: ticks.of }, (_, index) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: the ticks are alike and never move
              key={index}
              data-done={index < ticks.done || undefined}
            />
          ))}
        </div>
      )}
      {data.manager && (
        <LeagueChanges
          data={data}
          teamName={teamName}
          members={member ? [member] : []}
          action={action}
          only={personId}
        />
      )}
      <RosterStyles />
      {warnings.map((row) => (
        <Fragment key={row.id}>
          <section>
            <h3 className="office-discipline__head">
              Likely suspension
              <small>
                {row.opponent},{" "}
                {day(
                  row.localDate,
                  Temporal.Now.plainDateISO(DEFAULT_TIMEZONE),
                )}
              </small>
            </h3>
            <ul className="office-discipline__rows office-discipline__rows--dense">
              {row.penalties.map((line) => (
                <Row
                  key={`${line.period}-${line.clock}-${line.infraction}`}
                  name={`${penaltyPeriod(line.period)}, ${line.clock}`}
                  under={[
                    line.infraction,
                    penaltyClass(line.class).toLowerCase(),
                    line.seconds !== null &&
                      `${Math.round(line.seconds / 60)} min`,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  end={
                    line.sheetDiffers ? (
                      <span className="office-discipline__warn">
                        Sheet differs
                      </span>
                    ) : (
                      PENALTY_SOURCE_NAMES[line.source]
                    )
                  }
                />
              ))}
              {data.manager && !warning && (
                <Row
                  sign={<X aria-hidden size={20} />}
                  name="Dismiss"
                  disabled={busy}
                  onPress={() => ask({ kind: "dismiss", id: row.id })}
                />
              )}
            </ul>
          </section>
          {row.wouldMiss.length > 0 && (
            <section>
              <h3 className="office-discipline__head">
                Would miss
                <small>
                  {row.games === null
                    ? "Until the league rules"
                    : counted(row.games, "game")}
                </small>
              </h3>
              <ul className="office-discipline__rows">
                {row.wouldMiss.map((id) => {
                  const game = data.games[id];
                  return (
                    game && (
                      <Row
                        key={id}
                        sign={
                          <TeamCrest
                            team={{ name: game.opponent, logo_emoji_id: null }}
                          />
                        }
                        name={game.opponent}
                        end={day(
                          game.localDate,
                          Temporal.Now.plainDateISO(DEFAULT_TIMEZONE),
                        )}
                      />
                    )
                  );
                })}
              </ul>
            </section>
          )}
        </Fragment>
      ))}
      {dismissed.length > 0 && (
        <section>
          <h3 className="office-discipline__head">Likely suspension</h3>
          <ul className="office-discipline__rows">
            {dismissed.map((row) => (
              <Row
                key={row.id}
                sign={<X aria-hidden size={20} />}
                name="Dismissed"
                under={[
                  DISC_REASONS.find(([value]) => value === row.reason)?.[1],
                  row.by,
                  row.at &&
                    day(
                      Temporal.Instant.fromEpochMilliseconds(row.at * 1000)
                        .toZonedDateTimeISO(data.timeZone)
                        .toPlainDate()
                        .toString(),
                      Temporal.Now.plainDateISO(DEFAULT_TIMEZONE),
                    ),
                ]
                  .filter(Boolean)
                  .join(", ")}
                end={
                  <Button
                    disabled={busy}
                    onClick={() =>
                      run({
                        action: "warning-restore",
                        id: row.id,
                        expectedVersion: row.version,
                      })
                    }
                  >
                    Bring back
                  </Button>
                }
              />
            ))}
          </ul>
        </section>
      )}
      {open.map((row) => (
        <Fragment key={row.id}>
          {row.served.length > 0 && (
            <section>
              <h3 className="office-discipline__head">
                {GAMES_SERVED}
                <small>
                  {row.served.filter((game) => game.state === "served").length}
                  {row.openEnded ? "" : ` of ${row.games}`} served
                </small>
              </h3>
              <ul className="office-discipline__rows">
                {row.served.map((served) => {
                  const game = data.games[served.gameId];
                  return (
                    <Row
                      key={served.gameId}
                      name={game?.opponent || "Game"}
                      under={
                        game &&
                        day(
                          game.localDate,
                          Temporal.Now.plainDateISO(DEFAULT_TIMEZONE),
                        )
                      }
                      end={
                        data.manager ? (
                          <SelectField
                            className="office-discipline__mark"
                            label={
                              game
                                ? `${game.opponent}, ${day(game.localDate, Temporal.Now.plainDateISO(DEFAULT_TIMEZONE))}`
                                : "Game"
                            }
                            hideLabel
                            options={MARKS}
                            value={served.state}
                            disabled={busy}
                            onValueChange={(state) =>
                              run({
                                action: "susp-game-mark",
                                personId,
                                gameId: served.gameId,
                                state,
                                expectedVersion: served.version,
                              })
                            }
                          />
                        ) : (
                          MARKS.find((mark) => mark.value === served.state)
                            ?.label
                        )
                      }
                    />
                  );
                })}
              </ul>
            </section>
          )}
          <section>
            <h3 className="office-discipline__head">
              {row.kind || "Suspension"}
            </h3>
            <ul className="office-discipline__rows">
              <Row
                sign={<Calendar aria-hidden size={20} />}
                name={day(
                  row.onDate,
                  Temporal.Now.plainDateISO(DEFAULT_TIMEZONE),
                )}
                under={[
                  row.source === "league" ? "League" : "Entered",
                  row.leagueTeam,
                  row.state === "lifted" && liftedWhy(row),
                ]
                  .filter(Boolean)
                  .join(", ")}
              />
              {row.appealSentOn ? (
                <Row
                  sign={<Mail aria-hidden size={20} />}
                  name={appealSent(
                    day(
                      row.appealSentOn,
                      Temporal.Now.plainDateISO(DEFAULT_TIMEZONE),
                    ),
                  )}
                />
              ) : (
                row.appealable &&
                data.manager && (
                  <Row
                    sign={<Mail aria-hidden size={20} />}
                    name="Record an appeal"
                    disabled={busy}
                    onPress={() => ask({ kind: "appeal", id: row.id, row })}
                    end={
                      row.appealDeadline && (
                        <AppealDeadline
                          deadline={row.appealDeadline}
                          today={today}
                        />
                      )
                    }
                  />
                )
              )}
              <Row
                sign={<Pencil aria-hidden size={20} />}
                name="Length and note"
                under={row.note}
                disabled={busy}
                onPress={
                  data.manager && row.state === "active"
                    ? () => edit({ id: row.id })
                    : undefined
                }
                end={lengthOf(row.openEnded ? null : row.games)}
              />
              {data.manager && row.state !== "lifted" && row !== only && (
                <Row
                  sign={<ShieldMinus aria-hidden size={20} />}
                  name="Lift suspension"
                  disabled={busy}
                  onPress={() => ask({ kind: "lift", id: row.id, row })}
                />
              )}
              {data.manager && row.state === "lifted" && (
                <Row
                  sign={<ShieldPlus aria-hidden size={20} />}
                  name="Restore"
                  disabled={busy}
                  onPress={() => ask({ kind: "restore", id: row.id, row })}
                />
              )}
            </ul>
          </section>
        </Fragment>
      ))}
      {covered.length > 0 && (
        <section>
          <h3 className="office-discipline__head">Next games</h3>
          <ul className="office-discipline__rows office-discipline__rows--dense">
            {covered.map((id) => (
              <Row
                key={id}
                name={data.games[id]?.opponent || "Game"}
                end={
                  data.games[id] &&
                  day(
                    data.games[id].localDate,
                    Temporal.Now.plainDateISO(DEFAULT_TIMEZONE),
                  )
                }
              />
            ))}
          </ul>
        </section>
      )}
      {record && (
        <section>
          <h3 className="office-discipline__head">12 months</h3>
          <ul className="office-discipline__rows office-discipline__rows--dense">
            <Row name={THREE_PENALTY_GAMES} end={record.threePenalty} />
            <Row name={MAJORS} end={String(record.majors)} />
          </ul>
        </section>
      )}
      {member && (
        <ul className="office-discipline__rows" aria-label="Player">
          <Row
            sign={<User aria-hidden size={20} />}
            name={`${name}${member.number ? ` ${member.number}` : ""}, ${teamName}`}
            onPress={() =>
              void navigate({
                to: "/players",
                search: scopedSearch(search, guild, { player: personId }),
              })
            }
          />
        </ul>
      )}
      {before.length > 0 && (
        <section>
          <h3 className="office-discipline__head">
            {active.length ? "Before" : "Suspensions"}
          </h3>
          <ul className="office-discipline__rows">
            {before.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  className="office-discipline__press"
                  aria-expanded={shown.includes(row.id)}
                  onClick={() =>
                    setShown(
                      shown.includes(row.id)
                        ? shown.filter((id) => id !== row.id)
                        : [...shown, row.id],
                    )
                  }
                >
                  <span className="office-discipline__who">
                    <b>
                      {day(
                        row.onDate,
                        Temporal.Now.plainDateISO(DEFAULT_TIMEZONE),
                      )}
                      , {lengthOf(row.openEnded ? null : row.games)}
                    </b>
                    {row.state === "lifted" && <small>{liftedWhy(row)}</small>}
                  </span>
                  {row.state === "active" && (
                    <span className="office-discipline__end">Served</span>
                  )}
                </button>
                {data.manager && row.state === "lifted" && (
                  <Button
                    disabled={busy}
                    onClick={() => ask({ kind: "restore", id: row.id, row })}
                  >
                    Restore
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!own.length && !warnings.length && <Empty>No suspensions</Empty>}
      {asked && (
        <Asked
          asked={asked}
          data={data}
          name={name}
          today={today}
          next={covered[0] ? data.games[covered[0]] : undefined}
          action={action}
          onClose={() => {
            reset();
            setAsked(undefined);
          }}
        />
      )}
    </OfficePane>
  );
}
