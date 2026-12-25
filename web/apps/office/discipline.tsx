import { User } from "lucide-react";
import { useState } from "react";
import { AddButton, Empty, Plate } from "../../../packages/ui/src";
import { counted, SUSPENSIONS } from "../../../src/copy";
import { today as clubToday } from "../../../src/core/game-clock";
import { AppealDeadline } from "../../appeal-deadline";
import { useRinkDay } from "../../session-clock";
import { Styles } from "../../shell/styles";
import { dateLabel as day } from "../../team/format";
import { usePageDetail } from "../../use-page-search";
import { SHARED } from "../page-actions";
import css from "./discipline.css?url";
import { LeagueChanges } from "./discipline-changes";
import {
  type Member,
  owedOf,
  useDiscipline,
  useDisciplineAction,
  type View,
} from "./discipline-data";
import { SuspensionForm } from "./discipline-form";
import { RecordPane } from "./discipline-record";
import { OfficePane } from "./parts/office-pane";
import { FailedRead, LoadingRows } from "./states";

/** What waits on the team's Discipline row: a league change to decide. */
export function DisciplineFact({ teamId }: { teamId: string }) {
  const query = useDiscipline(teamId);
  const data = query.data;
  const today = useRinkDay(data?.timeZone, data?.serverClock);
  if (!query.isSuccess || !data?.manager || !data.reviews.length) return null;
  const first = data.reviews[0];
  const ruling = data.suspensions.find((row) => row.id === first?.suspensionId);
  const deadline =
    ruling?.appealable && !ruling.appealSentOn ? ruling.appealDeadline : null;
  return (
    <span
      className="office-discipline__fact"
      data-tour="office-discipline-review"
    >
      <Styles href={css} />
      {deadline ? (
        <AppealDeadline deadline={deadline} today={today} />
      ) : (
        counted(data.reviews.length, "league change")
      )}
    </span>
  );
}

/** Everyone with something on the record: who sits out first, then who is likely to. */
function peopleOf(data: View, today: string) {
  const ids = new Map<string, string>();
  for (const row of data.record) ids.set(row.personId, row.name);
  for (const row of data.suspensions)
    if (row.state === "active" || data.manager) ids.set(row.personId, row.name);
  return [...ids]
    .map(([personId, name]) => {
      const record = data.record.find((row) => row.personId === personId);
      const own = data.suspensions.filter((row) => row.personId === personId);
      const active = own.filter((row) => row.state === "active");
      const dates = active
        .filter((row) => row.appealable && !row.appealSentOn)
        .flatMap((row) => row.appealDeadline ?? [])
        .sort();
      const owed = owedOf(data, personId);
      return {
        personId,
        name,
        record,
        owed,
        likely: !!record?.likely,
        lifted:
          !owed &&
          !record?.likely &&
          !active.length &&
          own.some((row) => row.state === "lifted"),
        deadline: dates.find((date) => date >= today) ?? dates.at(-1),
        sent: active
          .flatMap((row) => row.appealSentOn ?? [])
          .sort()
          .at(-1),
      };
    })
    .sort(
      (a, b) =>
        Number(!!b.owed) - Number(!!a.owed) ||
        Number(b.likely) - Number(a.likely) ||
        (b.record?.threePenalty ?? 0) - (a.record?.threePenalty ?? 0) ||
        (b.record?.majors ?? 0) - (a.record?.majors ?? 0) ||
        a.name.localeCompare(b.name),
    );
}

export type Form = { personId?: string; id?: string };

/** A team's suspensions beside the Teams list: the list, one player's record, or the form. */
export function TeamDiscipline({
  teamId,
  teamName,
  members,
  onClose,
}: {
  teamId: string;
  teamName: string;
  members: Member[];
  onClose: () => void;
}) {
  const query = useDiscipline(teamId);
  const data = query.data;
  const today = useRinkDay(data?.timeZone, data?.serverClock);
  const action = useDisciplineAction(teamId, data);
  const detail = usePageDetail("player");
  const [form, setForm] = useState<Form>();
  // Closing a new suspension puts the focus back on the record's button.
  const [fromRecord, setFromRecord] = useState(false);
  const edit = (next?: Form) => {
    action.reset();
    if (next) setFromRecord(!next.id && !!next.personId);
    setForm(next);
  };
  const styles = <Styles href={css} />;

  if (!data)
    return (
      <OfficePane
        {...SHARED}
        title={`${teamName} discipline`}
        onClose={onClose}
      >
        {styles}
        {query.isError ? (
          <FailedRead
            what="suspensions"
            error={query.error}
            retry={() => void query.refetch()}
          />
        ) : (
          <LoadingRows what="suspensions" />
        )}
      </OfficePane>
    );

  if (form && data.manager)
    return (
      <SuspensionForm
        key={form.id ?? "new"}
        data={data}
        teamName={teamName}
        members={members}
        today={today}
        action={action}
        form={form}
        onClose={() => edit()}
      />
    );

  const people = peopleOf(data, today);
  const person = people.find((row) => row.personId === detail.value);
  const member = members.find((row) => row.personId === detail.value);
  if (detail.value && (person || member))
    return (
      <RecordPane
        key={detail.value}
        data={data}
        teamName={teamName}
        personId={detail.value}
        name={person?.name ?? member?.name ?? ""}
        member={member}
        today={today}
        action={action}
        edit={edit}
        returned={fromRecord}
        onClose={detail.close}
      />
    );

  return (
    <OfficePane
      {...SHARED}
      title={`${teamName} discipline`}
      onClose={onClose}
      busy={action.busy}
      footer={
        data.manager && (
          <AddButton
            className="office-discipline__wide"
            disabled={action.busy || members.length === 0}
            onClick={() => edit({})}
          >
            Suspend a player
          </AddButton>
        )
      }
    >
      {styles}
      {data.manager && data.reviews.length > 0 && (
        <LeagueChanges
          data={data}
          teamName={teamName}
          members={members}
          action={action}
        />
      )}
      <section data-tour="office-discipline-records">
        <h3 className="office-discipline__head">Last 12 months</h3>
        {people.length ? (
          <ul className="office-discipline__rows" aria-label={SUSPENSIONS}>
            {people.map((row) => {
              const number = members.find(
                (m) => m.personId === row.personId,
              )?.number;
              const counts = [
                row.record?.threePenalty
                  ? `3-penalty games: ${row.record.threePenalty}`
                  : "",
                row.record?.majors ? counted(row.record.majors, "major") : "",
              ]
                .filter(Boolean)
                .join(", ");
              return (
                <li key={row.personId}>
                  <button
                    type="button"
                    className="office-discipline__press"
                    onClick={() => {
                      action.reset();
                      setFromRecord(false);
                      detail.open(row.personId);
                    }}
                  >
                    {number ? (
                      <Plate number={number} size={36} />
                    ) : (
                      <User aria-hidden size={20} />
                    )}
                    <span className="office-discipline__who">
                      <b>{row.name}</b>
                      {counts && <small>{counts}</small>}
                      {row.deadline ? (
                        <small className="office-discipline__warn">
                          <AppealDeadline
                            deadline={row.deadline}
                            today={today}
                          />
                        </small>
                      ) : (
                        row.sent && (
                          <small>
                            Appeal sent {day(row.sent, clubToday())}
                          </small>
                        )
                      )}
                    </span>
                    {row.owed ? (
                      <span className="office-discipline__end office-discipline__danger">
                        {row.owed}
                      </span>
                    ) : row.likely ? (
                      <span className="office-discipline__end office-discipline__warn">
                        Likely suspension
                      </span>
                    ) : (
                      row.lifted && (
                        <span className="office-discipline__end">Lifted</span>
                      )
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty>No penalties</Empty>
        )}
      </section>
    </OfficePane>
  );
}
