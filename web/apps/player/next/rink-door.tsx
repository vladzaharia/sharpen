import { gameSheet } from "../../../../src/core/rink-guides";
import { useRinkBrowser } from "../../../rinks/browse";
import { media } from "../../../rinks/maps/model";
import { surveys } from "../../../rinks/maps/surveys";
import { eventVenue, type Place } from "../../../rinks/place";
import { Styles } from "../../../shell/styles";
import styles from "./rink-door.css?url";

/** The rink's entrance, opening its guide. A rink with no guide shows nothing.
 * Loaded on demand: the surveys behind it are large. */
export default function RinkDoor(place: Place) {
  const browser = useRinkBrowser();
  const guide = eventVenue(place);
  if (!guide) return null;
  return (
    <>
      <Styles href={styles} />
      <button
        type="button"
        aria-haspopup="dialog"
        className="stride-rink-door"
        onClick={() =>
          browser.show(guide.id, gameSheet(guide, place.rink, place.surface))
        }
      >
        <span>
          <img src={media(surveys[guide.id].photo)} alt="" />
        </span>
        <b>Find your way at {guide.name}</b>
      </button>
    </>
  );
}
