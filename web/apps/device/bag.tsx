import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  Beer,
  Car,
  ClipboardList,
  Clock3,
  DoorOpen,
  Hand,
  MapPin,
  Navigation,
  Package,
  Shirt,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Action,
  Actions,
  Block,
  type Fact,
  Facts,
  Foot,
  Notice,
  Poster,
  RowList,
  Stack,
  toast,
} from "../../../packages/ui/src";
import { Button } from "../../../packages/ui/src/buttons";
import { type KitKind, kitLabels } from "../../../src/core/kit-tags";
import type { Agenda, Plan, Snapshot } from "../../../src/mobile/model";
import { nextPlan } from "../../../src/mobile/planner";
import { playerPaths } from "../../routes";
import { useSessionClock } from "../../session-clock";
import { DetailsPlace, Place } from "../../shell/place";
import { Task } from "../../shell/side";
import { Failure, Pending } from "../../ui";
import { usePageChange, usePageDefaults } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import { GoalieMask, Skate } from "../calendar/signs";
import { ROW } from "../player/rows";
import styles from "./bag.css?url";
import { Slats, useBag, usePack } from "./bag-pack";
import { type Phone, usePhone } from "./context";
import { useCommand } from "./phone";
import roadStyles from "./road.css?url";
import tripStyles from "./trip.css?url";
import { Alone, CalendarAction } from "./trip-alone";
import { tripLine, usePaints, useTripGame } from "./trip-game";
import { Changed } from "./trip-gone";
import { TripRow } from "./trip-list";
import { TripPane } from "./trip-night";
import { OpenGame, OtherTrips } from "./trip-tools";
import {
  jerseyWords,
  partsOf,
  roomOf,
  short,
  stopsOf,
  waiting,
} from "./trip-words";

/** The bag before the drive, or what to know at the rink. Both open without a signal. */
export default function BagPage({ kind }: { kind: KitKind }) {
  const phone = usePhone();
  const { trip } = useSearch({ strict: false });
  const change = usePageChange();
  const next =
    trip === undefined && phone?.snapshot && phone.agenda && !phone.failed
      ? nextPlan(phone.snapshot, phone.snapshot.at)
      : undefined;
  // A printed tag stays reusable. Once opened, Back and Share refer to
  // the game the reader actually saw.
  usePageDefaults({ trip: next?.id });
  const { serverClock } = useWorkspace();
  const now =
    useSessionClock(
      phone?.snapshot?.plans.map(({ start }) => ({ startsAt: start / 1000 })) ??
        [],
      phone?.agenda?.zone,
      serverClock,
    ) * 1000;
  const alone = (children: ReactNode) => (
    <Place bare id={kind} title={kitLabels[kind]} paint="steel">
      <Styles />
      <Alone paint="steel" name={kitLabels[kind]}>
        {children}
      </Alone>
    </Place>
  );
  const calendar = (
    <Foot>
      <Actions>
        <CalendarAction />
      </Actions>
    </Foot>
  );
  if (!phone)
    return alone(
      <>
        <Poster
          lede="Open your team"
          lines={["Your next game", "shows here"]}
          cap={0.12}
        />
        {calendar}
      </>,
    );
  const { agenda, snapshot, failed, unavailable } = phone;
  if (unavailable)
    return alone(
      <>
        <Poster lines={["No games here"]} />
        <Notice tone="warning">{unavailable}</Notice>
      </>,
    );
  if (failed)
    return alone(
      <Failure error="Couldn’t load your games." retry={phone.refresh} />,
    );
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
      <>
        <Poster lede="No games or practices" lines={["Night off"]} cap={0.2} />
        {calendar}
      </>,
    );
  const choose = (id: string) => change({ trip: id });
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
  return (
    <BagStage
      key={`${plan.id} ${kind}`}
      kind={kind}
      plan={plan}
      games={games}
      now={now}
      agenda={agenda}
      snapshot={snapshot}
      phone={phone}
      choose={choose}
    />
  );
}

const Styles = () => (
  <>
    <link rel="stylesheet" href={roadStyles} precedence="trip" />
    <link rel="stylesheet" href={tripStyles} precedence="trip" />
    <link rel="stylesheet" href={styles} precedence="trip" />
  </>
);
const Games = ({
  games,
  now,
  choose,
}: {
  games: Plan[];
  now: number;
  choose: (id: string) => void;
}) => (
  <RowList label="Game or practice" cells={ROW}>
    {games.map((plan) => (
      <TripRow key={plan.id} plan={plan} now={now} choose={choose} />
    ))}
  </RowList>
);

type Shown = {
  kind: KitKind;
  plan: Plan;
  games: Plan[];
  now: number;
  agenda: Agenda;
  snapshot: Snapshot;
  phone: Phone;
  choose: (id: string) => void;
};

function BagStage(props: Shown) {
  const { kind, plan, games, now, agenda, snapshot, phone, choose } = props;
  const navigate = useNavigate();
  const { gameId, row } = useTripGame(plan, agenda);
  const paints = usePaints(row);
  const command = useCommand(phone);
  const [choosing, setChoosing] = useState(false);
  const { parking } = phone.settings.trip;
  const stops = stopsOf(plan, parking);
  const toTrip = (page = "trips") =>
    void navigate({
      to: playerPaths.schedule,
      search: (current) => ({
        ...current,
        kit: undefined,
        preference: page,
        trip: plan.id,
      }),
    });
  const flip = () =>
    void navigate({
      to: playerPaths.schedule,
      search: (current) => ({
        ...current,
        kit: kind === "bag" ? "rink" : "bag",
      }),
    });
  const paint = kind === "bag" ? "snow" : row ? paints.arrive : "accent";
  const line = tripLine(plan, row);
  const after = kind === "bag" ? "drive" : "dressing";
  const next = partsOf(plan).includes(after) ? waiting(plan, after) : undefined;
  const blocked =
    !!command.pending || (phone.native && phone.checkedAt !== snapshot.at);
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
      {games.length > 1 && <OtherTrips open={() => setChoosing(true)} />}
      <DetailsPlace />
    </Actions>
  );
  const unsure = !plan.confirmed && (
    <Notice tone="warning">Your spot isn’t confirmed.</Notice>
  );
  return (
    <Place bare id={kind} title={kitLabels[kind]} paint={paint}>
      <Styles />
      <div className="shell-next__jobs">
        <Stack
          label={kitLabels[kind]}
          open={kind}
          onOpen={(id) => {
            if (id === "next") toTrip();
          }}
        >
          {[
            <Block
              key={kind}
              id={kind}
              paint={paint}
              shut={{ sign: line.sign, name: String(line.name) }}
              opened={line}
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
            ...(next
              ? [
                  <Block
                    key="next"
                    id="next"
                    paint={row ? paints[after] : "steel"}
                    shut={{
                      sign: after === "drive" ? <Car /> : <Shirt />,
                      name: next.name,
                      fact: short(plan, next.at),
                    }}
                  >
                    {null}
                  </Block>,
                ]
              : []),
          ]}
        </Stack>
      </div>
      <TripPane
        plan={plan}
        stops={stops}
        now={now}
        at={now}
        look={() => toTrip()}
        phone={phone}
        agenda={agenda}
        snapshot={snapshot}
        command={command}
        blocked={blocked}
        others={[]}
        choose={choose}
        times={() => toTrip("trips.times")}
      />
      {choosing && (
        <Task title="Game or practice" onClose={() => setChoosing(false)}>
          <Games games={games} now={now} choose={choose} />
        </Task>
      )}
    </Place>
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
      ? short(plan, plan.leave)
      : undefined;
  return (
    <>
      <div className="device-bag" data-shut={left.length ? undefined : ""}>
        <div className="device-bag__say" key={left.length ? "open" : "shut"}>
          <Poster
            lede={
              <>
                {left.length ? "Pack my bag" : "Zipped"}
                {leave && !!left.length && <small>leave {leave}</small>}
              </>
            }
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
  const dressed = plan.dress !== undefined && short(plan, plan.dress);
  const facts: Fact[] = [
    ...(plan.place ? [{ icon: MapPin, text: plan.place }] : []),
    ...(room && dressed
      ? [{ icon: Clock3, text: `Dressed by ${dressed}` }]
      : []),
    ...(wear ? [{ icon: Shirt, text: wear }] : []),
    ...(plan.spot ? [{ icon: Hand, text: plan.spot }] : []),
    ...(plan.duties ?? []).map((text) =>
      /^beer$/i.test(text)
        ? { icon: Beer, text: "Beer is on you" }
        : { icon: ClipboardList, text },
    ),
  ];
  const [lede, big] = room
    ? ["Locker room", room]
    : dressed
      ? ["Dressed by", dressed]
      : [kitLabels.rink, short(plan, plan.start)];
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
