import {
  AlarmClock,
  Car,
  Info,
  Map as MapIcon,
  Navigation,
  Package,
  Smartphone,
  Timer,
} from "lucide-react";
import type { ReactNode } from "react";
import { Action, Actions, Foot, toast } from "../../../packages/ui/src";
import { Button, buttonClass } from "../../../packages/ui/src/buttons";
import type { Paint } from "../../../packages/ui/src/paint";
import { rinkGuideFor } from "../../../src/core/rink-guides";
import type { Agenda, Plan, Snapshot } from "../../../src/mobile/model";
import { sideOfRink } from "../../rinks/browse";
import { mapDirections } from "../../rinks/navigation";
import { SideLink } from "../../shell/area";
import { DetailsPlace } from "../../shell/place";
import type { PlayerGameRow } from "../player/api";
import { GameDetailsLink } from "../player/game-link";
import { LateSign, lateSign } from "../player/late";
import { ACTION, inAction } from "../player/next/parts";
import { useAnswerer } from "../player/shared";
import type { Phone } from "./context";
import type { useCommand } from "./phone";
import { canEstimate, canFollow, followLabel } from "./plans";
import { bagOf, type Part } from "./trip-words";

const BIG = buttonClass({ variant: "primary", size: "big", wide: true });
export type TripProps = {
  plan: Plan;
  options: Plan[];
  agenda: Agenda;
  snapshot: Snapshot;
  phone: Phone;
  command: ReturnType<typeof useCommand>;
  blocked: boolean;
  /** What is wrong with this trip, said under the road. */
  trouble: ReactNode;
  /** The header lies on the paint of the part. */
  wear: (paint: Paint) => void;
  open: (page: "drive" | "list" | "times") => void;
  choose: (id: string) => void;
};

export type Answerer = ReturnType<typeof useAnswerer>;
/** My answer belongs to a game; the other trips have none. */
export function WithAnswer({
  row,
  children,
}: {
  row: PlayerGameRow;
  children: (answerer: Answerer) => ReactNode;
}) {
  return children(useAnswerer(row));
}

export const OpenGame = ({ id }: { id: string }) => (
  <GameDetailsLink className={ACTION} origin="schedule" gameId={id} guide>
    {inAction(<Info aria-hidden />, "Open game")}
  </GameDetailsLink>
);
export const OtherTrips = ({ open }: { open: () => void }) => (
  <Action sign={<Car aria-hidden />} onClick={open}>
    Trips
  </Action>
);

/** The one thing to do now, and what else helps in this part. */
export function Tools({
  plan,
  options,
  phone,
  snapshot,
  command,
  blocked,
  open,
  part,
  now,
  isLive,
  row,
  gameId,
  lines,
  ended,
  answerer,
  answers,
  kept,
  late,
}: TripProps & {
  part: Part;
  now: number;
  isLive: boolean;
  row?: PlayerGameRow;
  /** The game the trip goes to, known also before it is read. */
  gameId?: string;
  lines: boolean;
  ended: boolean;
  answerer?: Answerer;
  /** A moved game asks again, and the answer is then the one thing to do. */
  answers?: ReactNode;
  /** Close to the game my answer stays on the page, above what to do next. */
  kept?: ReactNode;
  late: () => void;
}) {
  const { run, pending } = command;
  const follows = phone.status?.following === plan.id;
  const mayFollow = canFollow(plan, snapshot, phone);
  const follow = async () => {
    const result = await run("follow", { plan: plan.id, enabled: !follows });
    if (result?.ok)
      toast(follows ? "Stopped following this trip" : "Following this trip");
  };
  const stops = mayFollow && follows;
  const rink = rinkGuideFor(plan.place);
  const guide = sideOfRink(plan.place);
  const ways = !!plan.place && phone.supports("directions");
  const map =
    !ways && rink
      ? mapDirections(
          rink,
          "drive",
          /iPhone|iPad|Mac/.test(navigator.userAgent) ? "apple" : "google",
        )
      : undefined;
  const direct = () => void run("directions", { plan: plan.id });
  const bag = (className: string, inside: ReactNode) => (
    <SideLink
      className={className}
      side={["kit/bag", bagOf(plan)].filter(Boolean).join("/")}
    >
      {inside}
    </SideLink>
  );
  const game = (words: string) =>
    gameId ? (
      <GameDetailsLink className={BIG} origin="schedule" gameId={gameId} guide>
        {words}
      </GameDetailsLink>
    ) : null;
  const wayMain =
    ways || map ? (
      map ? (
        <a className={BIG} href={map} target="_blank" rel="noreferrer">
          <Navigation aria-hidden /> Directions
        </a>
      ) : (
        <Button
          variant="primary"
          size="big"
          wide
          disabled={blocked}
          onClick={direct}
        >
          <Navigation aria-hidden /> Directions
        </Button>
      )
    ) : null;
  const wayAct = (words: string) =>
    map ? (
      <Action sign={<Navigation aria-hidden />} href={map}>
        {words}
      </Action>
    ) : ways ? (
      <Action
        sign={<Navigation aria-hidden />}
        disabled={blocked}
        onClick={direct}
      >
        {words}
      </Action>
    ) : null;
  const followMain = mayFollow && !follows && part === "night" && (
    <Button
      variant="primary"
      size="big"
      wide
      disabled={blocked}
      onClick={() => void follow()}
    >
      {followLabel(phone, plan)}
    </Button>
  );
  const main =
    part === "night" ? (
      followMain || bag(BIG, "Pack my bag")
    ) : part === "drive" ? (
      wayMain || game("Open game")
    ) : part === "arrive" ? (
      row && guide ? (
        <SideLink className={BIG} side={guide}>
          <MapIcon aria-hidden /> Show me the way
        </SideLink>
      ) : (
        game("Open game")
      )
    ) : part === "dressing" ? (
      game(lines ? "See the lines" : "Open game")
    ) : (
      game(ended ? "See the recap" : "Open game")
    );
  if (answers && row)
    return (
      <Foot>
        {answers}
        <Actions>
          <OpenGame id={row.id} />
          {wayAct("Directions")}
          {options.length > 1 && <OtherTrips open={() => open("list")} />}
          <DetailsPlace />
        </Actions>
      </Foot>
    );
  const answered = answerer?.row;
  const mayBeLate =
    (kept
      ? !answered?.waitlist
      : isLive && (part === "drive" || part === "arrive")) &&
    answered?.mine?.status === "in";
  const drives =
    (part === "night" || part === "drive") && canEstimate(plan, now);
  const way = part === "night" && wayAct("Directions");
  // Four signs at most: the other trips stand under Details too.
  const room = [mayBeLate, drives, way].filter(Boolean).length < 3;
  return (
    <Foot>
      {kept}
      {stops ? (
        <div className="device-trip__main">
          {main}
          <Button
            size="big"
            aria-label="Stop following"
            disabled={blocked}
            onClick={() => void follow()}
          >
            Stop
          </Button>
        </div>
      ) : (
        main
      )}
      <Actions>
        {mayBeLate && answered && (
          <Action sign={<AlarmClock aria-hidden />} onClick={late}>
            <LateSign words={lateSign(answered)} />
          </Action>
        )}
        {drives && (
          <Action
            sign={<Timer aria-hidden />}
            disabled={!!pending}
            onClick={() => open("drive")}
          >
            Drive time
          </Action>
        )}
        {way}
        {part === "arrive" && row && guide && <OpenGame id={row.id} />}
        {part === "arrive" &&
          bag(ACTION, inAction(<Package aria-hidden />, "My bag"))}
        {part === "dressing" && row && guide && (
          <SideLink className={ACTION} side={guide}>
            {inAction(<MapIcon aria-hidden />, "Rink guide")}
          </SideLink>
        )}
        {mayFollow && !follows && !followMain && part !== "arrive" && (
          <Action
            sign={<Smartphone aria-hidden />}
            disabled={blocked}
            onClick={() => void follow()}
          >
            {followLabel(phone, plan)}
          </Action>
        )}
        {part === "night" && room && options.length > 1 && (
          <OtherTrips open={() => open("list")} />
        )}
        <DetailsPlace />
      </Actions>
    </Foot>
  );
}
