import { createContext, useContext, useState } from "react";
import { Crest, ListRow, RowList, Sheet } from "../../../packages/ui/src";
import { GOALIE_TRAINING, TRAINING_TITLES } from "../../../src/copy";
import type { IceSession, MyTeam } from "../../../src/player/views";
import { HoneLink } from "../hone/entry";
import { HoneMark } from "../hone/mark";
import { usePlayerIdentity } from "../player/app";
import { IceFilmLink } from "./ice-film";

const ROW = { lead: true, last: true };

type Team = Pick<MyTeam, "id" | "name" | "hone" | "logo" | "color">;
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
    ? TRAINING_TITLES.onice
    : ended
      ? "Training log"
      : goalie && !teams.some((t) => t.hone === "plus")
        ? GOALIE_TRAINING
        : TRAINING_TITLES.onice;
  const link = (
    team: Team,
    name: string,
    lead = <HoneMark plus={team.hone === "plus"} size={24} />,
  ) => (
    <ListRow
      key={team.id}
      item={team.id}
      lead={lead}
      name={name}
      open={
        <HoneLink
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
        >
          {null}
        </HoneLink>
      }
    />
  );
  const [first] = teams;
  return (
    <>
      <RowList label={label} cells={ROW}>
        {first && teams.length === 1 ? (
          link(first, label)
        ) : (
          <ListRow
            lead={<HoneMark size={24} />}
            name={label}
            open={
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => setOpen(true)}
              />
            }
          />
        )}
        {ended &&
          session &&
          teams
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
      </RowList>
      {open && (
        <Sheet title="Whose drills?" onClose={() => setOpen(false)}>
          <RowList label="Whose drills?" cells={ROW}>
            {teams.map((t) =>
              link(
                t,
                t.name,
                <Crest
                  team={{ name: t.name, logoUrl: t.logo, colour: t.color }}
                  size={32}
                  decorative
                />,
              ),
            )}
          </RowList>
        </Sheet>
      )}
    </>
  );
}
