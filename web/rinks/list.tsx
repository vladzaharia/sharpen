import type { ReactNode } from "react";
import { Button, SearchField } from "../../packages/ui/src";
import {
  publicRinkPath,
  RINK_GUIDES,
  type RinkGuide,
  type RinkGuideId,
} from "../../src/core/rink-guides";
import { publicUrl } from "../../src/hosts";
import { SCENE_ART } from "../../src/scene-art";
import { Styles } from "../shell/styles";
import styles from "./all.css?url";
import { PhotoCredit } from "./credits";
import { media } from "./maps/model";
import { surveys } from "./maps/surveys";
import type { Reader } from "./reader";
import { foundRinks, rinkCount, shortAddress } from "./words";

// A search has no score, so the net stands without its board.
const net = SCENE_ART.missing.replace(
  /<g data-p="board"[\s\S]*?(?=<g data-p="net")/,
  "",
);

function Row({
  guide,
  reader,
  near,
  onNear,
  onOpen,
  hrefOf = (id) => publicUrl(publicRinkPath(id), location.origin),
}: {
  guide: RinkGuide;
  reader?: Reader;
  near: boolean;
  onNear: (id: RinkGuideId | null) => void;
  onOpen?: (id: RinkGuideId) => void;
  hrefOf?: (id: RinkGuideId) => string;
}) {
  const { id } = guide;
  const fact = reader?.facts[id];
  return (
    <li>
      <a
        className="rinks-all__row"
        data-near={near || undefined}
        href={hrefOf(id)}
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
        <span className="rinks-all__shot">
          <img src={media(surveys[id].photo)} alt="" loading="lazy" />
        </span>
        <span>
          <b>{guide.name}</b>
          <small>{shortAddress(guide)}</small>
        </span>
        {fact ? (
          <span className="rinks-all__fact" data-own={fact.own || undefined}>
            <strong>{fact.text}</strong>
            <em>{fact.what}</em>
          </span>
        ) : (
          !reader?.reading &&
          guide.sheets.length > 1 && <em>{rinkCount(guide)}</em>
        )}
      </a>
    </li>
  );
}

/** The rinks by name, with a search that the page may share with its map. */
export function RinkList({
  wanted,
  want,
  near = null,
  onNear = () => {},
  reader,
  hrefOf,
  onOpen,
  children,
}: {
  wanted: string;
  want: (wanted: string) => void;
  near?: RinkGuideId | null;
  onNear?: (id: RinkGuideId | null) => void;
  /** What each row says to them, and which rinks come first. */
  reader?: Reader;
  hrefOf?: (id: RinkGuideId) => string;
  /** Opens a rink here. Without it a row leads to the rink's own page. */
  onOpen?: (id: RinkGuideId) => void;
  children?: ReactNode;
}) {
  const found = foundRinks(RINK_GUIDES, wanted);
  const first = reader?.first ?? [];
  const rinks = [
    ...first.flatMap((id) => found.filter((guide) => guide.id === id)),
    ...found.filter(({ id }) => !first.includes(id)),
  ];
  return (
    <>
      <Styles href={styles} />
      <search
        className="rinks-all__list"
        data-asked={wanted ? "" : undefined}
        onFocus={({ target, currentTarget }) => {
          // Below its map the answers would lie out of sight.
          if (
            target instanceof HTMLInputElement &&
            matchMedia("(max-width: 68.74em)").matches
          )
            currentTarget.scrollIntoView();
        }}
      >
        <SearchField
          label="Find a rink"
          hideLabel
          placeholder="Find a rink"
          value={wanted}
          onChange={(event) => want(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !wanted || !rinks.length) return;
            event.preventDefault();
            event.currentTarget
              .closest("search")
              ?.querySelector<HTMLAnchorElement>("li a")
              ?.click();
          }}
        />
        <p className="sr-only" role="status">
          {!wanted
            ? ""
            : rinks.length === 1
              ? "1 rink"
              : rinks.length
                ? `${rinks.length} rinks`
                : "No rinks found"}
        </p>
        {rinks.length ? (
          <ul aria-label="Rinks">
            {rinks.map((guide) => (
              <Row
                key={guide.id}
                guide={guide}
                reader={reader}
                hrefOf={hrefOf}
                near={near === guide.id}
                onNear={onNear}
                onOpen={onOpen}
              />
            ))}
          </ul>
        ) : (
          <div className="rinks-all__none">
            <p>No rinks found</p>
            <Button onClick={() => want("")}>Clear search</Button>
            <div
              className="rinks-all__scene"
              // biome-ignore lint/security/noDangerouslySetInnerHtml: the still picture, fixed in this repository
              dangerouslySetInnerHTML={{ __html: net }}
            />
          </div>
        )}
        {rinks.some(({ id }) => id === "iceplex") && (
          <p className="rinks-all__photo">
            Iceplex photo: <PhotoCredit index={0} />
          </p>
        )}
        {children}
      </search>
    </>
  );
}
