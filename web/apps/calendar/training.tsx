import { ChevronRight } from "lucide-react";
import { createContext, useContext, useState } from "react";
import { GOALIE_TRAINING, TRAINING_TITLES } from "../../../src/copy";
import type { IceSession, MyTeam } from "../../../src/player/views";
import { Sheet } from "../../ui";
import { HoneLink } from "../hone/entry";
import { HoneMark } from "../hone/mark";
import { usePlayerIdentity } from "../player/app";
import { IceFilmLink } from "./ice-film";

type Team = Pick<MyTeam, "id" | "name" | "hone">;
export const PracticeTeam = createContext<Team | null>(null);

/** A public ice pick belongs to the player. Choosing a team here navigates
 * to its drills without tying the pick to that team. */
export function TrainingLink({
  teamId,
  session,
  ended = false,
}: {
  teamId?: string;
  session?: IceSession;
  ended?: boolean;
}) {
  const staff = useContext(PracticeTeam);
  const { data: me } = usePlayerIdentity();
  const [open, setOpen] = useState(false);
  const teams = staff
    ? [staff]
    : me?.registered && me.personId
      ? me.teams.filter((t) => !teamId || t.id === teamId)
      : [];
  if (!teams.length) return null;
  const goalie = !staff && (session?.as ?? me?.kind) === "goalie";
  const label = staff
    ? "OnIce practice"
    : ended
      ? "Training log"
      : goalie && !teams.some((t) => t.hone === "plus")
        ? GOALIE_TRAINING
        : TRAINING_TITLES.onice;
  const entry = (name: string, team?: Team) => (
    <>
      <HoneMark plus={team?.hone === "plus"} size={24} />
      <span>{name}</span>
      <ChevronRight size={17} aria-hidden />
    </>
  );
  const link = (team: Team, name: string) => (
    <HoneLink
      key={team.id}
      team={team.id}
      section={
        !staff && ended
          ? "log"
          : goalie && team.hone !== "plus"
            ? "goalies"
            : "onice"
      }
      role={
        !staff && !ended && team.hone === "plus"
          ? (session?.as ?? undefined)
          : undefined
      }
      staff={!!staff}
      className="calendar-next"
    >
      {entry(name, team)}
    </HoneLink>
  );
  const first = teams[0];
  const training =
    first && teams.length === 1 ? (
      link(first, label)
    ) : (
      <>
        <button
          type="button"
          className="calendar-next"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          {entry(label)}
        </button>
        {open && (
          <Sheet title={label} onClose={() => setOpen(false)}>
            <div>{teams.map((t) => link(t, t.name))}</div>
          </Sheet>
        )}
      </>
    );
  if (!ended || !session) return training;
  return (
    <>
      {training}
      {teams
        .filter((t) => t.hone === "plus")
        .map((team) => (
          <IceFilmLink
            key={team.id}
            staff={!!staff}
            session={session}
            team={team}
            multiple={teams.length > 1}
          />
        ))}
    </>
  );
}
