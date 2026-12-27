import { Poster } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { Styles } from "../../shell/styles";
import { Art, Foot, ScrubWaits } from "./card";
import type { Look } from "./look";
import styles from "./waits.css?url";

/** The room of a field's big words while they are read: as tall as words of this length. */
export const WordsWait = ({
  lines,
  cap,
  bare,
}: {
  lines: string[];
  cap?: number;
  /** Without the small word above. */
  bare?: boolean;
}) => (
  <div className="parts-waits" aria-hidden="true">
    <Styles href={styles} />
    <Poster lede={bare ? undefined : "\u00a0"} lines={lines} cap={cap} />
  </div>
);

/** The record of a season while it is read: its number and the red line under it. */
export const RecordWaits = () => (
  <div className="calendar-results__kept" aria-hidden="true">
    <WordsWait lines={["0\u200a–\u200a0"]} />
    <div className="calendar-results__margins" data-waiting="" />
  </div>
);

/** The next game while it is read: when, and the plate of the other team. */
export const LeadWaits = () => (
  <div className="player-lead" aria-hidden="true">
    <div className="player-lead__says">
      <WordsWait lines={["00000000", "00:00 00"]} />
    </div>
    <span className="player-lead__plate" {...paintProps("steel")} />
  </div>
);

/** A person's card while it is read: the sweater without a name, over the ice of its games. */
export const CardWaits = ({
  look,
  colors,
}: {
  look: Look;
  colors: Look["dark"];
}) => (
  <div className="stride-season__card" aria-busy="true">
    <div className="stride-season__card-side" data-side>
      <span className="sr-only" role="status">
        Loading
      </span>
      <Art person={{ name: "", numeral: "" }} colors={colors} />
      <Foot look={look}>
        <ScrubWaits sums />
      </Foot>
    </div>
  </div>
);
