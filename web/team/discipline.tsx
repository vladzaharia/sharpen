import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useId, useState } from "react";
import {
  APPEAL_RECORD,
  APPEAL_RECORD_CONFIRM,
  appealSent,
  counted,
  GAMES_SERVED,
  gamesLeft,
  HELD_CHOICE,
  heldChoiceTitle,
  KEEP_OURS,
  LIFT_SUSPENSION,
  MAJORS,
  PENALTY_SOURCE_NAMES,
  penaltyClass,
  penaltyPeriod,
  THREE_PENALTY_GAMES,
  USE_LEAGUE,
} from "../../src/copy";
import type { disciplineView } from "../../src/team/discipline";
import { SUSPENSION_NOTE_MAX } from "../../src/team/limits";
import { AppealDeadline } from "../appeal-deadline";
import { PageSheet } from "../apps/page-actions";
import { JerseyDisc } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent, QueryFailure } from "../dashboard";
import { ListRow, RowList } from "../list";
import { useRosterDenial } from "../office-roster";
import {
  type ServerClock,
  useRinkDay,
  withServerClock,
} from "../session-clock";
import {
  Badge,
  Button,
  ConfirmDialog,
  clearToasts,
  Empty,
  Field,
  Form,
  Modal,
  Notice,
  SelectField,
  StatusBadge,
  toast,
} from "../ui";
import { usePageDetail } from "../use-page-search";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";
import { dateLabel as day } from "./format";

type View = NonNullable<ReturnType<typeof disciplineView>> & {
  csrf: string;
  guildId?: string;
};
type Suspension = View["suspensions"][number];
type Member = { personId: string; name: string; number: string };

const LIFT_REASONS = [
  { value: "league", label: "League lifted it" },
  { value: "appeal", label: "Appeal upheld" },
  { value: "other", label: "Other" },
];
const MARKS = [
  { value: "served", label: "Served" },
  { value: "not-served", label: "Not served" },
  { value: "league-decides", label: "League decides" },
];

/** What a suspension owes, from the one standing the dashboard and the profile both read. */
const owedOf = (standing: View["standing"][string] | undefined) =>
  standing && (standing.openEnded || standing.remaining > 0)
    ? gamesLeft(standing.openEnded ? null : standing.remaining)
    : "";

function useDiscipline(teamId: string) {
  const { guild } = useWorkspace();
  return useQuery({
    queryKey: [...workspaceKey(guild), "team-discipline", teamId],
    queryFn: async ({ signal }) => {
      const data = await get<View>("/api/team/discipline", {
        guild,
        values: { team: teamId },
        signal,
      });
      if (data.teamId !== teamId || (data.guildId && data.guildId !== guild))
        throw new Error("Discipline unavailable.");
      return withServerClock(data);
    },
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
}

export function DisciplineSummary({
  teamId,
  members,
  review,
}: {
  teamId: string;
  members: Member[];
  review: () => void;
}) {
  const query = useDiscipline(teamId);
  const data = query.data;
  const today = useRinkDay(data?.timeZone, data?.serverClock);
  if (!query.isSuccess || !data?.manager || !data.reviews.length) return null;
  const first = data.reviews[0];
  if (!first) return null;
  const player = members.find((member) => member.personId === first.personId);
  const ruling = data.suspensions.find((row) => row.id === first.suspensionId);
  const date =
    ruling?.appealable && !ruling.appealSentOn && ruling.state === "active"
      ? ruling.appealDeadline
      : null;
  return (
    <div className="team-review" data-tour="office-discipline-review">
      <div className="team-person">
        {player?.number && <JerseyDisc number={player.number} size={32} />}
        <div>
          <strong>
            {player?.name ??
              ruling?.name ??
              (first.field === "person"
                ? (first.leagueLabel ?? "League player")
                : "Discipline")}
          </strong>
          <span>
            {date ? (
              <AppealDeadline deadline={date} today={today} />
            ) : (
              counted(data.reviews.length, "league change")
            )}
          </span>
        </div>
      </div>
      <Button variant="primary" onClick={review}>
        Review
      </Button>
    </div>
  );
}

export function DisciplinePanel({
  teamId,
  teamName,
  members,
  manager,
}: {
  teamId: string;
  teamName: string;
  members: Member[];
  manager: boolean;
}) {
  const query = useDiscipline(teamId);
  if (query.isError)
    return (
      <QueryFailure error={query.error} retry={() => void query.refetch()} />
    );
  return (
    <QueryContent headed query={query}>
      {(data) => (
        <DisciplineContent
          data={{ ...data, manager: manager && data.manager }}
          teamName={teamName}
          teamId={teamId}
          members={members}
          key={String(manager && data.manager)}
        />
      )}
    </QueryContent>
  );
}

type Held = View["reviews"][number];

const CHOICES = ["person", "origin", "pair"] as const;
const isChoice = (field: string): field is (typeof CHOICES)[number] =>
  (CHOICES as readonly string[]).includes(field);

const lengthOf = (games: number | null) =>
  games === null ? gamesLeft(null) : counted(games, "game");
const playerLabel = ({ name, number }: Member) =>
  number ? `${name} · #${number}` : name;

function Comparison({ row, team }: { row: Held; team: string }) {
  if (row.field === "listed") return <p>No longer on the league list</p>;
  if (row.field === "person") return null;
  if (row.field === "origin")
    return <p>League team · {row.leagueLabel ?? String(row.league)}</p>;
  if (row.field === "pair") {
    const league = row.league as { games: number; onDate: string };
    return (
      <p>
        League · {lengthOf(league.games)} · {day(league.onDate)}
      </p>
    );
  }
  const show = (value: Held["league"]) =>
    row.field === "games"
      ? lengthOf(typeof value === "number" ? value : null)
      : day(String(value));
  return (
    <dl className="roster-facts">
      <div>
        <dt>{team}</dt>
        <dd>{show(row.yours)}</dd>
      </div>
      <div>
        <dt>League</dt>
        <dd>{show(row.league)}</dd>
      </div>
    </dl>
  );
}

type Decision = {
  busy: boolean;
  error: Error | null;
  reset: () => void;
  run: (
    payload: { action: string; [key: string]: unknown },
    done?: () => void,
  ) => void;
};

/** A held change carries its original version until the reviewer closes it. */
function LeagueChanges({
  data,
  team,
  members,
  today,
  action,
}: {
  data: View;
  team: string;
  members: Member[];
  today: string;
  action: Decision;
}) {
  const { busy, error, reset, run } = action;
  const [applying, setApplying] = useState<Held | null>(null);
  const [target, setTarget] = useState("");
  const current = data.reviews.find((row) => row.id === applying?.id);
  const changed = applying && current?.version !== applying.version;
  const player = (row: Held) =>
    members.find((member) => member.personId === row.personId);
  const ruling = (row: Held) =>
    data.suspensions.find((entry) => entry.id === row.suspensionId);
  const nameOf = (row: Held) =>
    row.field === "person"
      ? (row.leagueLabel ?? `League player ${String(row.league)}`)
      : (player(row)?.name ??
        ruling(row)?.name ??
        data.record.find((entry) => entry.personId === row.personId)?.name ??
        "Player");
  const teamOf = (row: Held) =>
    ruling(row)?.teamId === data.teamId ? team : "Current";
  const label = (row: Held) =>
    isChoice(row.field)
      ? HELD_CHOICE
      : row.field === "listed"
        ? LIFT_SUSPENSION
        : USE_LEAGUE;
  const close = () => {
    setApplying(null);
    reset();
  };
  const decide = (row: Held, decision: "apply" | "keep", done?: () => void) =>
    run(
      {
        action: "susp-review",
        reviewId: row.id,
        decision,
        version: row.version,
        ...(isChoice(row.field) ? { target } : {}),
      },
      done,
    );
  return (
    <section className="discipline-held" data-tour="office-league-ruling">
      <h2>{data.reviews.length === 1 ? "League change" : "League changes"}</h2>
      <ul>
        {data.reviews.map((row, index) => {
          const number = player(row)?.number;
          const suspension = ruling(row);
          const date =
            suspension?.appealable && !suspension.appealSentOn
              ? suspension.appealDeadline
              : null;
          const missing = isChoice(row.field) && !row.options?.length;
          return (
            <li key={row.id}>
              <div className="team-person">
                {number && <JerseyDisc number={number} size={32} />}
                <div>
                  <strong>{nameOf(row)}</strong>
                  {date && (
                    <span>
                      <AppealDeadline deadline={date} today={today} />
                    </span>
                  )}
                </div>
              </div>
              <Comparison row={row} team={teamOf(row)} />
              {missing && <Empty>No matches.</Empty>}
              <div className="actions">
                {!isChoice(row.field) && (
                  <Button disabled={busy} onClick={() => decide(row, "keep")}>
                    {KEEP_OURS}
                  </Button>
                )}
                <Button
                  variant={
                    index === 0 && row.field !== "listed"
                      ? "primary"
                      : "secondary"
                  }
                  disabled={busy || missing}
                  onClick={() => {
                    reset();
                    setTarget("");
                    setApplying(row);
                  }}
                >
                  {label(row)}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {applying && (
        <ConfirmDialog
          title={
            isChoice(applying.field)
              ? heldChoiceTitle(applying.field, nameOf(applying))
              : `${label(applying)} for ${nameOf(applying)}?`
          }
          confirm={label(applying)}
          tone={applying.field === "listed" ? "danger" : "primary"}
          busy={busy}
          disabled={
            !!changed ||
            (isChoice(applying.field) &&
              !current?.options?.some((option) => option.value === target))
          }
          error={changed ? null : error}
          onClose={close}
          onConfirm={() => decide(applying, "apply", close)}
        >
          <Comparison row={applying} team={teamOf(applying)} />
          {changed ? (
            <Notice tone="error">
              This change was updated. Review it again.
            </Notice>
          ) : (
            applying.options && (
              <SelectField
                label={
                  applying.field === "person"
                    ? "Player"
                    : applying.field === "origin"
                      ? "Team"
                      : "Suspension"
                }
                empty="Choose one"
                options={applying.options.map((option) => {
                  const member =
                    applying.field === "person" &&
                    members.find((item) => item.personId === option.value);
                  return member
                    ? { ...option, label: playerLabel(member) }
                    : option;
                })}
                disabled={busy}
                value={target}
                onValueChange={setTarget}
              />
            )
          )}
        </ConfirmDialog>
      )}
    </section>
  );
}

function DisciplineContent({
  data,
  teamName,
  teamId,
  members,
}: {
  data: View & { serverClock: ServerClock };
  teamName: string;
  teamId: string;
  members: Member[];
}) {
  const { guild } = useWorkspace();
  const detail = usePageDetail("player");
  const open = detail.value;
  const [adding, setAdding] = useState(false);
  const today = useRinkDay(data.timeZone, data.serverClock);
  const write = useWrite(guild, data.csrf, "team");
  const client = useQueryClient();
  const denied = useRosterDenial(guild, "team-discipline");
  const receipt = `${guild}:discipline:${teamId}`;
  const run: Decision["run"] = async (payload, done) => {
    if (!data.manager || write.isPending) return;
    clearToasts(receipt);
    try {
      await write.mutateAsync(
        payload.action === "susp-add" ? { teamId, ...payload } : payload,
      );
      done?.();
      toast(
        payload.action === "susp-appeal" ? "Appeal recorded." : "Saved.",
        "success",
        receipt,
      );
    } catch (error) {
      if (denied(error)) return;
      if (error instanceof ApiError && error.status === 400 && !error.field)
        void client.invalidateQueries({
          queryKey: [...workspaceKey(guild), "team-discipline", teamId],
        });
      if (!done)
        toast(
          error instanceof Error ? error.message : "Unable to save.",
          "error",
        );
    }
  };
  const action = {
    run,
    busy: write.isPending,
    error: write.error,
    reset: write.reset,
  };
  const people = new Map<
    string,
    { name: string; record?: View["record"][number] }
  >();
  for (const row of data.record)
    people.set(row.personId, { name: row.name, record: row });
  for (const suspension of data.suspensions) {
    if (suspension.state !== "active" && !data.manager) continue;
    const known = people.get(suspension.personId);
    people.set(suspension.personId, {
      name: suspension.name,
      record: known?.record,
    });
  }
  const rows = [...people].map(([personId, { name, record }]) => {
    const active = data.suspensions.filter(
      (row) => row.personId === personId && row.state === "active",
    );
    const appealDates = active
      .filter((row) => row.appealable && !row.appealSentOn)
      .map((row) => row.appealDeadline)
      .filter((date): date is string => !!date)
      .sort();
    const appealDate =
      appealDates.find((date) => date >= today) ?? appealDates.at(-1);
    const owed = owedOf(data.standing[personId]);
    const member = members.find((member) => member.personId === personId);
    return (
      <ListRow
        key={personId}
        name={name}
        lead={
          member?.number ? (
            <JerseyDisc number={member.number} size={32} />
          ) : null
        }
        open={
          <button
            type="button"
            onClick={() => {
              write.reset();
              detail.open(personId);
            }}
          />
        }
        meta={
          <>
            {owed ? (
              <strong>{owed}</strong>
            ) : !active.length && !record ? (
              "Lifted"
            ) : null}
            {record && (
              <span className="discipline-counts">
                {THREE_PENALTY_GAMES} {record.threePenalty} · {MAJORS}{" "}
                {record.majors}
              </span>
            )}
            {appealDate && (
              <AppealDeadline deadline={appealDate} today={today} />
            )}
          </>
        }
        badge={record?.likely && <StatusBadge status="likely-suspension" />}
      />
    );
  });
  const person = open ? people.get(open) : undefined;
  return (
    <div className="team-columns team-rulings">
      {data.manager && data.reviews.length > 0 && (
        <LeagueChanges
          data={data}
          team={teamName}
          members={members}
          today={today}
          action={action}
        />
      )}
      <section className="roster-list" data-tour="office-discipline-records">
        <div className="team-section-title">
          <h2>Records</h2>
          {data.manager && (
            <Button
              disabled={write.isPending || members.length === 0}
              onClick={() => {
                write.reset();
                setAdding(true);
              }}
            >
              <Plus size={17} aria-hidden /> Add suspension
            </Button>
          )}
        </div>
        {rows.length ? (
          <RowList
            label="Discipline"
            cells={{ lead: true, badge: true, last: true }}
          >
            {rows}
          </RowList>
        ) : (
          <Empty>No penalties in 12 months.</Empty>
        )}
      </section>
      {open && person && (
        <PersonSheet
          key={open}
          data={data}
          today={today}
          personId={open}
          name={person.name}
          members={members}
          action={action}
          onClose={detail.close}
        />
      )}
      {data.manager && adding && (
        <SuspensionForm
          members={members}
          action={action}
          today={today}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
}

type RulingIntent = "lift" | "restore" | "appeal" | "edit";

function PersonSheet({
  data,
  today,
  personId,
  name,
  members,
  action,
  onClose,
}: {
  data: View;
  today: string;
  personId: string;
  name: string;
  members: Member[];
  action: Decision;
  onClose: () => void;
}) {
  const { busy, run, error, reset } = action;
  const [confirm, setConfirm] = useState<{
    row: Suspension;
    kind: RulingIntent;
  }>();
  const [adding, setAdding] = useState(false);
  const [reason, setReason] = useState("league");
  const ask = (row: Suspension, kind: RulingIntent) => {
    reset();
    setReason("league");
    setConfirm({ row, kind });
  };
  const close = () => {
    reset();
    setConfirm(undefined);
  };
  const member = members.find((row) => row.personId === personId);
  const suspensions = data.suspensions.filter(
    (row) => row.personId === personId,
  );
  const current = suspensions.find((row) => row.id === confirm?.row.id);
  const changed = !!confirm && current?.version !== confirm.row.version;
  const warnings = data.warnings.filter((row) => row.personId === personId);
  const standing = data.standing[personId];
  const covered = (standing?.covered ?? []).filter(
    (id) =>
      !suspensions.some((row) => row.served.some((game) => game.gameId === id)),
  );
  const gameLabel = (id: string) => {
    const found = data.games[id];
    return found ? `${day(found.localDate)} · ${found.opponent}` : "Game";
  };
  return (
    <PageSheet
      title={name}
      titleContent={
        <div className="team-person">
          {member?.number && <JerseyDisc number={member.number} size={32} />}
          <div>
            <h2>{name}</h2>
            {owedOf(standing) && <span>{owedOf(standing)}</span>}
          </div>
        </div>
      }
      onClose={onClose}
      busy={busy}
      footer={
        data.manager &&
        member && (
          <Button
            variant="primary"
            onClick={() => {
              reset();
              setAdding(true);
            }}
            disabled={busy}
          >
            Add suspension
          </Button>
        )
      }
    >
      {suspensions.map((row) => (
        <section className="discipline-block" key={row.id}>
          <header className="discipline-line">
            <h3>{lengthOf(row.openEnded ? null : row.games)}</h3>
            {row.state === "lifted" && <Badge>Lifted</Badge>}
          </header>
          <p className="discipline-meta">
            {row.source === "league"
              ? `League · ${day(row.onDate)}`
              : `Entered · ${day(row.onDate)}`}
            {row.leagueTeam ? ` · ${row.leagueTeam}` : ""}
          </p>
          {row.note && <p>{row.note}</p>}
          {row.state === "lifted" && row.liftReason && (
            <span className="discipline-meta">
              {
                LIFT_REASONS.find((item) => item.value === row.liftReason)
                  ?.label
              }
            </span>
          )}
          {row.state === "active" && row.appealable && (
            <p className="discipline-meta">
              {row.appealSentOn ? (
                appealSent(day(row.appealSentOn))
              ) : row.appealDeadline ? (
                <AppealDeadline deadline={row.appealDeadline} today={today} />
              ) : null}
            </p>
          )}
          {data.manager && (
            <div className="actions">
              {row.state === "active" ? (
                <>
                  <Button disabled={busy} onClick={() => ask(row, "edit")}>
                    Edit
                  </Button>
                  {row.appealable && !row.appealSentOn && (
                    <Button disabled={busy} onClick={() => ask(row, "appeal")}>
                      Appeal sent
                    </Button>
                  )}
                  <Button
                    variant="quiet"
                    className="is-danger"
                    disabled={busy}
                    onClick={() => ask(row, "lift")}
                  >
                    Lift
                  </Button>
                </>
              ) : (
                row.state === "lifted" && (
                  <Button disabled={busy} onClick={() => ask(row, "restore")}>
                    Restore
                  </Button>
                )
              )}
            </div>
          )}
          {row.served.length > 0 && (
            <div className="discipline-games">
              <h4>{GAMES_SERVED}</h4>
              <ul className="discipline-list">
                {row.served.map((served) => (
                  <li key={served.gameId}>
                    <span>{gameLabel(served.gameId)}</span>
                    {data.manager ? (
                      <SelectField
                        label={`Mark ${gameLabel(served.gameId)}`}
                        hideLabel
                        options={MARKS}
                        value={served.state}
                        disabled={busy}
                        onValueChange={(state) => {
                          if (state !== served.state)
                            run({
                              action: "susp-game-mark",
                              personId,
                              gameId: served.gameId,
                              state,
                              expectedVersion: served.version,
                            });
                        }}
                      />
                    ) : (
                      <span className="discipline-meta">
                        {
                          MARKS.find((mark) => mark.value === served.state)
                            ?.label
                        }
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ))}
      {covered.length > 0 && (
        <section className="discipline-block">
          <h4>Next games</h4>
          <ul className="discipline-list">
            {covered.map((id) => (
              <li key={id}>{gameLabel(id)}</li>
            ))}
          </ul>
        </section>
      )}
      {warnings.map((warning) => (
        <section className="discipline-block" key={warning.id}>
          <header className="discipline-line">
            <h3>Likely suspension</h3>
          </header>
          <p className="discipline-meta">
            {day(warning.localDate)} · {warning.opponent}
          </p>
          <ul className="discipline-list">
            {warning.penalties.map((penalty) => (
              <li
                key={`${penalty.period}:${penalty.clock}:${penalty.infraction}`}
              >
                <span>
                  {[penaltyPeriod(penalty.period), penalty.clock]
                    .filter(Boolean)
                    .join(" ")}{" "}
                  · {penalty.infraction}
                  {penalty.seconds !== null
                    ? ` · ${Math.round(penalty.seconds / 60)} min`
                    : ""}
                  {` · ${penaltyClass(penalty.class)} · ${PENALTY_SOURCE_NAMES[penalty.source]}`}
                </span>
                {penalty.sheetDiffers && <StatusBadge status="sheet-differs" />}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!suspensions.length && !warnings.length && (
        <Empty>No suspensions.</Empty>
      )}
      {data.manager && confirm && confirm.kind !== "edit" && (
        <ConfirmDialog
          title={
            confirm.kind === "appeal"
              ? `${APPEAL_RECORD} for ${name}?`
              : `${confirm.kind === "lift" ? "Lift" : "Restore"} suspension for ${name}?`
          }
          confirm={
            confirm.kind === "appeal"
              ? APPEAL_RECORD_CONFIRM
              : confirm.kind === "lift"
                ? "Lift"
                : "Restore"
          }
          tone={confirm.kind === "appeal" ? "primary" : "danger"}
          busy={busy}
          disabled={changed}
          error={changed ? null : error}
          onClose={close}
          onConfirm={() =>
            run(
              {
                action: `susp-${confirm.kind}`,
                id: confirm.row.id,
                ...(confirm.kind === "lift" ? { reason } : {}),
                expectedVersion: confirm.row.version,
              },
              close,
            )
          }
        >
          <p>
            {lengthOf(confirm.row.openEnded ? null : confirm.row.games)} ·{" "}
            {day(confirm.row.onDate)}
          </p>
          {changed ? (
            <Notice tone="error">The ruling changed. Review it again.</Notice>
          ) : confirm.kind === "lift" ? (
            <SelectField
              label="Reason"
              options={LIFT_REASONS}
              value={reason}
              onValueChange={setReason}
              disabled={busy}
            />
          ) : confirm.kind === "appeal" ? (
            <>
              {confirm.row.appealDeadline && (
                <AppealDeadline
                  deadline={confirm.row.appealDeadline}
                  today={today}
                />
              )}
              <p>Was the appeal already sent to the league?</p>
            </>
          ) : null}
        </ConfirmDialog>
      )}
      {data.manager && confirm?.kind === "edit" && (
        <SuspensionForm
          edit={confirm.row}
          current={current}
          members={members}
          today={today}
          action={action}
          onClose={close}
        />
      )}
      {data.manager && adding && (
        <SuspensionForm
          personId={personId}
          members={members}
          action={action}
          today={today}
          onClose={() => setAdding(false)}
        />
      )}
    </PageSheet>
  );
}

function SuspensionForm({
  edit,
  current,
  members,
  personId,
  today,
  action,
  onClose,
}: {
  edit?: Suspension;
  current?: Suspension;
  members: Member[];
  personId?: string;
  today: string;
  action: Decision;
  onClose: () => void;
}) {
  const { busy, run, error, reset } = action;
  const [base, setBase] = useState(edit);
  const [who, setWho] = useState(personId ?? edit?.personId ?? "");
  const [games, setGames] = useState(String(edit?.games ?? ""));
  const [open, setOpen] = useState(edit?.openEnded ?? false);
  const [date, setDate] = useState(edit?.onDate ?? today);
  const [note, setNote] = useState(edit?.note ?? "");
  const player = members.find((member) => member.personId === who);
  const changed = base && current?.version !== base.version;
  const missing = !base && !!who && !player;
  const id = useId();
  const blocked = busy || !who || missing || !!changed;
  const close = () => {
    reset();
    onClose();
  };
  const field = error instanceof ApiError ? error.field : undefined;
  const update = (saveDraft: boolean) => {
    if (!current || !base) return;
    if (
      !saveDraft ||
      (open === base.openEnded && (open || games === String(base.games)))
    ) {
      setOpen(current.openEnded);
      setGames(String(current.games ?? ""));
    }
    if (!saveDraft || date === base.onDate) setDate(current.onDate);
    if (!saveDraft || note === base.note) setNote(current.note);
    setBase(current);
    reset();
  };
  return (
    <Modal
      title={edit ? "Edit suspension" : "Add suspension"}
      onClose={close}
      busy={busy}
      footer={
        <>
          <Button onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={id} variant="primary" disabled={blocked}>
            Save
          </Button>
        </>
      }
    >
      <Form
        id={id}
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (blocked) return;
          run(
            {
              ...(base
                ? {
                    action: "susp-edit",
                    id: base.id,
                    expectedVersion: base.version,
                  }
                : { action: "susp-add", personId: who }),
              ...(open ? { openEnded: true } : { games: Number(games) }),
              date,
              note,
            },
            close,
          );
        }}
      >
        {edit || personId ? (
          <div className="team-person">
            {player?.number && <JerseyDisc number={player.number} size={32} />}
            <strong>{player?.name ?? base?.name}</strong>
          </div>
        ) : (
          <SelectField
            label="Player"
            empty="Choose a player"
            options={members.map((member) => ({
              value: member.personId,
              label: playerLabel(member),
            }))}
            value={who}
            onValueChange={setWho}
            disabled={busy}
            required
          />
        )}
        {missing && (
          <Notice tone="error">This player is no longer on the team.</Notice>
        )}
        {(changed ||
          (error && !["date", "games", "note"].includes(field ?? ""))) && (
          <div className="roster-conflict">
            <Notice tone="error">
              {changed
                ? "The ruling changed. Review it again."
                : error?.message}
            </Notice>
            {changed && current?.state === "active" && (
              <>
                <dl className="roster-facts">
                  <div>
                    <dt>Current</dt>
                    <dd>
                      {lengthOf(current.openEnded ? null : current.games)} ·{" "}
                      {day(current.onDate)}
                    </dd>
                  </div>
                  {current.note && (
                    <div>
                      <dt>Note</dt>
                      <dd>{current.note}</dd>
                    </div>
                  )}
                </dl>
                <div className="actions">
                  <Button onClick={() => update(false)}>Use current</Button>
                  <Button onClick={() => update(true)}>Keep my edits</Button>
                </div>
              </>
            )}
          </div>
        )}
        <div className="suspension-length">
          <SelectField
            label="Length"
            options={[
              { value: "games", label: "Games" },
              { value: "open", label: gamesLeft(null) },
            ]}
            value={open ? "open" : "games"}
            disabled={busy}
            onValueChange={(value) => setOpen(value === "open")}
          />
          {!open && (
            <Field
              label="Games"
              error={field === "games" ? error?.message : undefined}
            >
              <input
                name="games"
                type="number"
                inputMode="numeric"
                min={1}
                max={99}
                required
                value={games}
                disabled={busy}
                onChange={(event) => {
                  setGames(event.target.value);
                  if (field === "games") reset();
                }}
              />
            </Field>
          )}
        </div>
        <Field
          label="Date"
          error={field === "date" ? error?.message : undefined}
        >
          <input
            name="date"
            type="date"
            max={today}
            required
            value={date}
            disabled={busy}
            onChange={(event) => {
              setDate(event.target.value);
              if (field === "date") reset();
            }}
          />
        </Field>
        <Field
          label="Note for managers, Captains and Alternates"
          error={field === "note" ? error?.message : undefined}
        >
          <textarea
            rows={2}
            name="note"
            maxLength={SUSPENSION_NOTE_MAX}
            value={note}
            disabled={busy}
            onChange={(event) => {
              setNote(event.target.value);
              if (field === "note") reset();
            }}
          />
        </Field>
      </Form>
    </Modal>
  );
}
