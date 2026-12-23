import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  ClipboardCheck,
  Clock3,
  MapPin,
  Rows3,
  Shirt,
  StickyNote,
  Trophy,
} from "lucide-react";
import type { ReactNode } from "react";
import { Actions, Group, ListRow, RowList } from "../../../../packages/ui/src";
import { Touches } from "../../../shell/side";
import { clock } from "../../../team/format";
import { RallyActions } from "../../device/phone";
import { useTeamEvents } from "../events";
import { GameExtras } from "../game-extras";
import { rallyPlaceLink } from "../game-links";
import { useDay, useNight } from "./context";
import { Contact, Duties, Players, Watch, Who } from "./groups";
import { LinePicker } from "./line";
import { DirectionsAction, jerseyWords, useGameLink } from "./parts";
import { Said, SaidActions } from "./said";
import { leftWords, titleOf } from "./words";

const ROW = { lead: true, last: true };
const FACT = { lead: true, fact: true };

type First = "lines" | "contact" | "duties" | "watch" | "players";

/** Everything the game of today touches, beside the open job. What the job itself touches comes first. */
export function Tonight({
  of,
  first = "lines",
  person,
  above,
}: {
  of: string;
  first?: First;
  person?: string;
  /** What only the open job has, over everything else. */
  above?: ReactNode;
}) {
  const { zone, online, guild } = useDay();
  const { game, props } = useNight();
  const events = useTeamEvents({
    guild,
    team: game.teamId,
    game,
    timeZone: zone,
    serverClock: game.serverClock,
  });
  const lead = {
    lines: null,
    contact: person && <Contact key={person} person={person} />,
    duties: <Duties />,
    watch: <Watch />,
    players: <Players />,
  }[first];
  return (
    <Touches
      of={of}
      title="Tonight"
      paint="steel"
      fact={clock(game.startsAt, zone)}
    >
      <div className="rally-day__pane">
        {above}
        {lead}
        <LinePicker />
        {online && (
          <RallyActions game={props.game} rollCall={props.step === "roll"} />
        )}
        <GameExtras props={props} said={<Said events={events} />} />
        <Who />
        {first !== "duties" && <Duties />}
        {first !== "watch" && <Watch />}
        <TheGame>
          <SaidActions events={events} />
        </TheGame>
      </div>
    </Touches>
  );
}

/** Where and when, the pages of the game, and what changes the game itself. */
function TheGame({ children }: { children: ReactNode }) {
  const { guild, zone, home, now } = useDay();
  const { game, acts, roll } = useNight();
  const open = useGameLink(game);
  const jersey = jerseyWords(game);
  const rink = [game.rink, game.lockerRoom ?? game.room?.label]
    .filter(Boolean)
    .join(", ");
  const guide = rallyPlaceLink(
    guild,
    home.team.id,
    { id: game.id, rink: String(game.rink ?? "") },
    "hero",
    rink,
  );
  const note = typeof game.note === "string" ? game.note.trim() : "";
  return (
    <Group name={titleOf(game)}>
      <RowList label={titleOf(game)} cells={FACT}>
        {rink && <ListRow lead={<MapPin aria-hidden />} name={guide ?? rink} />}
        <ListRow
          lead={<Clock3 aria-hidden />}
          name={
            now < game.startsAt
              ? `Puck drop in ${leftWords(game.startsAt - now)}`
              : "Puck drop"
          }
          fact={clock(game.startsAt, zone)}
        />
        {jersey && (
          <ListRow lead={<Shirt aria-hidden />} name="Jersey" fact={jersey} />
        )}
        {note && <ListRow lead={<StickyNote aria-hidden />} name={note} />}
      </RowList>
      <RowList label="Pages of the game" cells={ROW}>
        <ListRow
          lead={<Rows3 aria-hidden />}
          name={game.lineupEnabled === false ? "Replies" : "Lineup"}
          open={<Link {...open("lineup")} />}
        />
        <ListRow
          lead={<ClipboardCheck aria-hidden />}
          name="Roll call"
          meta={roll.total ? `${roll.here} of ${roll.total} here` : undefined}
          open={<Link {...open("roll")} />}
        />
        <ListRow
          lead={<Trophy aria-hidden />}
          name="Wrap-up"
          open={<Link {...open("after")} />}
        />
        <ListRow
          lead={<BookOpen aria-hidden />}
          name="Game details"
          open={<Link {...open("game")} />}
        />
      </RowList>
      <Actions>
        {children}
        <DirectionsAction rink={String(game.rink ?? "")} />
      </Actions>
      <div className="rally-day__menu">{acts.menu(() => {})}</div>
    </Group>
  );
}
