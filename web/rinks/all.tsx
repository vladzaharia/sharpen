import { type ReactElement, type ReactNode, useState } from "react";
import {
  Block,
  Button,
  Clock,
  Poster,
  SearchField,
  Stack,
} from "../../packages/ui/src";
import type { Paint } from "../../packages/ui/src/paint";
import {
  publicRinkPath,
  RINK_GUIDES,
  type RinkGuide,
  type RinkGuideId,
  rinkGuide,
} from "../../src/core/rink-guides";
import { publicUrl } from "../../src/hosts";
import { useFrame } from "../shell/frame";
import { Touches } from "../shell/side";
import { Styles } from "../shell/styles";
import styles from "./all.css?url";
import guideStyles from "./guide.css?url";
import { media, pinLabel } from "./maps/model";
import { surveys } from "./maps/surveys";
import { Plan, type Scene } from "./plan";
import { RinkSign } from "./plan/signs";
import { foundRinks, REGION, rinkWords, shortAddress } from "./words";

/** The next game, when it is at one of these rinks. */
export type Tonight = {
  rink: RinkGuideId;
  when: string;
  paint?: Paint;
  crest?: ReactElement;
  time?: { time: string; suffix?: "AM" | "PM"; dateTime?: string };
  /** What its row says: "Tonight". */
  fact: string;
};

function Row({
  guide,
  fact,
  near,
  onNear,
  onOpen,
}: {
  guide: RinkGuide;
  fact?: string;
  near: boolean;
  onNear: (id: RinkGuideId | null) => void;
  onOpen?: (id: RinkGuideId) => void;
}) {
  const { id } = guide;
  return (
    <li>
      <a
        className="rink-all__row"
        data-near={near || undefined}
        href={publicUrl(publicRinkPath(id), location.origin)}
        onPointerEnter={() => onNear(id)}
        onPointerLeave={() => onNear(null)}
        onFocus={() => onNear(id)}
        onBlur={() => onNear(null)}
        onClick={(event) => {
          if (!onOpen || event.metaKey || event.ctrlKey || event.shiftKey)
            return;
          event.preventDefault();
          onOpen(id);
        }}
      >
        <span className="rink-all__shot">
          <img src={media(surveys[id].photo)} alt="" loading="lazy" />
        </span>
        <span>
          <b>{guide.name}</b>
          <small>{shortAddress(guide)}</small>
        </span>
        {fact ? (
          <strong>{fact}</strong>
        ) : (
          guide.sheets.length > 1 && <em>{guide.sheets.length} rinks</em>
        )}
      </a>
    </li>
  );
}

/** Every rink, on the map and in a list. */
export function AllRinks({
  tonight,
  over,
  onOpen,
  foot,
}: {
  tonight?: Tonight;
  over?: boolean;
  /** Opens a rink here. Without it a row leads to the rink's own page. */
  onOpen?: (id: RinkGuideId) => void;
  /** Under the list, where there is no app around it. */
  foot?: ReactNode;
}) {
  const wide = useFrame().pane !== null;
  const [wanted, want] = useState("");
  const [near, setNear] = useState<RinkGuideId | null>(null);
  const [full, setFull] = useState(false);
  const rinks = foundRinks(RINK_GUIDES, wanted);
  const go = (id: string) =>
    onOpen
      ? onOpen(id as RinkGuideId)
      : location.assign(
          publicUrl(publicRinkPath(id as RinkGuideId), location.origin),
        );
  const scene: Scene = {
    kind: "region",
    rink: "seattle",
    drawing: REGION,
    say: (pin) => pinLabel(surveys.iceplex, pin),
    pick: tonight?.rink,
  };
  const list = (
    <search className="rink-all__list">
      <SearchField
        label="Search rinks"
        hideLabel
        placeholder="Search rinks"
        value={wanted}
        onChange={(event) => want(event.target.value)}
      />
      {rinks.length ? (
        <ul aria-label="Rinks">
          {rinks.map((guide) => (
            <Row
              key={guide.id}
              guide={guide}
              fact={tonight?.rink === guide.id ? tonight.fact : undefined}
              near={near === guide.id}
              onNear={setNear}
              onOpen={onOpen}
            />
          ))}
        </ul>
      ) : (
        <div className="rink-all__none">
          <p>No rinks found.</p>
          <Button onClick={() => want("")}>Clear search</Button>
        </div>
      )}
      <a
        className="rink-all__credit"
        href="https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.2025.html"
        target="_blank"
        rel="noopener noreferrer"
      >
        Map: U.S. Census Bureau, TIGER/Line 2025
      </a>
    </search>
  );
  return (
    <div
      className={
        over ? "rink-guide rink-all rink-guide--over" : "rink-guide rink-all"
      }
      data-view="region"
      data-full={full || undefined}
    >
      <Styles href={guideStyles} />
      <Styles href={styles} />
      <h1 className="sr-only">All rinks</h1>
      <section className="rink-guide__plan" aria-label="Map">
        <Plan
          scene={scene}
          near={near}
          only={wanted.trim() ? rinks.map(({ id }) => id) : undefined}
          full={full}
          onFull={setFull}
          onPick={go}
        />
      </section>
      {tonight ? (
        <div className="rink-guide__blocks">
          <Stack label="Next game" open="tonight" onOpen={() => {}}>
            <Block
              id="tonight"
              paint={tonight.paint ?? "accent"}
              pinned
              shut={{
                sign: tonight.crest ?? <RinkSign name="pin" />,
                name: tonight.when,
                fact: tonight.time && <Clock {...tonight.time} />,
              }}
            >
              <div className="rink-guide__goto">
                <Poster
                  lines={rinkWords(rinkGuide(tonight.rink).id).poster}
                  cap={0.13}
                  width={0.5}
                />
                <Button
                  variant="ink"
                  size="big"
                  onClick={() => go(tonight.rink)}
                >
                  Show inside
                </Button>
              </div>
            </Block>
          </Stack>
        </div>
      ) : (
        <div className="rink-guide__blocks">
          <Stack label="Rinks" open="all" onOpen={() => {}}>
            <Block
              id="all"
              paint="accent"
              pinned
              shut={{
                sign: <RinkSign name="pin" />,
                name: "Everett to Kent",
              }}
            >
              <Poster lines={["Seattle rinks"]} />
            </Block>
          </Stack>
        </div>
      )}
      {wide ? (
        <Touches of="rinks" title="All rinks">
          {list}
          {foot}
        </Touches>
      ) : (
        <div className="rink-all__page">
          {list}
          {foot}
        </div>
      )}
    </div>
  );
}
