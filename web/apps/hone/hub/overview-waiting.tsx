import { Route } from "lucide-react";
import { NEXT_STEP } from "../../../../src/copy";
import { useMedia } from "../../../shell/standing";
import { FilmStyles } from "../film/styles";
import { Head } from "../one/head";
import { Rink } from "../review/band";
import frame from "../review/frame.css?url";
import css from "./overview.css?url";

/** The name of the page in the menu; it heads the page for a screen reader. */
export const OVERVIEW = "Overview";
export const NEXT_PRACTICE = "Next practice";

/** Beside the drill it carries the right end of the header. */
export const useAside = () =>
  useMedia("(min-width: 75em)") ? { "data-head": "ground" } : {};

/** The Overview before anything is read, at its own size. */
export function OverviewWaiting({ staff }: { staff: boolean }) {
  return (
    <div className="hone-home hone-overview" aria-busy="true">
      <FilmStyles href={frame} />
      <FilmStyles href={css} />
      <div className="hone-overview__field">
        <Head
          id="hone-hub"
          title={OVERVIEW}
          name={staff ? NEXT_PRACTICE : NEXT_STEP}
          sign={staff && <Route aria-hidden />}
          tone={staff ? "training" : "todo"}
          waiting
          end={<span className="hone-overview__wait" data-of="end" />}
          bar={!staff && <span className="hone-overview__wait" data-of="bar" />}
        >
          <div className="hone-overview__body">
            <div className="hone-overview__reel" data-waits>
              <Rink waiting />
            </div>
            <span className="hone-overview__wait" data-of="poster" />
            <span className="hone-overview__wait" data-of="words" />
          </div>
          <span className="hone-overview__wait" data-of="go" />
        </Head>
      </div>
      <aside className="hone-overview__aside" {...useAside()}>
        <section>
          <h2 className="hone-overview__h">New</h2>
        </section>
      </aside>
    </div>
  );
}
