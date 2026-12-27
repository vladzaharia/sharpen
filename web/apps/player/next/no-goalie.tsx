import { PlaceSign } from "../../../shell/sign";
import { Styles } from "../../../shell/styles";
import { goalieWords } from "../game/who-words";
import styles from "./no-goalie.css?url";

/** The black line under the strip of a game whose net is still open. */
export function NoGoalie({ maybe }: { maybe?: string | null }) {
  return (
    <>
      <Styles href={styles} />
      <div className="stride-no-goalie" role="status">
        <PlaceSign sign="glyph:goalie-mask" name="" />
        <span>{goalieWords(maybe)}</span>
      </div>
    </>
  );
}
