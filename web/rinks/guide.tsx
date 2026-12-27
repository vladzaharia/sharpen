import { ArrowLeft } from "lucide-react";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import {
  Action,
  Actions,
  Block,
  Button,
  Clock,
  Facts,
  Options,
  Poster,
  Stack,
  toast,
} from "../../packages/ui/src";
import type { Paint } from "../../packages/ui/src/paint";
import { Slab } from "../../packages/ui/src/slab";
import {
  publicRinkPath,
  type RinkGuide,
  type RinkGuideId,
} from "../../src/core/rink-guides";
import { publicUrl } from "../../src/hosts";
import { useFrame } from "../shell/frame";
import { Touches } from "../shell/side";
import { Styles } from "../shell/styles";
import { ComeBy, copyAddress, Directions } from "./directions";
import styles from "./guide.css?url";
import { useHeaderInk } from "./header-ink";
import { surveys } from "./maps/surveys";
import { type GuideNavigation, placePath, sharePath } from "./navigation";
import old from "./old.css?url";
import { type Panel, Panels, RinkFacts } from "./panels";
import panels from "./panels.css?url";
import { Plan, type PlanHandle } from "./plan";
import { placeSign, RinkSign } from "./plan/signs";
import { type DisplayRoom, roomOrigin } from "./room";
import { Warning } from "./rows";
import { Steps, useSteps } from "./steps";
import { type Layer, type RinkWay, useWay } from "./way";
import {
  addressLines,
  deskFacts,
  doorName,
  factSign,
  gamePoster,
  halves,
  hoursSign,
  hoursWord,
  placePoster,
  railPlaces,
  rinkCount,
  rinkWords,
  roomNumber,
  tripFacts,
  tripLine,
  tripSign,
  upToComma,
} from "./words";

/** A game whose way this is. What the game knows of its start and its team is drawn. */
export type GuideGame = {
  title: string;
  /** "Tonight, Rink 2" or the sheet alone. */
  when: string;
  sheet?: number;
  room?: DisplayRoom | null;
  paint?: Paint;
  crest?: ReactElement;
  time?: { time: string; suffix?: "AM" | "PM"; dateTime?: string };
  /** The number this person wears. They walk the plan with it. */
  number?: string;
  share?: ReactNode;
};

/** The levels and the signs of the places people look for. */
function Rail({
  way,
  onRooms,
  onFind,
}: {
  way: RinkWay;
  onRooms: () => void;
  onFind: () => void;
}) {
  const { id, survey, layer } = way;
  const levels = id === "iceplex";
  const inRooms =
    way.chosen &&
    !way.upstairs &&
    (!!roomNumber(way.dest) || way.dest === "corridor");
  const [near, rest] = railPlaces(id, survey.places);
  const sign = (place: { id: string; label: string }) => {
    const on = way.chosen && !way.upstairs && way.dest === place.id;
    return (
      <button
        key={place.id}
        type="button"
        data-place={place.id}
        aria-pressed={on}
        onClick={() => (on ? way.room() : way.pick(place.id))}
      >
        <RinkSign name={placeSign(place.id)} />
        <span>{place.label}</span>
      </button>
    );
  };
  return (
    <div className="rinks-guide__rail">
      {levels && (
        <span className="rinks-guide__level" aria-hidden="true">
          Level
        </span>
      )}
      <Slab<Layer>
        label={levels ? "Level" : "View"}
        value={layer}
        onChange={way.setLayer}
        options={
          levels
            ? [
                { value: "floor", label: "1", say: "Level 1" },
                { value: "upper", label: "2", say: "Level 2" },
              ]
            : [
                { value: "floor", label: "Inside" },
                { value: "upper", label: "Aerial" },
              ]
        }
      />
      <div className="rinks-guide__signs">
        {near.map(sign)}
        <button
          type="button"
          data-place="rooms"
          data-on={inRooms || undefined}
          onClick={onRooms}
        >
          <RinkSign name="room" />
          <span>Locker rooms</span>
        </button>
        {rest.map(sign)}
        <button type="button" aria-label="Find a place" onClick={onFind}>
          <RinkSign name="find" />
          <span>Find</span>
        </button>
      </div>
    </div>
  );
}

const Credit = ({ way }: { way: RinkWay }) =>
  way.scene.kind === "aerial" ? (
    <a
      href="https://imagery.geoplatform.gov/iipp/rest/services/NAIP/NAIP_plus/ImageServer"
      target="_blank"
      rel="noopener noreferrer"
    >
      USDA NAIP, October 2023
    </a>
  ) : way.scene.kind === "streets" ? (
    <a
      href="https://www.openstreetmap.org/copyright"
      target="_blank"
      rel="noopener noreferrer"
    >
      © OpenStreetMap
    </a>
  ) : undefined;

export function Guide({
  guide,
  initialSheet,
  browse,
  navigation,
  game,
  own,
  foot,
  ownGame,
  side = false,
  onLarge,
}: {
  guide: RinkGuide;
  initialSheet?: number;
  /** Another rink, or all of them. */
  browse: (id?: RinkGuideId) => void;
  navigation: GuideNavigation;
  game?: GuideGame;
  /** What the reader has here, over the services. */
  own?: ReactNode;
  /** Under the facts, where there is no app around it. */
  foot?: ReactNode;
  /** Where a guest's own game is. In the app the guide has the game itself. */
  ownGame?: string;
  /** It stands beside a page: the body of a phone, the facts under the block. */
  side?: boolean;
  /** The same guide as a place, with its plan large. */
  onLarge?: () => void;
}) {
  const { id } = guide;
  const survey = surveys[id];
  const way = useWay({
    guide,
    survey,
    sheet: game?.sheet ?? initialSheet,
    room: game?.room,
    navigation,
  });
  const wide = useFrame().pane !== null && !side;
  const page = useRef<HTMLDivElement>(null);
  useHeaderInk(page, !side);
  const plan = useRef<PlanHandle>(null);
  const [full, setFull] = useState(false);
  const [opened, open] = useState<Panel>();
  const { section, topic, show } = navigation;
  // Hockey and the rink itself have an address, the rest opens over the plan.
  const panel: Panel | undefined =
    opened ??
    (section === "hockey"
      ? "hockey"
      : !wide && !side && section === "services"
        ? "rink"
        : undefined);
  function close() {
    if (opened) return open(undefined);
    if (section === "hockey" || section === "services") navigation?.close();
  }
  function turn(next: Panel) {
    if (side && next === "rink")
      return page.current
        ?.querySelector(".rinks-guide__about")
        ?.scrollIntoView();
    const kept =
      next === "hockey"
        ? "hockey"
        : next === "rink" && !wide
          ? "services"
          : undefined;
    if (kept) {
      open(undefined);
      show(kept);
    } else open(next);
  }
  function pick(key: string) {
    open(undefined);
    way.pick(key);
  }
  const { arrival, dest, place, trip, mode, site, door } = way;
  const words = rinkWords(id);
  const steps = useSteps(plan, `${id} ${dest} ${way.from}`, way.way);
  const walkable = way.scene.kind === "floor" && !!way.scene.trace?.wide;
  // Three rinks stand tall on a phone, and the turns wait until someone walks.
  const tall = !wide && id === "iceplex";
  const { upstairs } = way;
  const goto = game && !way.chosen && !upstairs ? "game" : "place";
  const current = arrival
    ? "car"
    : way.chosen || upstairs || game
      ? goto
      : "rink";

  const other: RinkGuideId | undefined =
    id === "angel" && ["desk", "r1", "main"].includes(dest)
      ? "everett"
      : id === "everett" && ["r2", "arena"].includes(dest)
        ? "angel"
        : undefined;
  const doorStop = way.doors.includes(dest);
  const across = doorName(
    survey.places[
      way.from === survey.doors[1] ? survey.doors[0] : (survey.doors[1] ?? "")
    ]?.name ?? "",
  );
  const otherDoor = place.alternate && !doorStop && (
    <Action sign={<RinkSign name="swap" />} onClick={way.swap}>
      {game && !way.chosen && /^door /.test(across)
        ? `From ${across}`
        : "Other door"}
    </Action>
  );
  const theRink = !wide && !side && (
    <Action sign={<RinkSign name="building" />} onClick={() => turn("rink")}>
      The rink
    </Action>
  );
  const directions = !wide && (
    <Action sign={<RinkSign name="directions" />} onClick={way.arrive}>
      Parking and directions
    </Action>
  );
  const call = (
    <Action sign={<RinkSign name="phone" />} href={`tel:${guide.phone}`}>
      Call
    </Action>
  );
  const hours = (
    <Action
      sign={<RinkSign name={hoursSign(id)} />}
      onClick={() => open("hours")}
    >
      {hoursWord(id)}
    </Action>
  );
  const find = (
    <Action sign={<RinkSign name="find" />} onClick={() => open("find")}>
      Find
    </Action>
  );
  const from = `From ${doorName(door.name)}`;
  // The desk of the Iceplex answers for four things people come for.
  const services = tall && goto === "place" && dest === "desk";
  const there = (lines: string[], note?: string, warning?: string) => (
    <div
      className="rinks-guide__way"
      data-turns={tall && (goto === "game" || services) ? "later" : undefined}
    >
      <div className="rinks-guide__goto">
        <Poster lines={lines} cap={0.13} width={wide ? 0.96 : 0.5} />
        {walkable && (
          <Button variant="primary" size="big" onClick={steps.start}>
            Walk me there
          </Button>
        )}
      </div>
      {services && !steps.walking && (
        <Facts
          items={deskFacts.map(({ text, sign }) => ({
            text,
            sign: <RinkSign name={sign} />,
          }))}
        />
      )}
      <Steps steps={steps} tips={way.way.tips} place={lines.join(" ")} />
      {note && <p className="rinks-guide__confirm">{note}</p>}
      {warning && <Warning>{warning}</Warning>}
      <Actions>
        {goto === "game" && directions}
        {goto === "place" && other && (
          <Action
            sign={<RinkSign name="building" />}
            onClick={() => browse(other)}
          >
            {other === "angel" ? "Main rink guide" : "Community rink guide"}
          </Action>
        )}
        {otherDoor}
        {goto === "game" && game?.share}
        {goto === "place" && id === "iceplex" && dest === "r1" && (
          <Action sign={<RinkSign name="ice" />} onClick={() => open("ice")}>
            See Rink 1
          </Action>
        )}
        {services && call}
        {services && hours}
        {goto === "place" && !services && directions}
        {goto === "place" && way.chosen && (
          <Action
            sign={<RinkSign name="share" />}
            onClick={() => copyLink(placePath(id, undefined, dest))}
          >
            Share
          </Action>
        )}
        {theRink}
      </Actions>
    </div>
  );

  async function copyLink(path: string) {
    try {
      // One origin for everything answers with a path, and a copied path opens nothing.
      const link = new URL(publicUrl(path, location.origin), location.origin);
      await navigator.clipboard.writeText(link.href);
      toast("Link copied");
    } catch {
      toast("Copy the address of this page.", "error");
    }
  }

  const share = () =>
    copyLink(sharePath(id, game?.sheet ?? initialSheet, mode, site));

  const rinkName = {
    sign: <RinkSign name="pin" />,
    name: guide.name,
    fact: rinkCount(guide),
  };
  const [street] = addressLines(guide);
  const rink = (
    <Block
      key="rink"
      id="rink"
      paint="accent"
      shut={rinkName}
      opened={{
        sign: <RinkSign name="door" />,
        // Beside a page the head already names the rink. Elsewhere the big
        // name does, and this line shows only the number of rinks.
        name: side ? door.name : guide.name,
        fact: rinkCount(guide),
      }}
    >
      <div className="rinks-guide__goto">
        {!side && foot && (
          <a
            className="rinks-guide__back"
            href={publicUrl(publicRinkPath(), location.origin)}
            aria-label="All rinks"
          >
            <ArrowLeft aria-hidden="true" />
          </a>
        )}
        {!side && <Poster lines={words.poster} cap={0.1} width={0.5} />}
        <Button variant="primary" size="big" onClick={way.arrive}>
          Parking and directions
        </Button>
      </div>
      {!wide && (
        <>
          <div className="rinks-guide__facts">
            <button type="button" onClick={() => way.pick("roomArea")}>
              <RinkSign name="screen" />
              <span>{words.check}</span>
            </button>
            <button
              type="button"
              aria-label={`Copy address, ${street}`}
              onClick={() => copyAddress(guide)}
            >
              <RinkSign name="copy" />
              <span>
                {street}, {door.name}
              </span>
            </button>
          </div>
          <Actions>
            {call}
            {hours}
            {theRink}
          </Actions>
        </>
      )}
    </Block>
  );
  const lost =
    game?.room?.label && !roomNumber(way.first)
      ? "Confirm the door with rink staff."
      : undefined;
  const origin = game?.room?.label ? roomOrigin(game.room) : "";
  const gameBlock = game && (
    <Block
      key="game"
      id="game"
      paint={game.paint ?? "accent"}
      shut={{
        sign: (!tall && game.crest) || <RinkSign name="door" />,
        name: [
          game.room?.label &&
            `Room ${game.room.label}`.replace(/^Room (?=\D)/, ""),
          game.when,
        ]
          .filter(Boolean)
          .join(", "),
        fact: game.time?.time,
      }}
      opened={{
        sign: (!tall && game.crest) || <RinkSign name="door" />,
        name: tall ? from : game.when,
        fact: !tall ? (
          game.time && <Clock {...game.time} />
        ) : (
          <span className="rinks-guide__when">
            {game.time && <Clock {...game.time} />}
            <small>{game.when}</small>
          </span>
        ),
      }}
    >
      {there(
        gamePoster(dest, place.name, game.room?.label),
        origin || undefined,
        lost,
      )}
    </Block>
  );
  const blocks: ReactElement[] = [];
  if (current === "car")
    blocks.push(
      <Block
        key="car"
        id="car"
        paint="accent"
        shut={{ sign: <RinkSign name="car" />, name: trip.name }}
        opened={{
          sign: <RinkSign name={tripSign(site, mode)} />,
          name: tripLine(site, mode, door.name),
        }}
      >
        <div className="rinks-guide__goto">
          <Poster lines={halves(trip.name)} cap={0.1} width={0.5} />
          <Button
            variant="primary"
            size="big"
            onClick={() => way.inside(trip.entrance)}
          >
            I’m at the door
          </Button>
        </div>
        {way.trips.length > 0 && (
          <div className="rinks-guide__from">
            <label htmlFor="rink-from">From</label>
            <Options
              id="rink-from"
              value={site}
              onChange={(event) => way.visit(event.target.value)}
              options={way.trips}
            />
          </div>
        )}
        <Facts
          items={tripFacts(id, mode, trip.name).map((text) => ({
            text,
            sign: <RinkSign name={factSign(text)} />,
          }))}
        />
        <div className="rinks-guide__by">
          <ComeBy mode={mode} choose={way.travel} />
          <Actions>
            <Action
              sign={<RinkSign name="list" />}
              onClick={() => open("details")}
            >
              Details
            </Action>
            <Action sign={<RinkSign name="share" />} onClick={share}>
              Share
            </Action>
            <Action sign={<RinkSign name="map" />} onClick={() => way.inside()}>
              Inside
            </Action>
          </Actions>
        </div>
        <Directions guide={guide} mode={mode} />
      </Block>,
      gameBlock || rink,
    );
  else if (current === "place") {
    if (upstairs)
      blocks.push(
        <Block
          key="up"
          id="place"
          paint="snow"
          shut={{ sign: <RinkSign name="lift" />, name: "Level 2" }}
          opened={{
            sign: <RinkSign name="lift" />,
            name: "Level 2",
            fact: `By ${doorName(survey.places[survey.doors[1] ?? ""]?.name ?? "")}`,
          }}
        >
          <div className="rinks-guide__goto">
            <Poster lines={["Upstairs"]} cap={0.11} width={0.54} />
            <Button
              variant="primary"
              size="big"
              onClick={() => way.pick("lift")}
            >
              Take me up
            </Button>
          </div>
          <Actions>
            {find}
            {hours}
            {theRink}
          </Actions>
        </Block>,
      );
    else
      blocks.push(
        <Block
          key="place"
          id="place"
          paint="snow"
          shut={{ sign: <RinkSign name={placeSign(dest)} />, name: place.name }}
          opened={{
            sign: <RinkSign name={placeSign(dest)} />,
            name: upToComma(place.hint || place.name),
            fact: services
              ? "Level 1"
              : way.doors.length > 1 && !doorStop
                ? from
                : undefined,
          }}
        >
          {there(placePoster(dest, place.name))}
        </Block>,
      );
    // On a phone the way needs the height; the sign in the rail leads back.
    if (wide || game) blocks.push(gameBlock || rink);
  } else if (gameBlock) {
    blocks.push(gameBlock);
    if (wide) blocks.push(rink);
  } else blocks.push(rink);

  function openBlock(next: string | null) {
    if (next === null || next === current) return;
    if (next === "rink" && game) return turn("rink");
    if (arrival) way.inside();
    way.room();
  }
  const about = (
    <>
      <RinkFacts
        guide={guide}
        survey={survey}
        arrival={arrival}
        entrance={door.name}
        // The block under a wide map has the button already.
        once={wide && !game && !arrival}
        onPanel={turn}
        onArrive={() => {
          open(undefined);
          way.arrive();
        }}
        onScreens={() => pick(survey.places.roomArea ? "roomArea" : way.first)}
        onAll={() => browse()}
      >
        {own}
      </RinkFacts>
      {foot}
    </>
  );
  return (
    <div
      ref={page}
      className={side ? "rinks-guide rinks-guide--side" : "rinks-guide"}
      data-view={way.scene.kind}
      data-block={current}
      data-full={full || undefined}
      data-tall={tall || undefined}
    >
      <Styles href={styles} />
      <Styles href={old} />
      <Styles href={panels} />
      {!side && (
        <h1 className="sr-only" tabIndex={-1}>
          {game ? `${game.title}, ${guide.name}` : guide.name}
        </h1>
      )}
      <section className="rinks-guide__plan" aria-label="Plan">
        <div className="rinks-guide__land" data-paint="black" />
        <Plan
          ref={plan}
          scene={{
            ...way.scene,
            ours: game?.sheet && `r${game.sheet}`,
            tall,
          }}
          full={full}
          onFull={side ? undefined : setFull}
          onLarge={onLarge}
          onPick={way.pick}
          onRooms={() => open("rooms")}
          walker={game?.number ?? <RinkSign name="walk" />}
          credit={<Credit way={way} />}
        />
        {way.scene.kind !== "streets" && !arrival && (
          <Rail
            way={way}
            onRooms={() => open("rooms")}
            onFind={() => open("find")}
          />
        )}
      </section>
      <div className="rinks-guide__blocks">
        <Stack label={guide.name} open={current} onOpen={openBlock}>
          {blocks}
        </Stack>
      </div>
      {side && <div className="rinks-guide__about">{about}</div>}
      {wide && (
        <Touches of={id} title={guide.name}>
          {about}
        </Touches>
      )}
      <Panels
        open={panel}
        guide={guide}
        survey={survey}
        mode={mode}
        topic={topic}
        ownGame={ownGame}
        onTopic={(kind) => show("hockey", kind)}
        onPick={pick}
        onClose={close}
      >
        {about}
      </Panels>
    </div>
  );
}
