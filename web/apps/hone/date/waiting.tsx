import { REVIEWS } from "../../../../src/copy";
import { PageBack } from "../../../shell/back";
import type { Visit } from "../data";
import { FilmStyles } from "../film/styles";
import { Head } from "../one/head";
import { Rink } from "../review/band";
import frame from "../review/frame.css?url";
import css from "./date.css?url";

/** The page of one date before anything is read, at its own size. */
export function DateWaiting({
  visit,
  onBack,
}: {
  visit: Pick<Visit, "half">;
  onBack: () => void;
}) {
  return (
    <div className="hone-date" aria-busy="true">
      <FilmStyles href={frame} />
      <FilmStyles href={css} />
      <PageBack onBack={onBack} />
      <div className="hone-date__head">
        <Head
          id="hone-date"
          title={REVIEWS}
          name={REVIEWS}
          tone={visit.half ? "todo" : "happened"}
          waiting
          end={<span className="hone-date__wait" data-of="day" />}
        >
          <div className="hone-date__reel">
            <div className="hone-date__blank" data-waits>
              <Rink waiting />
            </div>
          </div>
          <div className="hone-date__poster">
            <span className="hone-date__wait" data-of="poster" />
          </div>
          <span className="hone-date__wait" data-of="bar" />
          <span className="hone-date__wait" data-of="words" />
          <span className="hone-date__wait" data-of="go" />
        </Head>
      </div>
      <div className="hone-date__aside" />
    </div>
  );
}
