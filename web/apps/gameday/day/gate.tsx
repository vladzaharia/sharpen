import { Link, useLocation, useSearch } from "@tanstack/react-router";
import {
  CalendarDays,
  CalendarX,
  History,
  Undo2,
  UserPlus,
  Users,
} from "lucide-react";
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useState,
} from "react";
import {
  Actions,
  Block,
  Button,
  type Fact,
  Facts,
  Foot,
  Poster,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { CA_ONLY, SUB_LIST } from "../../../../src/copy";
import type { Job } from "../../../../src/shell/jobs";
import { ApiError, appHref } from "../../../client";
import { mayPass } from "../../../refusals";
import { Next } from "../../../shell/next";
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
import { GamesPane } from "./games";
import { Outline, type Shape } from "./glyphs";
import { ACTION, inAction } from "./parts";

/** The crest at the head of a gate, once it is known whose page this is. */
export const GateSign = createContext<ReactElement | undefined>(undefined);
/** The page the gate stands in for. */
export const GateName = createContext("Next");

type Gate = Job & { kind: "gate" };
const GATE: Gate[] = [
  { kind: "gate", id: "gate", place: "next", rank: 0, pinned: true },
];

/** Rally cannot show a game: why, in the page's biggest word, and the one way on. */
export function RallyGate({
  word,
  shape,
  facts,
  busy,
  say,
  children,
}: {
  word: string;
  /** Without one the word stands alone and dimmed: it is being fetched. */
  shape?: Shape;
  facts?: Fact[];
  busy?: boolean;
  /** What the server said about it. */
  say?: string;
  /** The way on. */
  children?: ReactNode;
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
            paint="steel"
            shut={{ sign: <CalendarX aria-hidden />, name: word }}
            opened={{
              sign: sign ?? <CalendarDays aria-hidden />,
              name,
            }}
          >
            <div className="rally-day__word" data-busy={busy || undefined}>
              <Poster as="h2" cap={0.14} lines={[word]} />
            </div>
            {facts && <Facts items={facts} />}
            {say && <p className="rally-day__say">{say}</p>}
            <div className="rally-day__call">
              {shape && <Outline shape={shape} />}
            </div>
            {children && <Foot className="rally-day__foot">{children}</Foot>}
            {busy && (
              <p role="status" className="sr-only">
                Loading
              </p>
            )}
          </Block>
        ),
      }}
    />
  );
}

/** The one button of a gate. */
export const GateButton = ({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) => (
  <Button variant="primary" size="big" wide onClick={onClick}>
    {children}
  </Button>
);
export const GATE_LINK = buttonClass({
  variant: "primary",
  size: "big",
  wide: true,
});

export function ToCalendar({ team }: { team?: string }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      className={GATE_LINK}
      to="/apps/gameday/team/$view"
      params={{ view: "calendar" }}
      search={scopedSearch(search, guild, { team })}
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
        word="No upcoming games"
        shape="resurfacer"
        facts={[
          { icon: Users, text: plural(home.players, "player") },
          { icon: UserPlus, text: plural(home.subs, "sub") },
        ]}
      >
        <Button
          variant="primary"
          size="big"
          wide
          disabled={!online}
          onClick={() => setAdding(true)}
        >
          Add game
        </Button>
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
          <GamesPane />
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
export const LoadingGate = () => <RallyGate word="Loading" busy />;

/** The team in the address is not one of this person's. */
export function MissingGate() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <RallyGate word="Not found" shape="puck">
      <ToCalendar />
      <Actions>
        <Link
          className={ACTION}
          to="/apps/gameday"
          search={scopedSearch(search, guild, {})}
        >
          {inAction(<Undo2 aria-hidden />, "My team")}
        </Link>
      </Actions>
    </RallyGate>
  );
}

export const NoTeamsGate = ({ retry }: { retry: () => void }) => (
  <RallyGate word="No teams" shape="puck">
    <GateButton onClick={retry}>Try again</GateButton>
  </RallyGate>
);

/** This server plays without Rally's part. */
export const OffGate = () => (
  <RallyGate word="Rally is off" shape="puck">
    <ToCalendar />
  </RallyGate>
);

/** A read that failed: signed out, not a Captain, or worth another try. */
export function FailedGate({
  error,
  online,
  retry,
}: {
  error: Error | null;
  online: boolean;
  retry: () => void;
}) {
  const { pathname, searchStr } = useLocation();
  const refused = error instanceof ApiError ? error : undefined;
  if (refused?.status === 401)
    return (
      <RallyGate word="Signed out" shape="locker">
        <a className={GATE_LINK} href={signInUrl(pathname + searchStr)}>
          Sign in
        </a>
      </RallyGate>
    );
  if (refused?.status === 403 && !mayPass(refused))
    return (
      <RallyGate word={CA_ONLY} shape="bench">
        <ExternalLink className={GATE_LINK} href={appHref("/apps/player")}>
          Open Stride
        </ExternalLink>
      </RallyGate>
    );
  const read = readFailure(error, online);
  return (
    <RallyGate
      // Without a signal nothing was asked, so nothing failed.
      word={online ? "Couldn’t load" : "Not loaded"}
      shape="resurfacer"
      say={
        online && read instanceof ApiError && read.status < 500
          ? read.message
          : undefined
      }
    >
      <GateButton onClick={retry}>Try again</GateButton>
    </RallyGate>
  );
}
