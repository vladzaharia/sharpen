import { Link, useSearch } from "@tanstack/react-router";
import {
  CalendarDays,
  CloudOff,
  Ellipsis,
  Info,
  List,
  MapPin,
  Pencil,
} from "lucide-react";
import {
  type CSSProperties,
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useState,
} from "react";
import {
  Action,
  Actions,
  Block,
  Climb,
  Menu,
  MenuItem,
  Poster,
  Stack,
  Sweater,
} from "../../../packages/ui/src";
import type { Paint } from "../../../packages/ui/src/paint";
import { paintProps } from "../../../packages/ui/src/paint";
import { shortDay } from "../../../src/core/game-clock";
import { DetailsPlace, Place } from "../../shell/place";
import { Task, Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { plural, stamp } from "../../team/format";
import { Button } from "../../ui";
import { useWorkspace } from "../../workspace";
import { useTell } from "../frame";
import { useGameAlerts } from "./alerts";
import { calendarLink } from "./calendar-search";
import type { Home } from "./data";
import { ACTION, Face, gameLine, inAction, ourPaint, TABS } from "./day/parts";
import { firstName } from "./day/words";
import dayStyles from "./day.css?url";
import { DockStatus } from "./dock";
import type { ScreenProps } from "./frame";
import {
  AddGameSheet,
  CancelGameDialog,
  EditGameSheet,
  useGameActions,
} from "./game-actions";
import { gameLink } from "./game-links";
import type { DayGame } from "./jobs";
import { answerPhrase, conflictWords } from "./lineup-model";
import { isMarkConflict, MARK_WORDS } from "./ops";
import { ConflictReview } from "./review";
import styles from "./roll.css?url";
import { betweenWays, type GameStep, stepAnchor } from "./steps";

type Of = Pick<ScreenProps, "game">;
/** The team and its clock, as the parts of the game day page read them. */
export const homeOf = ({ game }: Of) =>
  ({ team: game.team, timeZone: game.timeZone }) as Pick<
    Home,
    "team" | "timeZone"
  > as Home;
export const lineOf = (props: Of, more?: Parameters<typeof gameLine>[2]) =>
  gameLine(props.game as unknown as DayGame, homeOf(props), more);
export const paintOf = (props: Of): Paint =>
  props.game.team ? ourPaint(homeOf(props)) : "accent";

/** "Thu 17": the day it was played. */
export const playedOn = ({ startsAt, timeZone }: Of["game"]) =>
  shortDay(startsAt, timeZone);

/** The other parts of this game, each one press away. */
export function useTabLink({ game, guild }: ScreenProps) {
  const search = useSearch({ strict: false });
  return (tab: "roll" | "lineup" | "after" | "game") =>
    gameLink(search, guild, game, tab);
}
/** One press to the game's other pages, with the arrow keys between them. */
export function Ways({
  props,
  tabs,
  children,
}: {
  props: ScreenProps;
  tabs: GameStep[];
  /** The page's other quiet actions: they stand in this one row. */
  children?: ReactNode;
}) {
  const to = useTabLink(props);
  return (
    <nav className="rally-ways" aria-label="This game" onKeyDown={betweenWays}>
      <Actions>
        {tabs.map((tab) => {
          const { Icon, words } = TABS[tab];
          return (
            <Link
              key={tab}
              className={ACTION}
              data-way={tab}
              {...(tab !== "lineup" && stepAnchor(tab))}
              {...to(tab)}
            >
              {inAction(
                <Icon aria-hidden />,
                tab === "lineup" && props.game.lineupEnabled === false
                  ? "Replies"
                  : words,
              )}
            </Link>
          );
        })}
        {children}
      </Actions>
    </nav>
  );
}

/** The game's own name in its head: the way to another game. */
export function ChangeGame({
  props,
  className,
  children,
}: {
  props: Pick<ScreenProps, "change" | "game">;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      {...props.change}
      className={className}
      aria-label={`Change game, ${props.game.opponent ?? "Practice"}`}
    >
      {children}
    </Link>
  );
}

const OpenDetails = createContext<(() => void) | null>(null);

/** "Details" in the row of quiet actions, on a page that runs to the edge at every width. */
export function BenchDetails() {
  const open = useContext(OpenDetails);
  return open ? (
    <Action sign={<List aria-hidden />} aria-haspopup="dialog" onClick={open}>
      Details
    </Action>
  ) : (
    <DetailsPlace />
  );
}

/** The game's further ways out in one row of small actions; what is rare or final is behind More. */
function GameMenu({
  props: { game, online },
  own,
  children,
  onOpen,
}: {
  props: ScreenProps;
  own: boolean;
  children?: ReactNode;
  onOpen: (layer: GameLayer) => void;
}) {
  const link = gameLink(
    useSearch({ strict: false }),
    useWorkspace().guild,
    game,
    "game",
  );
  const off = game.status === "cancelled" || game.status === "postponed";
  return (
    <Actions>
      {children}
      {!own && (
        <Link className={ACTION} {...link}>
          {inAction(<Info aria-hidden />, "Game details")}
        </Link>
      )}
      {!off && (
        <Action
          sign={<Pencil aria-hidden />}
          disabled={!online}
          aria-haspopup="dialog"
          onClick={() => onOpen("edit")}
        >
          Edit game
        </Action>
      )}
      <Menu
        label="More"
        trigger={<Action sign={<Ellipsis aria-hidden />}>More</Action>}
      >
        <MenuItem disabled={!online} onClick={() => onOpen("add")}>
          Add game
        </MenuItem>
        {!off && (
          <MenuItem
            destructive
            disabled={!online}
            onClick={() => onOpen("cancel")}
          >
            Cancel game
          </MenuItem>
        )}
      </Menu>
    </Actions>
  );
}
type GameLayer = "edit" | "add" | "cancel";

/** A page at the bench: what it is about fills the ice, the rest is in the side pane, or with
 * `full` behind "Details". */
export function BenchPage({
  props,
  title,
  paint,
  side,
  sideTitle = "Details",
  fact,
  layers,
  full = false,
  own = false,
  menu,
  children,
}: {
  props: ScreenProps;
  title: string;
  paint: Paint;
  side?: ReactNode;
  sideTitle?: string;
  fact?: ReactNode;
  layers?: ReactNode;
  full?: boolean;
  /** This is the page of the game itself. */
  own?: boolean;
  /** Further ways out, before the ones every page has. */
  menu?: ReactNode;
  children: ReactNode;
}) {
  const { game } = props;
  const { guild: guildId } = useWorkspace();
  const alerts = useGameAlerts(props);
  const [details, setDetails] = useState(false);
  const hide = () => setDetails(false);
  const [layer, setLayer] = useState<GameLayer>();
  const shut = () => setLayer(undefined);
  const pane = (
    <div className="rally-day__pane rally-roll__side">
      {side}
      <GameMenu
        props={props}
        own={own}
        onOpen={(next) => {
          hide();
          setLayer(next);
        }}
      >
        {menu}
      </GameMenu>
    </div>
  );
  useTell({ team: game.team ? { ...game.team, guildId } : undefined });
  return (
    <div className="rally-day rally-roll">
      <Styles href={dayStyles} />
      <Styles href={styles} />
      <Place bare id={`${title} ${game.id}`} title={title} paint={paint}>
        <OpenDetails value={full ? () => setDetails(true) : null}>
          <div className={`shell-next__jobs${full ? " rally-roll__full" : ""}`}>
            {children}
          </div>
        </OpenDetails>
      </Place>
      {!full ? (
        <Touches
          of={`${title} ${game.id}`}
          title={sideTitle}
          paint="black"
          fact={fact}
        >
          {pane}
        </Touches>
      ) : (
        details && (
          <Task title="Details" paint="snow" onClose={hide}>
            {pane}
          </Task>
        )
      )}
      {alerts.sheet}
      {layer === "edit" && (
        <EditGameSheet game={game} send={props.sendInOrder} onClose={shut} />
      )}
      {layer === "cancel" && (
        <CancelGameDialog game={game} send={props.sendInOrder} onClose={shut} />
      )}
      {layer === "add" && (
        <AddGameSheet guild={guildId} teamId={game.teamId} onClose={shut} />
      )}
      {layers}
    </div>
  );
}

/** A black line on the block: what somebody else did meanwhile, and the two answers. */
export function Meanwhile({
  sign,
  children,
  answers,
}: {
  sign?: ReactNode;
  children: ReactNode;
  answers: { label: string; onClick: () => void; disabled?: boolean }[];
}) {
  return (
    <div
      className="rally-roll__meanwhile"
      role="status"
      {...paintProps("black")}
    >
      {sign}
      <span>{children}</span>
      {answers.map((answer) => (
        <Button
          key={answer.label}
          variant="quiet"
          disabled={answer.disabled}
          onClick={answer.onClick}
        >
          {answer.label}
        </Button>
      ))}
    </div>
  );
}

/** What waits, what was refused and what somebody else got to first. */
export function Queue({ props }: { props: ScreenProps }) {
  const { conflicts, game, resolve } = props;
  const [review, setReview] = useState(false);
  const [first] = conflicts;
  const only = conflicts.length === 1 ? first : undefined;
  if (only) {
    const by = only.by ?? "Someone";
    const name = (id?: string | null) =>
      firstName(game.people.find((person) => person.id === id)?.name ?? "");
    if (isMarkConflict(only)) {
      const word = (status?: keyof typeof MARK_WORDS | null) =>
        status ? MARK_WORDS[status].toLowerCase() : "not marked";
      return (
        <Meanwhile
          answers={[
            {
              label: `Keep ${word(only.current?.status)}`,
              onClick: () => void resolve(only, false),
            },
            {
              label: `Use ${word(only.mine)}`,
              onClick: () => void resolve(only, true),
            },
          ]}
        >
          {by}: {name(only.personId)} is {word(only.current?.status)}.
        </Meanwhile>
      );
    }
    const words = conflictWords(only, game);
    // Whose it is and both values are read off the two answers, as for a mark.
    let line = `${words.theirs}. ${words.mine}.`;
    let { keep, replace } = words;
    if (only.kind === "mvp") {
      line = `${words.theirs}.`;
      keep = `Keep ${name(only.current?.personId) || "nobody"}`;
      replace = `Use ${name(only.mine) || "nobody"}`;
    } else if (only.kind === "answer") {
      line = `${words.theirs} for ${name(only.personId)}.`;
      keep = `Keep ${answerPhrase(only.current?.status)}`;
      replace = `Use ${answerPhrase(only.mine)}`;
    }
    return (
      <Meanwhile
        answers={[
          { label: keep, onClick: () => void resolve(only, false) },
          { label: replace, onClick: () => void resolve(only, true) },
        ]}
      >
        {line}
      </Meanwhile>
    );
  }
  return (
    <>
      {/* The shell says there is no signal; this says what of the game is not saved. */}
      {(conflicts.length > 0 ||
        props.held ||
        (!props.online && props.ops.length > 0)) && (
        <div className="rally-roll__meanwhile" {...paintProps("black")}>
          <DockStatus
            home
            sync={{ ...props, onReview: () => setReview(true) }}
          />
        </div>
      )}
      {review && conflicts.length > 0 && (
        <ConflictReview
          game={game}
          conflicts={conflicts}
          resolve={resolve}
          onClose={() => setReview(false)}
        />
      )}
    </>
  );
}

/** Who took the roll call. */
export const rollCallBy = (by?: string | null) =>
  by ? `Roll call by ${by}` : "Roll call done";

/** Marks that are still on this device only. */
export const Unsent = ({ count, online }: { count: number; online: boolean }) =>
  count > 0 && (
    // With a signal it is gone in a moment: only a slow one is worth a line.
    <span className="rally-roll__unsent" data-online={online || undefined}>
      {!online && <CloudOff aria-hidden />}
      {online
        ? `${plural(count, "mark")} to send`
        : `${plural(count, "mark")} ${count === 1 ? "waits" : "wait"} for a signal`}
    </span>
  );

/** One open block and nothing else to open. */
export function OneBlock({
  id,
  paint,
  opened,
  children,
  heading,
  next,
}: {
  id: string;
  paint: Paint;
  heading: string;
  opened: { sign?: ReactElement; name: ReactNode; fact?: ReactNode };
  children: ReactNode;
  /** The line of the page after this one, under the block: a press goes there. */
  next?: { sign: ReactElement; name: string; tour?: string; go: () => void };
}) {
  return (
    <Stack label={heading} open={id} onOpen={(job) => job !== id && next?.go()}>
      <Block
        id={id}
        paint={paint}
        pinned
        shut={{ name: heading }}
        opened={opened}
      >
        {children}
      </Block>
      {next && (
        <Block id="next" paint="black" shut={next} tour={next.tour}>
          {null}
        </Block>
      )}
    </Stack>
  );
}

/** Too early for the roll call, or no game at all. */
export function ShutBlock({
  props,
  opens,
  name,
}: {
  props: ScreenProps;
  opens?: number;
  name: string;
}) {
  const { game, guild } = props;
  const search = useSearch({ strict: false });
  const { restore, layers } = useGameActions(props);
  const early = game.status !== "cancelled" && game.status !== "postponed";
  const word = game.status === "cancelled" ? "Cancelled" : "Postponed";
  const colors = homeOf(props).team?.jerseyColors?.home;
  const struck = {
    fact: (
      <span className="rally-roll__struck">
        <Face at={game.startsAt} zone={game.timeZone} word={playedOn(game)} />
      </span>
    ),
  };
  if (early)
    return (
      <OneBlock id="early" heading={name} paint="steel" opened={lineOf(props)}>
        <div className="rally-roll__early">
          <Poster cap={0.1} lines={[name]} />
          {opens && (
            <Climb as="p">
              Opens {stamp(opens, Date.now() / 1000, game.timeZone)}
            </Climb>
          )}
          <Sweater
            number=""
            side="back"
            colors={colors}
            className="rally-roll__ghost"
          />
        </div>
        <div className="rally-roll__foot">
          <Button variant="primary" className="rally-roll__main" disabled>
            {name}
          </Button>
          <Ways
            props={props}
            tabs={["lineup", name === "Roll call" ? "after" : "roll"]}
          />
          <Actions>
            <BenchDetails />
          </Actions>
        </div>
      </OneBlock>
    );
  return (
    <OneBlock
      id="off"
      heading={word}
      paint="steel"
      opened={lineOf(props, struck)}
    >
      <Poster cap={0.1} lines={[word]} />
      {game.rink && (
        <p className="rally-roll__at">
          <MapPin aria-hidden /> {game.rink}
        </p>
      )}
      {game.status === "postponed" && <Climb as="p">No new time yet</Climb>}
      <div className="rally-roll__rail" aria-hidden>
        {game.people.slice(0, 5).map((person, at) => (
          <span key={person.id} style={{ "--i": at } as CSSProperties}>
            <Sweater
              number={person.number}
              name={person.name}
              colors={colors}
            />
          </span>
        ))}
      </div>
      <div className="rally-roll__foot rally-roll__foot--beside">
        {restore}
        {layers}
        <Actions>
          <Link
            className={ACTION}
            {...calendarLink(search, guild, game.teamId)}
          >
            {inAction(<CalendarDays aria-hidden />, "Calendar")}
          </Link>
          <BenchDetails />
        </Actions>
      </div>
    </OneBlock>
  );
}
