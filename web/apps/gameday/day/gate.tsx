import { Link, useLocation, useSearch } from "@tanstack/react-router";
import { CheckCheck, History, RotateCw, UserPlus, Users } from "lucide-react";
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useState,
} from "react";
import {
  Action,
  Actions,
  AddButton,
  Block,
  type Fact,
  Facts,
  Foot,
  Poster,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import type { Paint } from "../../../../packages/ui/src/paint";
import { SCENES, SUB_LIST } from "../../../../src/copy";
import type { Job } from "../../../../src/shell/jobs";
import { ApiError, appHref } from "../../../client";
import { mayPass } from "../../../refusals";
import { Next } from "../../../shell/next";
import { Scene } from "../../../shell/scene";
import { Task } from "../../../shell/side";
import { plural } from "../../../team/format";
import {
  ExternalLink,
  scopedSearch,
  signInUrl,
  useWorkspace,
} from "../../../workspace";
import { readFailure } from "../data";
import { AddGameSheet } from "../game-actions";
import { useDay } from "./context";
import { type Door, DoorArt } from "./door-art";
import { GamesPane } from "./games";
import { ACTION, inAction, ourPaint } from "./parts";

/** The crest at the head of a gate, once it is known whose page this is. */
export const GateSign = createContext<ReactElement | undefined>(undefined);
/** The page the gate stands in for. */
export const GateName = createContext("Next");

/** "Captains and Alternates only" over the whole width of its two lines. */
const CA_ONLY_LINES = ["Captains and", "Alternates only"] as const;

type Gate = Job & { kind: "gate" };
const GATE: Gate[] = [
  { kind: "gate", id: "gate", place: "next", rank: 0, pinned: true },
];

/** Rally has no game to show: why, across the page in its biggest word, what
 * stands on the ice meanwhile, and the ways on along the floor. */
export function RallyGate({
  lines,
  door,
  paint = "accent",
  facts,
  children,
}: {
  lines: [string, string];
  door: Door;
  paint?: Paint;
  facts?: Fact[];
  /** The way on. */
  children: ReactNode;
}) {
  const sign = useContext(GateSign);
  const name = useContext(GateName);
  return (
    <Next<Gate>
      jobs={GATE}
      render={{
        gate: ({ id }) => (
          <Block
            id={id}
            pinned
            paint={paint}
            dress
            shut={{ sign: <CheckCheck aria-hidden />, name: lines.join(" ") }}
            opened={{ sign: sign ?? <CheckCheck aria-hidden />, name }}
          >
            <div className="rally-day__word">
              <Poster as="h2" cap={0.4} lines={lines} />
            </div>
            {facts && <Facts items={facts} />}
            <div className="rally-day__call">
              <DoorArt door={door} />
            </div>
            <div className="rally-day__floor" data-paint="black">
              <Foot className="rally-day__foot">{children}</Foot>
            </div>
          </Block>
        ),
      }}
    />
  );
}

/** The one filled way on of a gate. */
const GATE_LINK = buttonClass({
  variant: "primary",
  size: "big",
  wide: true,
});

function ToCalendar({ className = GATE_LINK }: { className?: string }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      className={className}
      to="/apps/gameday/team/$view"
      params={{ view: "calendar" }}
      search={scopedSearch(search, guild, {})}
    >
      Calendar
    </Link>
  );
}

/** No game on the calendar at all: who there is to play one, and the way to add it. */
export function ByeWeek() {
  const { home, guild, online } = useDay();
  const search = useSearch({ strict: false });
  const [adding, setAdding] = useState(false);
  const [games, setGames] = useState(false);
  const toTeam = (view: string) => ({
    to: "/apps/gameday/team/$view" as const,
    params: { view },
    search: scopedSearch(search, guild, { team: home.team.id }),
  });
  return (
    <>
      <RallyGate
        lines={["No upcoming", "games"]}
        door="machine"
        paint={ourPaint(home)}
        facts={[
          { icon: Users, text: plural(home.players, "player") },
          { icon: UserPlus, text: plural(home.subs, "sub") },
        ]}
      >
        <AddButton
          variant="primary"
          size="big"
          wide
          disabled={!online}
          onClick={() => setAdding(true)}
        >
          Add game
        </AddButton>
        <Actions>
          <button
            type="button"
            className={ACTION}
            onClick={() => setGames(true)}
          >
            {inAction(<History aria-hidden />, "Games")}
          </button>
          <Link className={ACTION} {...toTeam("subs")}>
            {inAction(<UserPlus aria-hidden />, SUB_LIST)}
          </Link>
          <Link className={ACTION} {...toTeam("players")}>
            {inAction(<Users aria-hidden />, "Players")}
          </Link>
        </Actions>
      </RallyGate>
      {games && (
        <Task title="Games" paint="steel" onClose={() => setGames(false)}>
          <GamesPane step />
        </Task>
      )}
      {adding && (
        <AddGameSheet
          guild={guild}
          teamId={home.team.id}
          stay
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}

/** What stands for a moment while the team's day is read. */
export const LoadingGate = () => <Next<never> jobs={undefined} render={{}} />;

/** The team in the address is not one of this person's. */
export function MissingGate() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Scene
      scene="missing"
      words={{ ...SCENES.missing, title: ["Team not", "found"] }}
      more={<ToCalendar className="" />}
    >
      <Link
        className="er__btn"
        to="/apps/gameday"
        search={scopedSearch(search, guild, {})}
      >
        My team
      </Link>
    </Scene>
  );
}

/** Nobody has put this person behind a bench: their own page is in Stride. */
export const NoTeamsGate = ({ retry }: { retry: () => void }) => (
  <RallyGate lines={["No", "teams"]} door="sweater">
    <ToStride className={GATE_LINK} />
    <Actions>
      <Action sign={<RotateCw aria-hidden />} onClick={retry}>
        Try again
      </Action>
    </Actions>
  </RallyGate>
);

/** This server plays without Rally's part. */
export const OffGate = () => (
  <RallyGate lines={["Rally", "is off"]} door="lever" paint="warning">
    <ToCalendar />
  </RallyGate>
);

const ToStride = ({ className }: { className: string }) => (
  <ExternalLink className={className} href={appHref("/apps/player")}>
    Open Stride
  </ExternalLink>
);

/** A read that failed: signed out, not a Captain, or worth another try. */
export function FailedGate({
  error,
  online,
  retry,
  what,
}: {
  error: Error | null;
  online: boolean;
  retry: () => void;
  /** What was asked for. Without it: a game's page, a known team, or the list of teams. */
  what?: string;
}) {
  const { pathname, searchStr } = useLocation();
  const team = useContext(GateSign);
  const page = useContext(GateName);
  const refused = error instanceof ApiError ? error : undefined;
  if (refused?.status === 401)
    return (
      <RallyGate lines={["Signed", "out"]} door="locker">
        <a className={GATE_LINK} href={signInUrl(pathname + searchStr)}>
          Sign in
        </a>
      </RallyGate>
    );
  if (refused?.status === 403 && !mayPass(refused))
    return (
      <Scene
        scene="denied"
        words={{ ...SCENES.denied, title: CA_ONLY_LINES, line: "" }}
      >
        <ToStride className="er__btn" />
      </Scene>
    );
  const read = readFailure(error, online);
  const again = (
    <button type="button" className="er__btn" onClick={retry}>
      Try again
    </button>
  );
  // Without a signal nothing was asked, so nothing failed.
  if (!online)
    return (
      <Scene scene="offline" words={SCENES.offline}>
        {again}
      </Scene>
    );
  return (
    <Scene
      scene="broke"
      words={{
        ...SCENES.broke,
        title: [
          "Couldn’t load",
          what ??
            (page !== "Next" ? "the game" : team ? "your team" : "your teams"),
        ],
        line: read instanceof ApiError && read.status < 500 ? read.message : "",
      }}
    >
      {again}
    </Scene>
  );
}
