import { RefreshCw } from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  Button,
  Crest,
  Failure,
  Form,
  Pending,
  SelectField,
  TextField,
} from "../../../packages/ui/src";
import { SYNC_NOW } from "../../../src/copy";
import { OPPONENT_MAX, RINK_MAX } from "../../../src/team/limits";
import { clubCrest } from "../../brand";
import { clock, fieldZone, GAME_KINDS } from "../../team/format";
import { useAddGame } from "./add-game";
import { readFailure } from "./data";
import { EventName, EventRest } from "./entry-event";
import { addFields, gameNear, startOf, twiceOf } from "./entry-model";
import {
  EntrySheet,
  FoldSlab,
  KindSlab,
  MinutesField,
  Pair,
} from "./entry-parts";
import { type EventFormProps, safeDate, useEventForm } from "./event-form";
import { useOnline } from "./gameday";
import { useSyncNow } from "./team-ops";

type Team = { id: string; name: string; logo: string | null; color?: string };
type Kind = "game" | "scrimmage" | "practice" | "event";

function TeamName({ team }: { team: Team }) {
  return (
    <span className="rally-entry__team">
      <Crest team={clubCrest(team)} size={24} decorative />
      {team.name}
    </span>
  );
}

const teamOptions = (teams: readonly Team[]) =>
  teams.map((team) => ({
    value: team.id,
    label: team.name,
    content: <TeamName team={team} />,
  }));

/** The game a new one would stand too close to. */
function NearGame({
  game,
}: {
  game: {
    opponent: string;
    opponentLogo?: string | null;
    opponentColor?: string | null;
    startsAt: number;
    timeZone: string;
    rink?: string;
  };
}) {
  return (
    <p className="rally-entry__near" role="status">
      <Crest
        team={{
          name: game.opponent,
          logoUrl: game.opponentLogo,
          colour: game.opponentColor,
        }}
        size={28}
        decorative
      />
      {game.opponent}
      <span>
        {[clock(game.startsAt, game.timeZone), game.rink]
          .filter(Boolean)
          .join(", ")}
      </span>
    </p>
  );
}

/** Everything a Captain adds to the calendar, on one sheet. The day and the
 * hour stay when the kind changes. */
export function AddSheet({
  guild,
  teamId,
  linked,
  zone,
  today,
  day,
  save,
  onSaved,
  onClose,
}: {
  guild: string;
  teamId: string;
  /** The team has a league, so its schedule can be checked from here. */
  linked: boolean;
  onSaved: (day: string, team: string) => void;
} & Pick<EventFormProps, "zone" | "today" | "day" | "save" | "onClose">) {
  const id = useId();
  const online = useOnline();
  const [first] = useState<Kind>(online ? "game" : "event");
  const [kind, setKind] = useState(first);
  const event = useEventForm({ guild, zone, today, day, save, onClose });
  const { fields } = event;
  const { list, write } = useAddGame({ guild, stay: true, onSaved, onClose });
  const [team, setTeam] = useState(teamId);
  const sync = useSyncNow(guild, teamId);
  const [entry, setEntry] = useState({
    opponentTeam: "",
    opponent: "",
    pick: "",
    minutes: "",
    rink: "",
  });
  const put = (change: Partial<typeof entry>) =>
    setEntry((before) => ({ ...before, ...change }));
  const form = useRef<HTMLFormElement>(null);
  const start = useRef<HTMLDivElement>(null);

  const teams: Team[] = list.data?.teams ?? [];
  const others = teams.filter((item) => item.id !== team);
  const own = kind !== "event";
  const twice = own ? twiceOf(fields.date, fields.start, zone, today) : null;
  const refused = own
    ? (write.error as (Error & { field?: string }) | null)
    : null;
  const near = refused?.field === "force";
  const atTime = refused?.field === "time" || refused?.field === "pick";
  const at = near ? startOf(fields.date, fields.start, zone, today) : null;
  const close =
    at?.kind === "at" && team === teamId
      ? gameNear(event.picker.known, at.at)
      : null;

  const send = (force: boolean) =>
    write.mutate(
      addFields(
        { ...entry, team, kind, date: fields.date, time: fields.start },
        force,
      ),
      {
        onError: (error) => {
          if ((error as { field?: string }).field === "force")
            start.current
              ?.querySelector<HTMLElement>('input[type="time"]')
              ?.focus();
        },
      },
    );
  /** Another day or hour is another question: no answer to the last one holds. */
  const moved =
    (field: "date" | "start") => (change: { target: { value: string } }) => {
      event.set(field)(change);
      put({ pick: "" });
      write.reset();
    };

  const failed = own && list.error;
  return (
    <EntrySheet
      title="Add to calendar"
      unsaved={
        event.dirty ||
        kind !== first ||
        team !== teamId ||
        Object.values(entry).some(Boolean)
      }
      form={id}
      action={near ? "Add anyway" : `Add ${kind}`}
      onForce={
        near
          ? () => {
              if (form.current?.reportValidity()) send(true);
            }
          : undefined
      }
      refusal={own ? (atTime ? null : refused?.message) : event.refusal}
      busy={own ? write.isPending : event.busy}
      disabled={
        own
          ? !online || !list.data || !!list.error || (!!twice && !entry.pick)
          : event.disabled
      }
      onClose={onClose}
    >
      <Form
        inert={own ? write.isPending : event.busy}
        ref={form}
        id={id}
        className="rally-entry__form"
        onSubmit={(submitted) => {
          submitted.preventDefault();
          if (!own) void event.submit();
          else if (!near) send(false);
        }}
      >
        <KindSlab<Kind>
          label="What"
          options={[
            ...GAME_KINDS.map((item) => ({ ...item, disabled: !online })),
            { value: "event", label: "Event" },
          ]}
          value={kind}
          onChange={(next) => {
            setKind(next);
            write.reset();
          }}
        />
        {failed ? (
          <Failure
            error={readFailure(
              failed,
              navigator.onLine,
              "Couldn’t load players.",
            )}
            retry={() => void list.refetch()}
          />
        ) : own && !list.data ? (
          <Pending />
        ) : (
          <>
            {own && teams.length > 1 && (
              <SelectField
                label="Team"
                required
                value={team}
                onValueChange={(next) => {
                  setTeam(next);
                  if (next === entry.opponentTeam) put({ opponentTeam: "" });
                  write.reset();
                }}
                options={teamOptions(teams)}
              />
            )}
            {own && kind !== "practice" && (
              <>
                {others.length > 0 && (
                  <SelectField
                    label="Opponent"
                    value={entry.opponentTeam}
                    onValueChange={(opponentTeam) => put({ opponentTeam })}
                    empty="Another team"
                    options={teamOptions(others)}
                  />
                )}
                {!entry.opponentTeam && (
                  <TextField
                    label={others.length ? "Team name" : "Opponent"}
                    required
                    maxLength={OPPONENT_MAX}
                    autoComplete="off"
                    value={entry.opponent}
                    onChange={(change) =>
                      put({ opponent: change.target.value })
                    }
                  />
                )}
              </>
            )}
            {!own && <EventName form={event} />}
            <div ref={start}>
              <Pair>
                <TextField
                  label="Date"
                  type="date"
                  required
                  error={own ? null : event.on("date")}
                  value={fields.date}
                  onChange={moved("date")}
                />
                <TextField
                  label="Time"
                  suffix={fieldZone(zone, safeDate(fields.date))}
                  type="time"
                  required
                  aria-invalid={near || undefined}
                  error={
                    own ? (atTime ? refused?.message : null) : event.on("start")
                  }
                  value={fields.start}
                  onChange={moved("start")}
                />
              </Pair>
            </div>
            {close && <NearGame game={close} />}
            {twice && (
              <FoldSlab
                twice={twice}
                value={entry.pick}
                onChange={(pick) => put({ pick })}
              />
            )}
            {own ? (
              <Pair>
                <TextField
                  label="Rink"
                  maxLength={RINK_MAX}
                  autoComplete="off"
                  value={entry.rink}
                  onChange={(change) => put({ rink: change.target.value })}
                />
                <MinutesField
                  label="Length"
                  min={15}
                  max={240}
                  placeholder="75"
                  value={entry.minutes}
                  onChange={(change) => put({ minutes: change.target.value })}
                />
              </Pair>
            ) : (
              <EventRest form={event} zone={zone} today={today} />
            )}
          </>
        )}
      </Form>
      {linked && (
        <Button
          variant="quiet"
          className="rally-entry__sync"
          disabled={sync.disabled}
          onClick={sync.run}
        >
          <RefreshCw size={16} aria-hidden />
          {SYNC_NOW}
        </Button>
      )}
      {event.dialog}
    </EntrySheet>
  );
}
