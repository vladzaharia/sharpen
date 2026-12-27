import { ArrowRight, ArrowUpRight, Copy } from "lucide-react";
import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useEffect,
  useState,
} from "react";
import {
  ActionLink,
  Button,
  CheckboxGroup,
  Chips,
  Climb,
  Group,
  IconButton,
  SearchField,
} from "../../packages/ui/src";
import type { RinkGuide, RinkGuideId } from "../../src/core/rink-guides";
import { Task } from "../shell/side";
import { nameTabOver } from "../shell/tab";
import { PhotoCredit, Sources } from "./credits";
import { atRink } from "./details";
import { facilities } from "./details/facilities";
import type { TravelMode } from "./details/guide";
import { activities } from "./details/hockey";
import { travel } from "./details/travel";
import { copyAddress } from "./directions";
import { media, type Survey } from "./maps/model";
import { travelMode } from "./navigation";
import { placeSign, RinkSign } from "./plan/signs";
import { away, Facts, Links, Shelf, Warning, Way } from "./rows";
import { found } from "./search";
import { holidayHours, noticeOf, seattleDay, shelves } from "./shelf";
import {
  addressLines,
  factSign,
  hoursSign,
  hoursWord,
  roomNumber,
  tripSign,
} from "./words";

/** What opens over a guide. The rink itself stands beside the plan where there is room. */
export type Panel =
  | "rink"
  | "find"
  | "rooms"
  | "hours"
  | "hockey"
  | "details"
  | "photo"
  | "ice"
  | "sources";

/** The hours of a usual week do not hold today, and the rink says which do. */
function HolidayHours({ id }: { id: RinkGuideId }) {
  const { label, href } = noticeOf(id);
  return (
    <Way
      sign={hoursSign(id)}
      name="Holiday hours may differ"
      fact={label}
      href={href}
      end={<ArrowUpRight aria-hidden="true" />}
    />
  );
}

/** Everything about the building. */
export function RinkFacts({
  guide,
  survey,
  arrival,
  onPanel,
  onArrive,
  entrance,
  once,
  onScreens,
  onAll,
  children,
}: {
  guide: RinkGuide;
  survey: Survey;
  arrival: boolean;
  onPanel: (panel: Panel) => void;
  onArrive: () => void;
  /** The door to come in by, said beside the address. */
  entrance?: string;
  /** "Parking and directions" already stands elsewhere on the screen. */
  once?: boolean;
  onScreens: () => void;
  onAll: () => void;
  children?: ReactNode;
}) {
  const [street, town] = addressLines(guide);
  const now = new Date();
  return (
    <div className="rinks-panels rinks-panels--rink">
      <button
        type="button"
        className="rinks-panels__photo"
        aria-label="Open the picture of the entrance"
        onClick={() => onPanel("photo")}
      >
        <img src={media(survey.photo)} alt="" />
      </button>
      <div className="rinks-panels__name">
        <Climb>{guide.name}</Climb>
      </div>
      <ul className="rinks-panels__rows">
        <li className="rinks-panels__address">
          <RinkSign name="pin" />
          <span>
            <b>{street}</b>
            <small>{entrance ? `${town} · ${entrance}` : town}</small>
          </span>
          <IconButton label="Copy address" onClick={() => copyAddress(guide)}>
            <Copy aria-hidden="true" />
          </IconButton>
        </li>
        <Way
          sign="screen"
          name="Check-in"
          fact={guide.checkIn}
          onClick={onScreens}
        />
        {holidayHours(now) && <HolidayHours id={guide.id} />}
      </ul>
      <div className="rinks-panels__ways">
        {!once && (
          <Button
            variant={arrival ? "primary" : "secondary"}
            aria-pressed={arrival}
            onClick={onArrive}
          >
            <RinkSign name="directions" />
            Parking and directions
          </Button>
        )}
        <ActionLink variant="secondary" href={`tel:${guide.phone}`}>
          <RinkSign name="phone" />
          Call
        </ActionLink>
        <Button onClick={() => onPanel("hours")}>
          <RinkSign name={hoursSign(guide.id)} />
          {hoursWord(guide.id)}
        </Button>
        <Button onClick={() => onPanel("hockey")}>
          <RinkSign name="hockey" />
          Hockey
        </Button>
      </div>
      {children}
      {shelves(guide.id, now).map(({ name, rows }) => (
        <Group key={name} name={name}>
          <Shelf rows={rows} />
        </Group>
      ))}
      <Group name="More">
        <ul className="rinks-panels__rows">
          <Way sign="map" name="All rinks" onClick={onAll} />
          <Way sign="book" name="Sources" onClick={() => onPanel("sources")} />
        </ul>
      </Group>
    </div>
  );
}

/** What is in the bag, kept while the guide is open. */
type Packed = Record<string, string[]>;

function Hockey({
  id,
  selected,
  select,
  packed,
  setPacked,
}: {
  id: RinkGuideId;
  selected?: string;
  select: (kind: string) => void;
  packed: Packed;
  setPacked: Dispatch<SetStateAction<Packed>>;
}) {
  const all = activities[id];
  const play = all.find(({ kind }) => kind === selected) ?? all[0];
  return (
    <div className="rinks-panels">
      {all.length > 1 && (
        <Chips<string>
          label="Activity"
          single
          value={[play.kind]}
          onChange={([kind]) => kind && select(kind)}
          options={all.map(({ kind, title }) => ({
            value: kind,
            label: title,
          }))}
        />
      )}
      <Climb as="h3">{play.summary}</Climb>
      <Facts items={play.details} />
      <Group name="Bring">
        <CheckboxGroup
          className="rinks-panels__bag"
          label="Bring"
          hideLabel
          value={packed[play.kind] ?? []}
          onValueChange={(items) =>
            setPacked((before) => ({ ...before, [play.kind]: items }))
          }
          options={play.bag.map((label) => ({ value: label, label }))}
        />
      </Group>
      <Group name="At the rink">
        <Facts items={atRink(id, play)} />
      </Group>
      <ActionLink
        variant="primary"
        size="big"
        wide
        href={play.action.href}
        {...away(play.action.href)}
      >
        {play.action.label}
        <ArrowUpRight aria-hidden="true" />
      </ActionLink>
    </div>
  );
}

/** The numbered rooms of a rink. Where none are known, the people who know them. */
function Rooms({
  survey,
  rooms,
  staff,
  told,
  ownGame,
  onPick,
}: {
  survey: Survey;
  rooms: ReturnType<typeof found>["rooms"];
  staff: string;
  /** Nothing is asked for yet: what helps with every room stands over them. */
  told: boolean;
  ownGame?: string;
  onPick: (id: string) => void;
}) {
  const { corridor } = survey.places;
  return (
    <>
      {told && <p className="rinks-panels__told">{survey.rooms}</p>}
      {((told && ownGame) || !rooms.length) && (
        <ul className="rinks-panels__rows">
          {told && ownGame && (
            <Way
              sign="people"
              name="My team’s room"
              end={<ArrowRight aria-hidden="true" />}
              href={ownGame}
            />
          )}
          {!rooms.length && corridor && (
            <Way
              sign="room"
              name={corridor.name}
              fact={corridor.hint}
              onClick={() => onPick("corridor")}
            />
          )}
          {!rooms.length && (
            <Way
              sign="desk"
              name="Ask at the desk"
              onClick={() => onPick(staff)}
            />
          )}
        </ul>
      )}
      {rooms.length > 0 && (
        <section
          className="rinks-panels__rooms"
          data-few={rooms.length <= 12 || undefined}
          aria-label="Locker rooms"
        >
          {rooms.map(([key, place]) => (
            <button
              type="button"
              key={key}
              aria-label={place.name}
              onClick={() => onPick(key)}
            >
              {roomNumber(key)}
            </button>
          ))}
        </section>
      )}
    </>
  );
}

function Find({
  guide,
  survey,
  ownGame,
  onPick,
}: {
  guide: RinkGuide;
  survey: Survey;
  ownGame?: string;
  onPick: (id: string) => void;
}) {
  const [wanted, want] = useState("");
  const { rooms, unknown, places, trips, parking, lost, staff } = found(
    guide,
    survey,
    wanted,
  );
  const place = places[0]?.[0];
  const trip = trips[0] && `@${trips[0][0]}`;
  const first = lost
    ? staff
    : (rooms[0]?.[0] ?? (parking ? (trip ?? place) : (place ?? trip)));
  const signs = [
    places.map(([key, { name, hint }]) => (
      <button type="button" key={key} onClick={() => onPick(key)}>
        <RinkSign name={placeSign(key)} />
        <span>
          <b>{name}</b>
          {hint !== name && <small>{hint}</small>}
        </span>
      </button>
    )),
    trips.map(([key, { name, hint }]) => (
      <button type="button" key={`@${key}`} onClick={() => onPick(`@${key}`)}>
        <RinkSign name={tripSign(key, travelMode(key))} />
        <span>
          <b>{name}</b>
          {hint !== name && <small>{hint}</small>}
        </span>
      </button>
    )),
  ];
  return (
    <form
      className="rinks-panels"
      onSubmit={(event) => {
        event.preventDefault();
        if (first) onPick(first);
      }}
    >
      <SearchField
        label="Find a place"
        hideLabel
        placeholder="Rink, locker room or service"
        value={wanted}
        onChange={(event) => want(event.target.value)}
      />
      {(rooms.length > 0 || unknown) && (
        <Rooms
          survey={survey}
          rooms={rooms}
          staff={staff}
          told={!wanted.trim()}
          ownGame={ownGame}
          onPick={onPick}
        />
      )}
      {lost && <Warning>Confirm the door with rink staff.</Warning>}
      {(places.length > 0 || trips.length > 0) && (
        <div className="rinks-panels__signs">
          {parking ? signs.reverse() : signs}
        </div>
      )}
      {!first && !unknown && (
        <div className="rinks-panels__none">
          <p>No places found</p>
          <Button onClick={() => onPick(staff)}>Find staff</Button>
        </div>
      )}
    </form>
  );
}

const TITLES: Record<TravelMode, string> = {
  drive: "Driving and parking",
  transit: "Transit",
  walk: "Walking",
  bike: "Biking",
};

/** One panel at a time: beside the plan on a wide screen, a sheet on a phone. */
export function Panels({
  open,
  guide,
  survey,
  mode,
  topic,
  ownGame,
  onTopic,
  onPick,
  onClose,
  children,
}: {
  open: Panel | undefined;
  guide: RinkGuide;
  survey: Survey;
  mode: TravelMode;
  topic?: string;
  /** Where a guest's own game, and with it the room, is. */
  ownGame?: string;
  onTopic: (topic: string) => void;
  onPick: (id: string) => void;
  onClose: () => void;
  /** The rink itself, where it has no place beside the plan. */
  children: ReactNode;
}) {
  const { id } = guide;
  const [packed, setPacked] = useState<Packed>({});
  const titles: Record<Panel, string> = {
    rink: "The rink",
    find: "Find a place",
    rooms: "Locker rooms",
    hours: hoursWord(id),
    hockey: "Hockey",
    details: TITLES[mode],
    photo: "Entrance",
    ice: "Rink 1",
    sources: "Sources",
  };
  const title = open && titles[open];
  const now = new Date();
  const holiday = holidayHours(now);
  // A sheet has its own name in the tab.
  useEffect(() => {
    if (title) return nameTabOver(`${title} · ${guide.name} · Sharpen`);
  }, [title, guide.name]);
  if (!open) return null;
  return (
    <Task key={open} title={titles[open]} onClose={onClose}>
      {open === "rink" && children}
      {open === "find" && (
        <Find guide={guide} survey={survey} ownGame={ownGame} onPick={onPick} />
      )}
      {open === "rooms" && (
        <div className="rinks-panels">
          <Rooms
            survey={survey}
            {...found(guide, survey, "")}
            told
            ownGame={ownGame}
            onPick={onPick}
          />
        </div>
      )}
      {open === "hours" && (
        <div className="rinks-panels">
          {holiday && (
            <ul className="rinks-panels__rows">
              <HolidayHours id={id} />
            </ul>
          )}
          <Facts
            items={facilities[id].hours}
            day={seattleDay(now)}
            holiday={holiday}
          />
          <p className="rinks-panels__told">Pacific time, December 2026</p>
        </div>
      )}
      {open === "hockey" && (
        <Hockey
          id={id}
          selected={topic}
          select={onTopic}
          packed={packed}
          setPacked={setPacked}
        />
      )}
      {open === "details" && (
        <div className="rinks-panels">
          <ul className="rinks-panels__rows">
            {travel[id][mode].map(([title, text, ...links]) => (
              <li key={title} className="rinks-panels__stop">
                <RinkSign name={factSign(title)} />
                <div>
                  <b>{title}</b>
                  <p>{text}</p>
                  <Links items={links} />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(open === "photo" || open === "ice") && (
        <figure className="rinks-panels__shot">
          <img
            src={media(open === "ice" ? "rink-1.webp" : survey.photo)}
            alt={open === "ice" ? "Rink 1 seen from the bleachers" : survey.alt}
          />
          <figcaption>
            {open === "ice" ? "Rink 1 · Starbucks" : survey.landmark}
            {id === "iceplex" && <PhotoCredit index={open === "ice" ? 1 : 0} />}
          </figcaption>
        </figure>
      )}
      {open === "sources" && <Sources id={id} survey={survey} />}
    </Task>
  );
}
