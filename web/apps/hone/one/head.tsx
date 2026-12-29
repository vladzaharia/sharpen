import { ArrowLeft } from "lucide-react";
import { type ReactNode, useContext } from "react";
import { type Paint, paintProps } from "../../../../packages/ui/src/paint";
import { useArrival } from "../../../shell/place";
import { StageContext, useTop } from "../../../shell/stage";
import { FilmStyles } from "../film/styles";
import { PlusMark } from "../mark";
import { paintOf } from "../prep-paint";
import css from "./head.css?url";

/** What a page is about decides its field, and a mistake turns it red: what was, what to do about it, whom
 * the team meets next, and training in the app's own color. */
export type Tone = "happened" | "todo" | "opponent" | "training" | "mistake";
export const paintOfTone = (tone: Tone, color?: string): Paint =>
  tone === "opponent"
    ? paintOf(color)
    : tone === "happened"
      ? "steel"
      : tone === "todo"
        ? "plus"
        : tone === "mistake"
          ? "danger"
          : "accent";

type Page = { id: string; title: string };

/** The shell learns the page's name and the color under its header. */
function Told({ id, title, paint }: Page & { paint: Paint }) {
  useTop(paint);
  const heading = useArrival(id, title);
  return (
    <h1 className="sr-only" data-spoken ref={heading}>
      {title}
    </h1>
  );
}

function Topped({ paint }: { paint: Paint }) {
  useTop(paint);
  return null;
}

/** The field a page begins with. Its first line names it on the left and holds
 * the choice on the right; the line climbs with the ice. */
export function Head({
  id,
  title,
  name = title,
  tone,
  color,
  sign,
  back,
  end,
  under,
  bar,
  waiting,
  children,
}: Page & {
  /** Stands in the line in place of the title: a choice of habits. */
  name?: ReactNode;
  tone: Tone;
  /** The opponent's own color. */
  color?: string;
  /** In place of the sign of Hone+. */
  sign?: ReactNode;
  back?: { label: string; press(): void };
  /** A `Choice`, or one fact. */
  end?: ReactNode;
  /** A second line: the crest and when they meet. */
  under?: ReactNode;
  /** The `Slab` that changes the page. */
  bar?: ReactNode;
  /** Still on its way: it is named once it stands. */
  waiting?: boolean;
  children?: ReactNode;
}) {
  const staged = !!useContext(StageContext);
  const paint = paintOfTone(tone, color);
  return (
    <section className="hone-head" aria-busy={waiting || undefined}>
      <FilmStyles href={css} />
      {!staged ? (
        <h1 className="sr-only">{title}</h1>
      ) : waiting ? (
        <Topped paint={paint} />
      ) : (
        <Told id={id} title={title} paint={paint} />
      )}
      {/* A special theme dresses the app's own color, and the bar over it. */}
      <div
        className="hone-head__field"
        {...paintProps(paint)}
        data-dress={paint === "accent" ? "flush" : undefined}
      >
        <div className="hone-head__line">
          <div className="hone-head__name">
            {back ? (
              <button
                type="button"
                className="hone-head__back"
                aria-label={back.label}
                onClick={back.press}
              >
                <ArrowLeft aria-hidden />
              </button>
            ) : sign ? (
              <span className="hone-head__sign">{sign}</span>
            ) : (
              <span className="hone-head__tag" data-plus-tag="">
                <PlusMark label="Hone+" />
              </span>
            )}
            {typeof name === "string" ? (
              <span aria-hidden={name === title || undefined}>{name}</span>
            ) : (
              name
            )}
          </div>
          {end && <div className="hone-head__end">{end}</div>}
        </div>
        {under && <div className="hone-head__under">{under}</div>}
        {bar && <div className="hone-head__bar">{bar}</div>}
        {children && <div className="hone-head__body">{children}</div>}
      </div>
    </section>
  );
}
