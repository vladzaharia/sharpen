import { REVIEWS } from "../../../../src/copy";
import { PageBack } from "../../../shell/back";
import type { Visit } from "../data";
import dates from "../date/date.css?url";
import { DateWaiting } from "../date/waiting";
import { FilmStyles } from "../film/styles";
import { Head } from "../one/head";
import frame from "../review/frame.css?url";
import css from "./players.css?url";

const ROWS = ["a", "b", "c", "d", "e", "f"];

/** The players before anything is read, at the size of the page. */
export function PlayersWaiting({
  visit,
  onBack,
}: {
  visit: Visit;
  onBack: () => void;
}) {
  if (visit.player) return <DateWaiting visit={visit} onBack={onBack} />;
  return (
    <div className="hone-date hone-players" aria-busy="true">
      <FilmStyles href={frame} />
      <FilmStyles href={dates} />
      <FilmStyles href={css} />
      <PageBack onBack={onBack} />
      <div className="hone-date__head">
        <Head
          id="hone.reviews"
          title={REVIEWS}
          tone="happened"
          end={<span className="hone-date__wait" data-of="day" />}
          bar={<span className="hone-date__wait" data-of="bar" />}
        >
          <ul className="hone-players__list" aria-hidden="true">
            {ROWS.map((row) => (
              <li className="hone-players__wait" key={row}>
                <span className="hone-date__wait" />
                <span className="hone-date__wait" />
              </li>
            ))}
          </ul>
        </Head>
      </div>
      <div className="hone-date__aside" />
    </div>
  );
}
