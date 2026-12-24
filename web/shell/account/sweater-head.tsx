import { Palette } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { move, SweaterNumber } from "../../../packages/ui/src";
import { type SweaterColors, sweaterKit } from "../../../packages/ui/src/ice";
import { contrastingInk, mix } from "../../../packages/ui/src/palette";
import { AccountTheme, useRoom } from "./context";

/** Without a team there is nobody's color: dark cloth with the app's own line. */
const PLAIN = {
  "--cloth": "#1b2023",
  "--yoke": "#000000",
  "--pipe": "var(--accent)",
  "--two": "#59656b",
  "--ink": "#fff",
  "--top": "#fff",
  "--patch": "#2c3438",
};

export function kitStyle(colors: Partial<SweaterColors>): CSSProperties {
  const { primary, secondary = primary } = colors;
  if (!primary || !secondary) return PLAIN as CSSProperties;
  const kit = sweaterKit({ primary, secondary });
  return {
    "--cloth": kit.body,
    "--yoke": kit.yoke,
    "--pipe": kit.stripe,
    "--two": kit.line,
    "--ink": contrastingInk(kit.body),
    "--top": contrastingInk(kit.yoke),
    "--patch": mix(kit.body, kit.yoke, 0.5),
  } as CSSProperties;
}

/** What the panel's own buttons stand on. */
export const yokeOf = ({
  primary,
  secondary = primary,
}: Partial<SweaterColors>) =>
  primary && secondary
    ? sweaterKit({ primary, secondary }).yoke
    : PLAIN["--yoke"];

function Cloth() {
  const mesh = useId();
  return (
    <span className="shell-account__cloth" aria-hidden="true">
      <svg className="shell-account__mesh" focusable="false" aria-hidden="true">
        <defs>
          <pattern id={mesh} width="9" height="9" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.25" />
            <circle cx="6.5" cy="6.5" r="1.25" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${mesh})`} />
      </svg>
      <svg
        className="shell-account__yoke"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        focusable="false"
        aria-hidden="true"
      >
        <path
          className="shell-account__yoke-cloth"
          d="M0 0H100V46Q46 88 0 96Z"
        />
        <path
          className="shell-account__pipe"
          d="M100 46Q46 88 0 96"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span className="shell-account__hem">
        <i />
        <i />
      </span>
    </span>
  );
}

/** The place of a number nobody has given out yet. */
function NoNumber({ name }: { name?: string }) {
  return (
    <span className="shell-account__blank">
      {name && <b>{name}</b>}
      <svg viewBox="-2 -2 198 150" focusable="false" aria-hidden="true">
        {[0, 104].map((x) => (
          <path
            key={x}
            transform={`translate(${x})`}
            d="M18 0H72L90 18V128L72 146H18L0 128V18Z"
          />
        ))}
      </svg>
    </span>
  );
}

/** The person's own sweater. It changes with the club and the team. */
export function SweaterHead({
  number,
  name,
  colors,
  sweater,
  children,
}: {
  number?: string | null;
  name?: string;
  colors: Partial<SweaterColors>;
  /** Another one of these is another sweater. */
  sweater: string;
  children?: ReactNode;
}) {
  const theme = useContext(AccountTheme);
  const { view, open } = useRoom();
  const digits = useRef<HTMLDivElement>(null);
  const cloth = useRef<HTMLDivElement>(null);
  const worn = useRef(sweater);
  useLayoutEffect(() => {
    if (worn.current === sweater) return;
    worn.current = sweater;
    if (cloth.current)
      move(cloth.current, { opacity: 1 }, { from: { opacity: 0.35 }, ms: 320 });
    if (digits.current)
      move(
        digits.current,
        { transform: "translateY(0)", opacity: 1 },
        { from: { transform: "translateY(-46px)", opacity: 0 }, ms: 320 },
      );
  }, [sweater]);
  const look = theme?.choice;
  const seen = useRef(look);
  useLayoutEffect(() => {
    if (seen.current === look) return;
    seen.current = look;
    // The stripes of the hem are sewn on from the left.
    cloth.current
      ?.querySelectorAll<HTMLElement>(".shell-account__hem i")
      .forEach((stripe, i) => {
        move(
          stripe,
          { translate: "0 0" },
          { from: { translate: "-100% 0" }, ms: 320 + i * 40 },
        );
      });
  }, [look]);
  const last = name?.trim().split(/\s+/).at(-1);
  const { primary = "#1b2023", secondary = "#fff" } = colors;
  const written = /^\d{1,3}$/.test(number?.trim() ?? "");
  return (
    <div className="shell-account__you">
      <div ref={cloth}>
        <Cloth />
      </div>
      {theme && (
        <div className="shell-account__bar">
          <button
            type="button"
            aria-expanded={view === "theme"}
            onClick={() => view !== "theme" && open("theme")}
          >
            <Palette aria-hidden />
            Theme
          </button>
        </div>
      )}
      <div className="shell-account__id">
        <div className="shell-account__number" ref={digits}>
          {written ? (
            <SweaterNumber
              number={number?.trim() ?? ""}
              name={last}
              colors={{ primary, secondary }}
              label={[name, `number ${number}`].filter(Boolean).join(", ")}
            />
          ) : (
            <NoNumber name={last} />
          )}
        </div>
        <div className="shell-account__where">{children}</div>
      </div>
    </div>
  );
}
