import type { ReactNode } from "react";
import { Button, SearchField } from "../../packages/ui/src";
import {
  publicRinkPath,
  RINK_GUIDES,
  type RinkGuide,
  type RinkGuideId,
} from "../../src/core/rink-guides";
import { publicUrl } from "../../src/hosts";
import { Styles } from "../shell/styles";
import styles from "./all.css?url";
import { PhotoCredit } from "./credits";
import { media } from "./maps/model";
import { surveys } from "./maps/surveys";
import { foundRinks, shortAddress } from "./words";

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
        className="rinks-all__row"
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
        <span className="rinks-all__shot">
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

/** The rinks by name, with a search that the page may share with its map. */
export function RinkList({
  wanted,
  want,
  near = null,
  onNear = () => {},
  facts,
  onOpen,
  children,
}: {
  wanted: string;
  want: (wanted: string) => void;
  near?: RinkGuideId | null;
  onNear?: (id: RinkGuideId | null) => void;
  /** What the row of a rink says: "Tonight". */
  facts?: Partial<Record<RinkGuideId, string>>;
  /** Opens a rink here. Without it a row leads to the rink's own page. */
  onOpen?: (id: RinkGuideId) => void;
  children?: ReactNode;
}) {
  const rinks = foundRinks(RINK_GUIDES, wanted);
  return (
    <>
      <Styles href={styles} />
      <search className="rinks-all__list">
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
                fact={facts?.[guide.id]}
                near={near === guide.id}
                onNear={onNear}
                onOpen={onOpen}
              />
            ))}
          </ul>
        ) : (
          <div className="rinks-all__none">
            <p>No rinks found.</p>
            <Button onClick={() => want("")}>Clear search</Button>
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
