import { Play } from "lucide-react";
import { useContext } from "react";
import { Block, Button, Climb, Foot } from "../../../../packages/ui/src";
import { WATCH_REPLAY } from "../../../../src/copy";
import { PaneContext } from "../../../shell/frame";
import { Touches } from "../../../shell/side";
import { StageContext, useTop } from "../../../shell/stage";
import { plusPaint } from "../film";
import { FilmStyles } from "../film/styles";
import { PlusMark } from "../mark";
import { CLIPS } from "../review/band";
import frame from "../review/frame.css?url";
import style from "./clips.css?url";

function Topped() {
  useTop("plus");
  return null;
}

const Lines = ({ title, count }: { title: string; count: number }) => (
  <section aria-hidden>
    <Climb as="h2">{title}</Climb>
    {Array.from({ length: count }, (_, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: empty lines have no names
      <i className="hone-clips__line" key={i} />
    ))}
  </section>
);

/** The page before its clips are read: every part in its place, still without a picture. */
export function ClipsWaiting() {
  const wide = !!useContext(PaneContext)?.pane;
  const staged = !!useContext(StageContext);
  return (
    <>
      <FilmStyles href={frame} />
      <FilmStyles href={style} />
      {staged && <Topped />}
      <Block
        id="clips"
        paint={plusPaint}
        shut={{ sign: <PlusMark label="Hone+" tag />, name: CLIPS.title }}
      >
        <p className="sr-only" role="status">
          Loading {CLIPS.title}
        </p>
        <div className="hone-clips__film hone-clips__blank" aria-hidden />
        <div className="hone-clips__bar" aria-hidden />
        <ol className="hone-clips__cuts" data-count={6} aria-hidden>
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <li key={n}>
              <i />
            </li>
          ))}
        </ol>
        <div className="hone-clips__say" aria-hidden>
          <p className="hone-clips__said">&nbsp;</p>
          <i className="hone-clips__words" />
        </div>
        <Foot>
          <Button
            variant="primary"
            size="big"
            className="hone-clips__watch"
            disabled
          >
            <Play aria-hidden />
            {WATCH_REPLAY}
          </Button>
        </Foot>
      </Block>
      {wide && (
        <Touches of={CLIPS.id} title={CLIPS.title} paint="plus" beside>
          <div className="hone-frame__side hone-clips__side">
            <div className="hone-home__ice" />
            <Lines title="Your night" count={2} />
            <Lines title="Clips" count={5} />
          </div>
        </Touches>
      )}
    </>
  );
}
