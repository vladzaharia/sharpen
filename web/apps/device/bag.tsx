import { useNavigate } from "@tanstack/react-router";
import {
  Armchair,
  Car,
  ChevronDown,
  Clock3,
  DoorOpen,
  Goal,
  MapPin,
  Navigation,
  Package,
  Shirt,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  Action,
  Actions,
  Block,
  type Fact,
  Facts,
  Foot,
  Poster,
  Stack,
  toast,
} from "../../../packages/ui/src";
import { Button } from "../../../packages/ui/src/buttons";
import { paintProps } from "../../../packages/ui/src/paint";
import { type KitKind, kitLabels } from "../../../src/core/kit-tags";
import type { Agenda, Plan, Snapshot } from "../../../src/mobile/model";
import { nextPlan } from "../../../src/mobile/planner";
import { playerPaths } from "../../routes";
import { useSessionClock } from "../../session-clock";
import { useSide } from "../../shell/area";
import { Task } from "../../shell/side";
import { Failure, Pending } from "../../ui";
import { useWorkspace } from "../../workspace";
import { GoalieMask, Skate } from "../calendar/signs";
import styles from "./bag.css?url";
import { Games } from "./bag-games";
import { dutyFact } from "./bag-items";
import { BagNight } from "./bag-night";
import { Slats, useBag, usePack } from "./bag-pack";
import { type Phone, usePhone } from "./context";
import gamesStyles from "./games.css?url";
import nightStyles from "./night.css?url";
import roadStyles from "./road.css?url";
import { clock } from "./timeline";
import tripStyles from "./trip.css?url";
import { tripLine, usePaints, useTripGame } from "./trip-game";
import { Changed } from "./trip-gone";
import { Strip } from "./trip-strip";
import { OpenGame } from "./trip-tools";
import { jerseyWords, partsOf, roomOf, waiting } from "./trip-words";

/** The other side of the bag, and the list of games, start under the head. */
const toHead = (view: HTMLElement | null) =>
  view?.closest(".layer-body")?.scrollTo(0, 0);

/** The bag before the drive, or what to know at the rink, beside any page. Both
 * open without a signal. Its address is `kit/<bag or rink>/<game>`. */
export function BagSide({
  rest,
  onClose,
}: {
  rest: string;
  onClose: () => void;
}) {
  const [word, ...named] = rest.split("/");
  const kind: KitKind = word === "rink" ? "rink" : "bag";
  const trip = named.join("/") || undefined;
  const phone = usePhone();
  const side = useSide();
  const [choosing, setChoosing] = useState(false);
  const next =
    trip === undefined && phone?.snapshot && phone.agenda && !phone.failed
      ? nextPlan(phone.snapshot, phone.snapshot.at)
      : undefined;
  // A printed tag stays reusable. Once opened, Back and Share refer to
  // the game the reader actually saw.
  const seen = next?.id;
  const { replace } = side;
  useEffect(() => {
    if (seen) replace(`kit/${kind}/${seen}`);
  }, [seen, kind, replace]);
  const { serverClock } = useWorkspace();
  const now =
    useSessionClock(
      phone?.snapshot?.plans.map(({ start }) => ({ startsAt: start / 1000 })) ??
        [],
      phone?.agenda?.zone,
      serverClock,
    ) * 1000;
  const task = (children: ReactNode) => (
    <Task
      title={choosing ? "Game or practice" : kitLabels[kind]}
      paint={kind === "bag" ? "snow" : "accent"}
      className="device-bag--side"
      back={
        choosing
          ? { to: kitLabels[kind], onClick: () => setChoosing(false) }
          : undefined
      }
      onClose={onClose}
    >
      <Styles />
      {/* Opening lands here, so no ring shows before a key is pressed. */}
      <div
        key={`${kind} ${choosing}`}
        ref={toHead}
        className="device-bag__side"
        tabIndex={-1}
        data-landing=""
      >
        {children}
      </div>
    </Task>
  );
  const alone = (children: ReactNode) =>
    task(
      <div className="device-bag__alone" {...paintProps("steel")}>
        {children}
      </div>,
    );
  if (!phone)
    return alone(
      <BagNight
        kind={kind}
        lede="Open your team"
        lines={["Your next game", "shows here"]}
        cap={0.12}
      />,
    );
  const { agenda, snapshot, failed, unavailable } = phone;
  if (unavailable)
    return alone(
      <BagNight
        kind={kind}
        /* A read that found nothing was not looking for this: the fact stands alone. */
        lede={unavailable.replace(/\.$/, "").replace(/^Not found$/, "")}
        lines={["No games here"]}
        cap={0.15}
      />,
    );
  if (failed) return alone(<Failure what="your games" retry={phone.refresh} />);
  if (!agenda || !snapshot) return alone(<Pending page />);
  const games = snapshot.plans.filter(
    (p) =>
      (p.kind === "game" || p.kind === "practice") &&
      !p.cancelled &&
      p.end > snapshot.at,
  );
  // A game-specific shortcut must never open the kit for another game.
  const plan = trip === undefined ? next : games.find((p) => p.id === trip);
  if (!games.length)
    return alone(
      <BagNight
        kind={kind}
        lede="No games or practices"
        lines={["Night off"]}
        cap={0.2}
      />,
    );
  const choose = (id: string) => {
    setChoosing(false);
    side.open(`kit/${kind}/${id}`);
  };
  if (!plan)
    return alone(
      <>
        <Changed
          what="game"
          id={trip}
          agenda={agenda}
          left={games.length}
          now={now}
        />
        <div className="device-trip__choices">
          <Games games={games} now={now} choose={choose} />
        </div>
      </>,
    );
  return task(
    choosing ? (
      <Games games={games} now={now} chosen={plan.id} choose={choose} />
    ) : (
      <BagStage
        key={`${plan.id} ${kind}`}
        kind={kind}
        plan={plan}
        games={games}
        now={now}
        agenda={agenda}
        snapshot={snapshot}
        phone={phone}
        pick={() => setChoosing(true)}
        flip={() =>
          side.open(`kit/${kind === "bag" ? "rink" : "bag"}/${plan.id}`)
        }
      />
    ),
  );
}

const Styles = () => (
  <>
    <link rel="stylesheet" href={roadStyles} precedence="trip" />
    <link rel="stylesheet" href={tripStyles} precedence="trip" />
    <link rel="stylesheet" href={styles} precedence="trip" />
    <link rel="stylesheet" href={nightStyles} precedence="trip" />
    <link rel="stylesheet" href={gamesStyles} precedence="trip" />
  </>
);

type Shown = {
  kind: KitKind;
  plan: Plan;
  games: Plan[];
  now: number;
  agenda: Agenda;
  snapshot: Snapshot;
  phone: Phone;
};

/** What comes after the bag, and after the rink's door. */
const AFTER = {
  bag: ["drive", "arrive", "playing"],
  rink: ["dressing", "playing"],
} as const;
const AFTER_SIGNS = {
  drive: <Car />,
  arrive: <DoorOpen />,
  dressing: <Shirt />,
  playing: <Goal />,
};

function BagStage(props: Shown & { pick: () => void; flip: () => void }) {
  const { kind, plan, games, agenda, phone, pick, flip } = props;
  const navigate = useNavigate();
  const { gameId, row } = useTripGame(plan, agenda);
  const paints = usePaints(row);
  /** The trip's own page, with the night and its times. */
  const toTrip = () =>
    void navigate({
      to: playerPaths.schedule,
      search: (current) => ({
        ...current,
        side: undefined,
        preference: "trips",
        trip: plan.id,
      }),
    });
  const paint = kind === "bag" ? "snow" : row ? paints.arrive : "accent";
  const line = tripLine(plan, row);
  const parts = partsOf(plan);
  // Always one, because it is the way to the trip.
  const after = AFTER[kind].find((part) => parts.includes(part)) ?? "playing";
  const next = waiting(plan, after);
  const several = games.length > 1;
  const bag = useBag(plan, agenda);
  const actions = (
    <Actions>
      {kind === "bag" && (
        <Action
          sign={bag.goalie ? <Skate /> : <GoalieMask />}
          onClick={bag.swap}
        >
          {bag.goalie ? "Skater bag" : "Goalie bag"}
        </Action>
      )}
      {gameId && <OpenGame id={gameId} />}
      {plan.place && phone.supports("directions") && (
        <Action
          sign={<Navigation aria-hidden />}
          onClick={() =>
            void phone
              .request("directions", { plan: plan.id })
              .then(({ ok }) => {
                if (!ok) toast("Couldn’t open directions.", "error");
              })
          }
        >
          Directions
        </Action>
      )}
      <Action
        sign={
          kind === "bag" ? <DoorOpen aria-hidden /> : <Package aria-hidden />
        }
        onClick={flip}
      >
        {kitLabels[kind === "bag" ? "rink" : "bag"]}
      </Action>
    </Actions>
  );
  const unsure = !plan.confirmed && <Strip>Your spot isn’t confirmed</Strip>;
  return (
    <div className="shell-next__jobs">
      <Stack
        label={kitLabels[kind]}
        open={kind}
        onOpen={(id) => {
          if (id === "next") toTrip();
          // The line of the open bag names the game, and changes it.
          else if (several) pick();
        }}
      >
        {[
          <Block
            key={kind}
            id={kind}
            paint={paint}
            shut={{ sign: line.sign, name: String(line.name) }}
            opened={
              several
                ? {
                    ...line,
                    name: (
                      <span className="device-bag__game">
                        {line.name}
                        <ChevronDown aria-hidden />
                      </span>
                    ),
                  }
                : line
            }
          >
            {kind === "bag" ? (
              <Packing {...props} bag={bag} toTrip={toTrip} actions={actions}>
                {unsure}
              </Packing>
            ) : (
              <AtTheRink {...props} actions={actions}>
                {unsure}
              </AtTheRink>
            )}
          </Block>,
          <Block
            key="next"
            id="next"
            paint={row ? paints[after] : "steel"}
            shut={{
              sign: AFTER_SIGNS[after],
              name: next.name,
              fact: clock(plan, next.at),
            }}
          >
            {null}
          </Block>,
        ]}
      </Stack>
    </div>
  );
}

function Packing({
  bag,
  plan,
  now,
  toTrip,
  actions,
  children,
}: Shown & {
  bag: ReturnType<typeof useBag>;
  toTrip: () => void;
  actions: ReactNode;
  children: ReactNode;
}) {
  const { pull, pack, moment } = usePack(bag);
  const { left } = bag;
  const leave =
    plan.leave !== undefined && plan.leave > now
      ? clock(plan, plan.leave)
      : undefined;
  return (
    <>
      <div className="device-bag" data-shut={left.length ? undefined : ""}>
        <div className="device-bag__say" key={left.length ? "open" : "shut"}>
          <Poster
            lede={left.length ? leave && `Leave ${leave}` : "Zipped"}
            lines={[left.length ? `${left.length} left` : "All in"]}
            cap={left.length ? 0.13 : 0.15}
          />
        </div>
        {children}
        <Slats bag={bag} pull={pull} pack={pack} moment={moment} />
      </div>
      <Foot>
        <Button
          variant="primary"
          size="big"
          wide
          onClick={() => (left.length ? pack(left, true) : toTrip())}
        >
          {left.length ? "Pack the rest" : leave ? `Leave by ${leave}` : "Trip"}
        </Button>
        {actions}
      </Foot>
    </>
  );
}

function AtTheRink({
  plan,
  actions,
  children,
}: Shown & { actions: ReactNode; children: ReactNode }) {
  const room = roomOf(plan);
  const wear = jerseyWords(plan);
  const dressed = plan.dress !== undefined && clock(plan, plan.dress);
  const facts: Fact[] = [
    ...(plan.place ? [{ icon: MapPin, text: plan.place }] : []),
    ...(room && dressed
      ? [{ icon: Clock3, text: `Dressed by ${dressed}` }]
      : []),
    ...(wear ? [{ icon: Shirt, text: wear }] : []),
    ...(plan.spot ? [{ icon: Armchair, text: plan.spot }] : []),
    ...(plan.duties ?? []).map(dutyFact),
  ];
  const [lede, big] = room
    ? ["Locker room", room]
    : dressed
      ? ["Dressed by", dressed]
      : ["Starts", clock(plan, plan.start)];
  return (
    <>
      <div className="device-bag" data-kind="rink">
        <div className="device-bag__say">
          <Poster lede={lede} lines={[big]} cap={big.length < 4 ? 0.42 : 0.2} />
        </div>
        {children}
        <Facts items={facts} />
      </div>
      <Foot>{actions}</Foot>
    </>
  );
}
