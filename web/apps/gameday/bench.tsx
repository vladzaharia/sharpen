import { Link, useSearch } from "@tanstack/react-router";
import { CalendarDays, CloudOff, MapPin, Users } from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import {
  Actions,
  Block,
  Climb,
  Poster,
  Stack,
  Sweater,
} from "../../../packages/ui/src";
import type { Paint } from "../../../packages/ui/src/paint";
import { paintProps } from "../../../packages/ui/src/paint";
import { DetailsPlace, Place } from "../../shell/place";
import { Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { stamp } from "../../team/format";
import { Button } from "../../ui";
import { useWorkspace } from "../../workspace";
import { useTell } from "../frame";
import { useGameAlerts } from "./alerts";
import { calendarLink } from "./calendar-search";
import type { Home } from "./data";
import { ACTION, gameLine, inAction, ourPaint } from "./day/parts";
import { firstName } from "./day/words";
import dayStyles from "./day.css?url";
import { DockStatus } from "./dock";
import type { ScreenProps } from "./frame";
import { useGameActions } from "./game-actions";
import { gameLink } from "./game-links";
import type { DayGame } from "./jobs";
import { conflictWords } from "./lineup-model";
import { isMarkConflict, MARK_WORDS } from "./ops";
import { ConflictReview } from "./review";
import styles from "./roll.css?url";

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

/** The other parts of this game, each one press away. */
export function useTabLink({ game, guild }: ScreenProps) {
  const search = useSearch({ strict: false });
  return (tab: "roll" | "lineup" | "after" | "game") =>
    gameLink(search, guild, game, tab, false);
}
export function LineupAction(props: ScreenProps) {
  const to = useTabLink(props);
  return (
    <Link className={ACTION} {...to("lineup")}>
      {inAction(
        <Users aria-hidden />,
        props.game.lineupEnabled === false ? "Replies" : "Lineup",
      )}
    </Link>
  );
}

/** A page at the bench: what it is about fills the ice, the rest is in the side pane. */
export function BenchPage({
  props,
  title,
  paint,
  side,
  sideTitle = "Details",
  fact,
  layers,
  children,
}: {
  props: ScreenProps;
  title: string;
  paint: Paint;
  side?: ReactNode;
  sideTitle?: string;
  fact?: ReactNode;
  layers?: ReactNode;
  children: ReactNode;
}) {
  const { game, change } = props;
  const { guild: guildId } = useWorkspace();
  const to = useTabLink(props);
  const actions = useGameActions(props);
  const alerts = useGameAlerts(props);
  useTell({ team: game.team ? { ...game.team, guildId } : undefined });
  return (
    <div className="rally-day rally-roll">
      <Styles href={dayStyles} />
      <Styles href={styles} />
      <Place bare id={`${title} ${game.id}`} title={title} paint={paint}>
        <div className="shell-next__jobs">{children}</div>
      </Place>
      <Touches
        of={`${title} ${game.id}`}
        title={sideTitle}
        paint="black"
        fact={fact}
      >
        <div className="rally-day__pane rally-roll__side">
          {side}
          <div className="rally-day__menu">
            <Link className="button button--secondary" {...to("game")}>
              Game details
            </Link>
            <Link className="button button--secondary" {...change}>
              Change game
            </Link>
            {actions.menu(() => {})}
          </div>
        </div>
      </Touches>
      {alerts.sheet}
      {actions.layers}
      {layers}
    </div>
  );
}

/** A black line on the block: what somebody else did meanwhile, and the two answers. */
export function Meanwhile({
  children,
  answers,
}: {
  children: ReactNode;
  answers: { label: string; onClick: () => void; disabled?: boolean }[];
}) {
  return (
    <div
      className="rally-roll__meanwhile"
      role="status"
      {...paintProps("black")}
    >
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
    const mvp = only.kind === "mvp";
    return (
      <Meanwhile
        answers={[
          {
            label: mvp
              ? `Keep ${name(only.current?.personId) || "nobody"}`
              : words.keep,
            onClick: () => void resolve(only, false),
          },
          {
            label: mvp ? `Use ${name(only.mine) || "nobody"}` : words.replace,
            onClick: () => void resolve(only, true),
          },
        ]}
      >
        {words.theirs}.
      </Meanwhile>
    );
  }
  return (
    <>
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

/** A number whose last change still waits on this device. */
export const Unsent = ({ count }: { count: number }) =>
  count > 0 && (
    <span className="rally-roll__unsent">
      <CloudOff aria-hidden /> {count} to send
    </span>
  );

/** One open block and nothing else to open. */
export function OneBlock({
  id,
  paint,
  opened,
  children,
  heading,
}: {
  id: string;
  paint: Paint;
  heading: string;
  opened: { sign: ReactElement; name: string; fact?: ReactNode };
  children: ReactNode;
}) {
  return (
    <Stack label={heading} open={id} onOpen={() => {}}>
      <Block id={id} paint={paint} pinned shut={opened} opened={opened}>
        {children}
      </Block>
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
  const { restore } = useGameActions(props);
  const early = game.status !== "cancelled" && game.status !== "postponed";
  const word = game.status === "cancelled" ? "Cancelled" : "Postponed";
  const colors = homeOf(props).team?.jerseyColors?.home;
  if (early)
    return (
      <OneBlock id="early" heading={name} paint="steel" opened={lineOf(props)}>
        <div className="rally-roll__early">
          <Poster cap={0.1} lines={[name]} />
          {opens && <Climb as="p">Opens {stamp(opens, game.timeZone)}</Climb>}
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
          <Actions>
            <LineupAction {...props} />
            <DetailsPlace />
          </Actions>
        </div>
      </OneBlock>
    );
  return (
    <OneBlock id="off" heading={word} paint="steel" opened={lineOf(props)}>
      <Poster cap={0.1} lines={[word]} />
      {game.rink && (
        <p className="rally-roll__at">
          <MapPin aria-hidden /> {game.rink}
        </p>
      )}
      <div className="rally-roll__rail" aria-hidden>
        {game.people.slice(0, 5).map((person) => (
          <Sweater key={person.id} number={person.number} colors={colors} />
        ))}
      </div>
      <div className="rally-roll__foot">
        {restore}
        <Actions>
          <Link
            className={ACTION}
            {...calendarLink(search, guild, game.teamId)}
          >
            {inAction(<CalendarDays aria-hidden />, "Calendar")}
          </Link>
          <DetailsPlace />
        </Actions>
      </div>
    </OneBlock>
  );
}
