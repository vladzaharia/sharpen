import { ArrowUpRight, Copy } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  ActionLink,
  Button,
  CheckboxGroup,
  Climb,
  Group,
  IconButton,
  SearchField,
  Segmented,
  toast,
} from "../../packages/ui/src";
import type { RinkGuide, RinkGuideId } from "../../src/core/rink-guides";
import { Task } from "../shell/side";
import { PhotoCredit } from "./credits";
import { atRink } from "./details";
import { facilities } from "./details/facilities";
import type { Detail, GuideLink, TravelMode } from "./details/guide";
import { activities } from "./details/hockey";
import { travel } from "./details/travel";
import { media, type Survey } from "./maps/model";
import { mapDirections, target, travelMode } from "./navigation";
import { placeSign, RinkSign, type SignName } from "./plan/signs";
import { found } from "./search";
import { sources } from "./sources";
import {
  addressLines,
  factSign,
  hoursWord,
  roomNumber,
  tripSign,
} from "./words";

/** What opens over a guide. The rink itself stands beside the plan where there is room. */
export type Panel =
  | "rink"
  | "find"
  | "hours"
  | "hockey"
  | "directions"
  | "details"
  | "photo"
  | "ice"
  | "sources";

const away = (href: string) =>
  href.startsWith("https:")
    ? { target: "_blank", rel: "noopener noreferrer" }
    : {};

function Links({ items }: { items: readonly GuideLink[] }) {
  if (!items.length) return null;
  return (
    <span className="rink-panel__links">
      {items.map(({ label, href }) => (
        <a key={href} href={href} {...away(href)}>
          {label}
        </a>
      ))}
    </span>
  );
}
export function Facts({ items }: { items: readonly Detail[] }) {
  return (
    <ul className="rink-panel__rows">
      {items.map(([title, text, ...links]) => (
        <li key={title} className="rink-panel__fact">
          <b>{title}</b>
          <p>{text}</p>
          <Links items={links} />
        </li>
      ))}
    </ul>
  );
}
/** A row that opens something: a sign, a name and a line under it. */
export function Way({
  sign,
  name,
  fact,
  end,
  href,
  onClick,
}: {
  sign?: SignName;
  name: string;
  fact?: string;
  end?: ReactNode;
  href?: string;
  onClick?: () => void;
}) {
  const inside = (
    <>
      {sign && <RinkSign name={sign} />}
      <span>
        <b>{name}</b>
        {fact && <small>{fact}</small>}
      </span>
      {end}
    </>
  );
  return (
    <li>
      {href ? (
        <a className="rink-panel__way" href={href} {...away(href)}>
          {inside}
        </a>
      ) : (
        <button className="rink-panel__way" type="button" onClick={onClick}>
          {inside}
        </button>
      )}
    </li>
  );
}

export async function copyAddress(guide: RinkGuide) {
  try {
    await navigator.clipboard.writeText(target(guide));
    toast("Address copied");
  } catch {
    toast("Select the address to copy it.", "error");
  }
}

/** Everything about the building. */
export function RinkFacts({
  guide,
  survey,
  arrival,
  onPanel,
  onArrive,
  onScreens,
  onAll,
}: {
  guide: RinkGuide;
  survey: Survey;
  arrival: boolean;
  onPanel: (panel: Panel) => void;
  onArrive: () => void;
  onScreens: () => void;
  onAll: () => void;
}) {
  const facts = facilities[guide.id];
  const [street, town] = addressLines(guide);
  return (
    <div className="rink-panel rink-panel--rink">
      <button
        type="button"
        className="rink-panel__photo"
        aria-label="Open the picture of the entrance"
        onClick={() => onPanel("photo")}
      >
        <img src={media(survey.photo)} alt="" />
      </button>
      <div className="rink-panel__name">
        <Climb>{guide.name}</Climb>
      </div>
      <ul className="rink-panel__rows">
        <li className="rink-panel__address">
          <RinkSign name="pin" />
          <span>
            <b>{street}</b>
            <small>{town}</small>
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
      </ul>
      <div className="rink-panel__ways">
        <Button
          variant={arrival ? "primary" : "secondary"}
          aria-pressed={arrival}
          onClick={onArrive}
        >
          <RinkSign name="car" />
          Getting here
        </Button>
        <ActionLink variant="secondary" href={`tel:${guide.phone}`}>
          <RinkSign name="phone" />
          Call
        </ActionLink>
        <Button onClick={() => onPanel("hours")}>
          <RinkSign name="hours" />
          {hoursWord(guide.id)}
        </Button>
        <Button onClick={() => onPanel("hockey")}>
          <RinkSign name="hockey" />
          Hockey
        </Button>
      </div>
      <Group name="Skates and gear">
        <Facts items={facts.gear} />
      </Group>
      <Group name="At the rink">
        <Facts items={facts.visit} />
      </Group>
      <Group name="Help">
        <Facts items={facts.help} />
      </Group>
      <Group name="Access">
        <Facts items={facts.access} />
      </Group>
      <Group name="More">
        <ul className="rink-panel__rows">
          <Way sign="map" name="All rinks" onClick={onAll} />
          <Way sign="book" name="Sources" onClick={() => onPanel("sources")} />
        </ul>
      </Group>
    </div>
  );
}

function Hockey({
  id,
  selected,
  select,
}: {
  id: RinkGuideId;
  selected?: string;
  select: (kind: string) => void;
}) {
  const [packed, setPacked] = useState<Record<string, string[]>>({});
  const all = activities[id];
  const play = all.find(({ kind }) => kind === selected) ?? all[0];
  return (
    <div className="rink-panel">
      {all.length > 1 && (
        <Segmented
          label="Activity"
          hideLabel
          value={play.kind}
          onValueChange={select}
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
          className="rink-panel__bag"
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

function Find({
  guide,
  survey,
  onPick,
}: {
  guide: RinkGuide;
  survey: Survey;
  onPick: (id: string) => void;
}) {
  const [wanted, want] = useState("");
  const { rooms, places, trips, lost, staff } = found(guide, survey, wanted);
  const first = lost
    ? staff
    : (rooms[0]?.[0] ?? places[0]?.[0] ?? (trips[0] && `@${trips[0][0]}`));
  return (
    <form
      className="rink-panel"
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
      {!wanted.trim() && <p className="rink-panel__told">{survey.rooms}</p>}
      {rooms.length > 0 && (
        <section
          className="rink-panel__rooms"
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
      {lost && (
        <p className="rink-panel__told">Confirm the door with rink staff.</p>
      )}
      {(places.length > 0 || trips.length > 0) && (
        <div className="rink-panel__signs">
          {places.map(([key, place]) => (
            <button type="button" key={key} onClick={() => onPick(key)}>
              <RinkSign name={placeSign(key)} />
              <span>
                <b>{place.name}</b>
                <small>{place.hint}</small>
              </span>
            </button>
          ))}
          {trips.map(([key, trip]) => (
            <button type="button" key={key} onClick={() => onPick(`@${key}`)}>
              <RinkSign name={tripSign(key, travelMode(key))} />
              <span>
                <b>{trip.name}</b>
                <small>{trip.hint}</small>
              </span>
            </button>
          ))}
        </div>
      )}
      {!first && (
        <div className="rink-panel__none">
          <p>No mapped location.</p>
          <Button onClick={() => onPick(staff)}>Find staff</Button>
        </div>
      )}
    </form>
  );
}

function Directions({ guide, mode }: { guide: RinkGuide; mode: TravelMode }) {
  const [street, town] = addressLines(guide);
  return (
    <div className="rink-panel">
      <ul className="rink-panel__rows">
        <li className="rink-panel__address" data-copy>
          <RinkSign name="pin" />
          <span>
            <b>{street}</b>
            <small>{town}</small>
          </span>
          <IconButton label="Copy address" onClick={() => copyAddress(guide)}>
            <Copy aria-hidden="true" />
          </IconButton>
        </li>
      </ul>
      <div className="rink-panel__maps">
        <ActionLink
          variant="primary"
          size="big"
          href={mapDirections(guide, mode, "apple")}
          target="_blank"
          rel="noopener noreferrer"
        >
          Apple Maps
        </ActionLink>
        <ActionLink
          size="big"
          href={mapDirections(guide, mode, "google")}
          target="_blank"
          rel="noopener noreferrer"
        >
          Google Maps
        </ActionLink>
      </div>
    </div>
  );
}

function Sources({ id, survey }: { id: RinkGuideId; survey: Survey }) {
  const open = "https://www.openstreetmap.org/copyright";
  return (
    <div className="rink-panel">
      <p className="rink-panel__told">{survey.evidence}</p>
      {sources[id].map(([name, links]) => (
        <Group key={name} name={name}>
          <ul className="rink-panel__rows">
            {links.map(([text, href]) => (
              <Way key={text} name={text} href={href} />
            ))}
          </ul>
        </Group>
      ))}
      <Group name="Maps and pictures">
        {id === "iceplex" ? (
          <ul className="rink-panel__rows">
            <li className="rink-panel__fact">
              <b>East entrance</b>
              <PhotoCredit index={0} />
            </li>
            <li className="rink-panel__fact">
              <b>Rink 1</b>
              <PhotoCredit index={1} />
            </li>
          </ul>
        ) : (
          <ul className="rink-panel__rows">
            <Way name="© OpenStreetMap contributors" href={open} />
            <Way name="Street data" href={media("streets.json")} />
            <Way
              name="ODbL 1.0"
              href="https://opendatacommons.org/licenses/odbl/1-0/"
            />
            <Way
              name="USDA NAIP, October 2023"
              href="https://imagery.geoplatform.gov/iipp/rest/services/NAIP/NAIP_plus/ImageServer"
            />
          </ul>
        )}
      </Group>
    </div>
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
  onTopic: (topic: string) => void;
  onPick: (id: string) => void;
  onClose: () => void;
  /** The rink itself, where it has no place beside the plan. */
  children: ReactNode;
}) {
  const { id } = guide;
  if (!open) return null;
  const titles: Record<Panel, string> = {
    rink: "The rink",
    find: "Find a place",
    hours: hoursWord(id),
    hockey: "Hockey",
    directions: "Directions",
    details: TITLES[mode],
    photo: "Entrance",
    ice: "Rink 1",
    sources: "Sources",
  };
  return (
    <Task key={open} title={titles[open]} onClose={onClose}>
      {open === "rink" && children}
      {open === "find" && (
        <Find guide={guide} survey={survey} onPick={onPick} />
      )}
      {open === "hours" && (
        <div className="rink-panel">
          <Facts items={facilities[id].hours} />
          <p className="rink-panel__told">Pacific time, December 2026</p>
        </div>
      )}
      {open === "hockey" && (
        <Hockey id={id} selected={topic} select={onTopic} />
      )}
      {open === "directions" && <Directions guide={guide} mode={mode} />}
      {open === "details" && (
        <div className="rink-panel">
          <ul className="rink-panel__rows">
            {travel[id][mode].map(([title, text, ...links]) => (
              <li key={title} className="rink-panel__stop">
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
        <figure className="rink-panel__shot">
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
