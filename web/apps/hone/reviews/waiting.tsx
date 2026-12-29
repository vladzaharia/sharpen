import { ALL_DATES, REVIEWS } from "../../../../src/copy";
import { PageBack } from "../../../shell/back";
import type { Visit } from "../data";
import date from "../date/date.css?url";
import { FilmStyles } from "../film/styles";
import { Head } from "../one/head";
import frame from "../review/frame.css?url";
import css from "./reviews.css?url";

/** The place before anything is read, at its own size. */
export function ReviewsWaiting({
  visit,
  staff,
  onBack,
}: {
  visit: Pick<Visit, "half">;
  staff: boolean;
  onBack: () => void;
}) {
  return (
    <div className="hone-date hone-reviews" aria-busy="true">
      <FilmStyles href={frame} />
      <FilmStyles href={date} />
      <FilmStyles href={css} />
      <PageBack onBack={onBack} />
      <div className="hone-date__head">
        <Head
          id="hone-reviews"
          title={REVIEWS}
          name={REVIEWS}
          tone={visit.half ? "todo" : "happened"}
          waiting
          end={<b className="hone-reviews__all">{ALL_DATES}</b>}
          {...{
            [staff ? "bar" : "under"]: (
              <span className="hone-date__wait" data-of="bar" />
            ),
          }}
        >
          <div className="hone-date__poster">
            <span className="hone-date__wait" data-of="poster" />
          </div>
          <div className="hone-reviews__habit">
            <span className="hone-date__wait" data-of="day" />
          </div>
          <span className="hone-date__wait" data-of="bar" />
          {visit.half ? (
            <div className="hone-reviews__reel" data-waits />
          ) : (
            <div className="hone-reviews__waits" />
          )}
        </Head>
      </div>
      <div className="hone-date__aside" />
    </div>
  );
}
