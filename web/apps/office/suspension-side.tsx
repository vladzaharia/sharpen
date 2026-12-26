import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button, SelectField } from "../../../packages/ui/src";
import { counted, DISC_ADD } from "../../../src/copy";
import { AppealDeadline } from "../../appeal-deadline";
import { useRinkDay } from "../../session-clock";
import type { SideProps } from "../../shell/area";
import { PersonField } from "../../shell/pick-person";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { useWorkspace } from "../../workspace";
import css from "./discipline.css?url";
import { LeagueChanges } from "./discipline-changes";
import { useDiscipline, useDisciplineAction } from "./discipline-data";
import { SuspensionForm } from "./discipline-form";
import { RecordPane } from "./discipline-record";
import { OfficePane } from "./parts/office-pane";
import { EmptyPage, FailedRead, LoadingRows } from "./states";
import { useSuspensions } from "./suspended-data";
import { teamQuery } from "./team-data";

export type Form = { personId?: string; id?: string };
type TeamChoice = { id: string; name: string };

/** What stands at the end of a team's Suspensions row: a league change to decide, else who sits out. */
export function SuspensionsFact({ teamId }: { teamId: string }) {
  const { guild, manager, serverClock } = useWorkspace();
  const { data, isLoading } = useSuspensions(guild, manager);
  const today = useRinkDay(undefined, serverClock);
  // Still being read: its place is kept, so nothing in the row moves.
  if (!data)
    return isLoading ? (
      <span className="office-team__coming" aria-hidden="true" />
    ) : null;
  const changes = (data.changes ?? []).filter((row) =>
    row.teamIds.includes(teamId),
  );
  const out = data.suspended.filter((row) =>
    (row.teamIds ?? [row.teamId]).includes(teamId),
  );
  if (!changes.length) return out.length || null;
  const deadline = out.find(
    (row) => row.personId === changes[0]?.personId,
  )?.appealBy;
  return (
    <span
      className="office-discipline__fact"
      data-tour="office-discipline-review"
    >
      <Styles href={css} />
      {deadline ? (
        <AppealDeadline deadline={deadline} today={today} />
      ) : (
        counted(changes.length, "league change")
      )}
    </span>
  );
}

/** The team a new suspension is for, over the form's own fields. */
function TeamField({
  teams,
  value,
  onChange,
  disabled,
}: {
  teams: readonly TeamChoice[];
  value?: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  return (
    <SelectField
      label="Team"
      empty="Choose a team"
      options={teams.map((team) => ({ value: team.id, label: team.name }))}
      value={value ?? ""}
      disabled={disabled}
      onValueChange={onChange}
    />
  );
}

/** A new suspension: the team, then the same form as from a record. */
export function SuspendSide({
  teams,
  teamId,
  onClose,
}: {
  teams: readonly TeamChoice[];
  /** The team the page is narrowed to. */
  teamId?: string;
  onClose: () => void;
}) {
  const { guild } = useWorkspace();
  const [picked, setPicked] = useState(
    teamId ?? (teams.length === 1 ? teams[0]?.id : undefined),
  );
  const query = useDiscipline(picked ?? "", !!picked);
  const team = useQuery({
    ...teamQuery(guild, picked ?? ""),
    enabled: !!picked,
  });
  const today = useRinkDay(query.data?.timeZone, query.data?.serverClock);
  const action = useDisciplineAction(picked ?? "", query.data);
  const failed = query.isError ? query : team.isError ? team : undefined;
  const field = teams.length > 1 && (
    <TeamField
      teams={teams}
      value={picked}
      onChange={(id) => {
        action.reset();
        setPicked(id);
      }}
      disabled={action.busy}
    />
  );
  if (picked && query.data && team.data)
    return (
      <SuspensionForm
        key={picked}
        data={query.data}
        teamName={
          teams.find((one) => one.id === picked)?.name ?? team.data.team.name
        }
        members={team.data.members.filter((member) => !member.inactive)}
        today={today}
        action={action}
        form={{}}
        lead={field}
        onClose={onClose}
      />
    );
  return (
    <OfficePane
      title={DISC_ADD}
      onClose={onClose}
      footer={
        <Button className="office-discipline__wide" variant="primary" disabled>
          {DISC_ADD}
        </Button>
      }
    >
      <Styles href={css} />
      <div className="office-discipline__form">
        {field}
        {failed ? (
          <FailedRead
            strip
            what="the team"
            error={failed.error}
            retry={() => void failed.refetch()}
          />
        ) : picked ? (
          <LoadingRows what="the team" rows={3} />
        ) : (
          <PersonField
            label="Player"
            empty="Choose a player"
            people={[]}
            value=""
            disabled
            onChange={() => {}}
          />
        )}
      </div>
    </OfficePane>
  );
}

/** A player's record beside whatever page named it: `side=record/<team>/<person>`. */
export function RecordSide({ rest, onClose }: SideProps) {
  const [teamId = "", personId] = rest.split("/");
  return (
    <SuspensionSide
      key={rest}
      teamId={teamId}
      personId={personId}
      onClose={onClose}
    />
  );
}

/** One player's record on a team, and the form over it. Without a player, what the league changed. */
export function SuspensionSide({
  teamId,
  teamName,
  personId,
  onClose,
}: {
  teamId: string;
  teamName?: string;
  personId?: string;
  onClose: () => void;
}) {
  const { guild } = useWorkspace();
  const query = useDiscipline(teamId);
  const team = useQuery(teamQuery(guild, teamId));
  const data = query.data;
  const today = useRinkDay(data?.timeZone, data?.serverClock);
  const action = useDisciplineAction(teamId, data);
  const [form, setForm] = useState<Form>();
  // Closing a new suspension puts the focus back on the record's button.
  const [fromRecord, setFromRecord] = useState(false);
  const edit = (next?: Form) => {
    action.reset();
    if (next) setFromRecord(!next.id && !!next.personId);
    setForm(next);
  };
  const failed = query.isError ? query : team.isError ? team : undefined;
  if (!data || !team.data)
    return (
      <OfficePane title={"\u00a0"} onClose={onClose}>
        {failed ? (
          <FailedRead
            what="the record"
            error={failed.error}
            retry={() => void failed.refetch()}
          />
        ) : (
          <LoadingRows what="the record" />
        )}
      </OfficePane>
    );
  const members = team.data.members.filter((member) => !member.inactive);
  const name = teamName ?? team.data.team.name;
  if (!personId)
    return (
      <OfficePane
        title="League changes"
        fact={name}
        onClose={onClose}
        busy={action.busy}
      >
        <Styles href={css} />
        <LeagueChanges
          data={data}
          teamName={name}
          members={members}
          action={action}
        />
      </OfficePane>
    );
  if (form)
    return (
      <SuspensionForm
        key={form.id ?? "new"}
        data={data}
        teamName={name}
        members={members}
        today={today}
        action={action}
        form={form}
        onClose={() => edit()}
      />
    );
  const member = members.find((row) => row.personId === personId);
  const person =
    member ??
    data.suspensions.find((row) => row.personId === personId) ??
    data.record.find((row) => row.personId === personId);
  if (!person)
    return (
      <OfficePane title={"\u00a0"} onClose={onClose}>
        <EmptyPage sign={<Sign of="suspensions" />}>Player not found</EmptyPage>
      </OfficePane>
    );
  return (
    <RecordPane
      key={personId}
      data={data}
      teamName={name}
      personId={personId}
      name={person.name}
      member={member}
      today={today}
      action={action}
      edit={edit}
      returned={fromRecord}
      onClose={onClose}
    />
  );
}
