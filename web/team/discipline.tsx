import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import {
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
  Empty,
  Field,
  Form,
  formData,
  Modal,
  Notice,
  Panel,
  SelectField,
  Sheet,
  StatusBadge,
  toast,
} from "../ui";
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
              (first.field === "person" ? String(first.league) : "Discipline")}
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
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null | false>(false);
  if (query.isError)
    return (
      <QueryFailure error={query.error} retry={() => void query.refetch()} />
    );
  return (
    <QueryContent query={query}>
      {(data) => (
        <DisciplineContent
          data={{ ...data, manager: manager && data.manager }}
          teamName={teamName}
          teamId={teamId}
          members={members}
          open={open}
          setOpen={setOpen}
          adding={adding}
          setAdding={setAdding}
        />
      )}
    </QueryContent>
  );
}

type Held = View["reviews"][number];

const CHOICES = ["person", "origin", "pair"] as const;
const isChoice = (field: string): field is (typeof CHOICES)[number] =>
  (CHOICES as readonly string[]).includes(field);

/** The league's value and the team's, in words, for a held change. */
function heldText(row: Held) {
  if (row.field === "listed") return "No longer on the league list";
  if (row.field === "person" || row.field === "origin")
    return `League: ${String(row.league)}`;
  if (row.field === "pair") {
    const league = row.league as { games: number; onDate: string };
    return `League: ${gamesLeft(league.games)} · ${day(league.onDate)}`;
  }
  const show = (value: Held["league"]) =>
    row.field === "games"
      ? gamesLeft(typeof value === "number" ? value : null)
      : day(String(value));
  return `League: ${show(row.league)} · Yours: ${show(row.yours)}`;
}

/** Held changes a manager decides here: a length, a date, a suspension the league no longer lists, or who or which it is. */
function LeagueChanges({
  rows,
  names,
  busy,
  run,
}: {
  rows: Held[];
  names: Map<string, string>;
  busy: boolean;
  run: (payload: object, done?: () => void) => void;
}) {
  const [applying, setApplying] = useState<Held | null>(null);
  const [target, setTarget] = useState("");
  if (!rows.length) return null;
  const nameOf = (row: Held) =>
    row.field === "person"
      ? String(row.league)
      : (names.get(row.personId ?? "") ?? "Player");
  const label = (row: Held) =>
    isChoice(row.field)
      ? HELD_CHOICE
      : row.field === "listed"
        ? LIFT_SUSPENSION
        : USE_LEAGUE;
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
    <div className="discipline-held">
      <ul className="discipline-list">
        {rows.map((row) => (
          <li key={row.id}>
            <span>{nameOf(row)}</span>
            <span className="discipline-meta">{heldText(row)}</span>
            <Button
              disabled={busy}
              onClick={() => {
                setTarget(row.options?.[0]?.value ?? "");
                setApplying(row);
              }}
            >
              {label(row)}
            </Button>
            {!isChoice(row.field) && (
              <Button disabled={busy} onClick={() => decide(row, "keep")}>
                {KEEP_OURS}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {applying && (
        <ConfirmDialog
          title={
            isChoice(applying.field)
              ? heldChoiceTitle(applying.field, nameOf(applying))
              : `${label(applying)} for ${nameOf(applying)}?`
          }
          confirm={label(applying)}
          busy={busy}
          onClose={() => setApplying(null)}
          onConfirm={() => decide(applying, "apply", () => setApplying(null))}
        >
          {applying.options ? (
            <SelectField
              label={nameOf(applying)}
              hideLabel
              options={applying.options}
              value={target}
              onValueChange={setTarget}
            />
          ) : (
            <p>{heldText(applying)}</p>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}

function DisciplineContent({
  data,
  teamName,
  teamId,
  members,
  open,
  setOpen,
  adding,
  setAdding,
}: {
  data: View & { serverClock: ServerClock };
  teamName: string;
  teamId: string;
  members: Member[];
  open: string | null;
  setOpen: (id: string | null) => void;
  adding: string | null | false;
  setAdding: (id: string | null | false) => void;
}) {
  const { guild } = useWorkspace();
  const today = useRinkDay(data.timeZone, data.serverClock);
  const write = useWrite(guild, data.csrf, "team");
  const denied = useRosterDenial(guild, "team-discipline");
  const run = (payload: object, done?: () => void) => {
    if (!data.manager || write.isPending) return;
    write
      .mutateAsync(
        (payload as { action: string }).action === "susp-add"
          ? { teamId, ...payload }
          : payload,
      )
      .then(() => done?.())
      .catch((error: unknown) => {
        if (denied(error)) return;
        toast(
          error instanceof Error ? error.message : "Unable to save.",
          "error",
        );
      });
  };
  const people = new Map<
    string,
    { name: string; record?: View["record"][number] }
  >();
  for (const row of data.record)
    people.set(row.personId, { name: row.name, record: row });
  for (const suspension of data.suspensions) {
    if (suspension.state !== "active") continue;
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
    const appealDate = active
      .filter((row) => row.appealable && !row.appealSentOn)
      .map((row) => row.appealDeadline)
      .filter((date): date is string => !!date)
      .sort()[0];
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
        open={<button type="button" onClick={() => setOpen(personId)} />}
        meta={
          <>
            {owed && (
              <>
                <strong>{owed}</strong> ·{" "}
              </>
            )}
            {THREE_PENALTY_GAMES}&nbsp;{record?.threePenalty ?? 0} · {MAJORS}
            &nbsp;{record?.majors ?? 0}
            {appealDate && (
              <>
                <br />
                <AppealDeadline deadline={appealDate} today={today} />
              </>
            )}
          </>
        }
        badge={record?.likely && <StatusBadge status="likely-suspension" />}
      />
    );
  });
  const person = open ? people.get(open) : undefined;
  return (
    <Panel
      title={`Discipline · ${teamName}`}
      actions={
        data.manager && (
          <Button
            disabled={write.isPending || members.length === 0}
            onClick={() => {
              write.reset();
              setAdding(null);
            }}
          >
            <Plus size={17} aria-hidden /> Add suspension
          </Button>
        )
      }
    >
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
      {data.manager && (
        <LeagueChanges
          rows={data.reviews}
          names={
            new Map([
              ...data.suspensions.map(
                (row) => [row.personId, row.name] as const,
              ),
              ...[...people].map(([id, row]) => [id, row.name] as const),
            ])
          }
          busy={write.isPending}
          run={run}
        />
      )}
      {open && person && (
        <PersonSheet
          data={data}
          today={today}
          personId={open}
          name={person.name}
          busy={write.isPending}
          run={run}
          onAdd={() => {
            write.reset();
            setAdding(open);
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {data.manager && adding !== false && (
        <SuspensionForm
          members={members}
          personId={adding}
          busy={write.isPending}
          error={write.error}
          onClose={() => {
            setAdding(false);
            write.reset();
          }}
          onSave={(fields) =>
            run({ action: "susp-add", ...fields }, () => setAdding(false))
          }
        />
      )}
    </Panel>
  );
}

function PersonSheet({
  data,
  today,
  personId,
  name,
  busy,
  run,
  onAdd,
  onClose,
}: {
  data: View;
  today: string;
  personId: string;
  name: string;
  busy: boolean;
  run: (payload: object, done?: () => void) => void;
  onAdd: () => void;
  onClose: () => void;
}) {
  const [lifting, setLifting] = useState<Suspension | null>(null);
  const [reason, setReason] = useState("league");
  const [editing, setEditing] = useState<Suspension | null>(null);
  const suspensions = data.suspensions.filter(
    (row) => row.personId === personId,
  );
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
    <Sheet
      title={name}
      onClose={onClose}
      busy={busy}
      footer={
        data.manager && (
          <Button variant="primary" onClick={onAdd} disabled={busy}>
            Add suspension
          </Button>
        )
      }
    >
      {suspensions.map((row) => (
        <section className="discipline-block" key={row.id}>
          <header className="discipline-line">
            <h3>
              {row.openEnded
                ? gamesLeft(null)
                : counted(row.games ?? 0, "game")}
            </h3>
            {row.state === "lifted" && <Badge>Lifted</Badge>}
          </header>
          <p className="discipline-meta">
            {row.source === "league"
              ? `League · ${day(row.onDate)}`
              : `Entered · ${day(row.onDate)}`}
            {row.leagueTeam ? ` · ${row.leagueTeam}` : ""}
          </p>
          {row.note && <p>{row.note}</p>}
          {row.state === "active" && row.appealable && (
            <p className="discipline-meta">
              {row.appealSentOn ? (
                appealSent(day(row.appealSentOn))
              ) : row.appealDeadline ? (
                <AppealDeadline deadline={row.appealDeadline} today={today} />
              ) : null}
            </p>
          )}
          <div className="actions">
            {data.manager && row.state === "active" && (
              <>
                <Button disabled={busy} onClick={() => setEditing(row)}>
                  Edit
                </Button>
                {row.appealable && !row.appealSentOn && (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      run({
                        action: "susp-appeal",
                        id: row.id,
                        expectedVersion: row.version,
                      })
                    }
                  >
                    Appeal sent
                  </Button>
                )}
                <Button
                  variant="quiet"
                  className="is-danger"
                  disabled={busy}
                  onClick={() => {
                    setReason("league");
                    setLifting(row);
                  }}
                >
                  Lift
                </Button>
              </>
            )}
            {data.manager && row.state === "lifted" && (
              <Button
                disabled={busy}
                onClick={() =>
                  run({
                    action: "susp-restore",
                    id: row.id,
                    expectedVersion: row.version,
                  })
                }
              >
                Restore
              </Button>
            )}
          </div>
          {row.served.length > 0 && (
            <div className="discipline-games">
              <h4>{GAMES_SERVED}</h4>
              <ul className="discipline-list">
                {row.served.map((served) => (
                  <li key={served.gameId}>
                    <span>{gameLabel(served.gameId)}</span>
                    {data.manager ? (
                      <SelectField
                        label={`Mark ${day(data.games[served.gameId]?.localDate ?? row.onDate)}`}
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
      {data.manager && lifting && (
        <ConfirmDialog
          title={`Lift suspension for ${name}?`}
          confirm="Lift"
          tone="danger"
          busy={busy}
          onClose={() => setLifting(null)}
          onConfirm={() =>
            run(
              {
                action: "susp-lift",
                id: lifting.id,
                reason,
                expectedVersion: lifting.version,
              },
              () => setLifting(null),
            )
          }
        >
          <SelectField
            label="Reason"
            options={LIFT_REASONS}
            value={reason}
            onValueChange={setReason}
          />
        </ConfirmDialog>
      )}
      {data.manager && editing && (
        <SuspensionForm
          edit={editing}
          members={[]}
          personId={personId}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={(fields) =>
            run(
              {
                action: "susp-edit",
                id: editing.id,
                expectedVersion: editing.version,
                ...fields,
              },
              () => setEditing(null),
            )
          }
        />
      )}
    </Sheet>
  );
}

type Fields = {
  personId?: string;
  games?: number;
  openEnded?: boolean;
  date: string;
  note: string;
};

function SuspensionForm({
  edit,
  members,
  personId,
  busy,
  error,
  onClose,
  onSave,
}: {
  edit?: Suspension;
  members: Member[];
  personId: string | null;
  busy: boolean;
  error?: Error | null;
  onClose: () => void;
  onSave: (fields: Fields) => void;
}) {
  const [who, setWho] = useState(personId ?? "");
  const [games, setGames] = useState(String(edit?.games ?? ""));
  const [open, setOpen] = useState(edit?.openEnded ?? false);
  const id = "suspension-form";
  return (
    <Modal
      title={edit ? "Edit suspension" : "Add suspension"}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={id}
            variant="primary"
            disabled={busy || (!edit && !who)}
          >
            Save
          </Button>
        </>
      }
    >
      <Form
        id={id}
        className="stack"
        onSubmit={(event) => {
          const form = formData(event);
          onSave({
            ...(edit ? {} : { personId: who }),
            ...(open
              ? { openEnded: true }
              : { games: Number(form.get("games")) }),
            date: String(form.get("date") ?? ""),
            note: String(form.get("note") ?? ""),
          });
        }}
      >
        {!edit && !personId && (
          <SelectField
            label="Player"
            options={members.map((member) => ({
              value: member.personId,
              label: member.name,
            }))}
            value={who}
            onValueChange={setWho}
            required
          />
        )}
        <SelectField
          label="Length"
          options={[
            { value: "games", label: "Games" },
            { value: "open", label: "Until the league rules" },
          ]}
          value={open ? "open" : "games"}
          onValueChange={(value) => setOpen(value === "open")}
        />
        {!open && (
          <Field label="Games">
            <input
              name="games"
              type="number"
              inputMode="numeric"
              min={1}
              max={99}
              required
              value={games}
              onChange={(event) => setGames(event.target.value)}
            />
          </Field>
        )}
        <Field label="Date">
          <input name="date" type="date" defaultValue={edit?.onDate ?? ""} />
        </Field>
        <Field label="Note for managers, Captains and Alternates">
          <textarea
            rows={2}
            name="note"
            maxLength={SUSPENSION_NOTE_MAX}
            defaultValue={edit?.note ?? ""}
          />
        </Field>
        {error && <Notice tone="error">{error.message}</Notice>}
      </Form>
    </Modal>
  );
}
