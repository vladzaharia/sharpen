import { type CSSProperties, useId, useState } from "react";
import type { CrestTeam } from "./crest.js";
import { type SweaterColors, type SweaterKit, sweaterKit } from "./ice.js";

/** The block numerals of the sweaters, 90 by 146. A 1 is 80 wide. */
const cuts = [
  "M19 0H71L90 20V126L71 146H19L0 126V20ZM35 28L31 32V114L35 118H55L59 114V32L55 28Z",
  "M1 22L28 0H59V122H79V146H4V122H25V36L1 51Z",
  "M18 0H72L90 18V68L31 105V118H61V107H90V146H0V88L59 53V32L55 28H35L31 32V48H0V18Z",
  "M18 0H72L90 18V59L76 73L90 87V128L72 146H18L0 128V104H31V114L35 118H55L59 114V92L54 87H31V59H54L59 54V32L55 28H35L31 32V42H0V18Z",
  "M39 0H76V82H90V111H76V146H45V111H0V84ZM45 43 26 82H45Z",
  "M0 0H90V28H31V54L38 49H72L90 67V128L72 146H18L0 128V104H31V114L35 118H55L59 114V81L55 77H35L31 81V88H0Z",
  "M19 0H71L90 20V46H59V32L55 28H35L31 32V63L38 57H72L90 75V126L71 146H19L0 126V20ZM35 84L31 88V114L35 118H55L59 114V88L55 84Z",
  "M0 0H90V29L47 146H13L58 28H31V44H0Z",
  "M18 0H72L90 18V57L76 72L90 87V128L72 146H18L0 128V87L14 72L0 57V18ZM35 26 31 30V54L35 58H55L59 54V30L55 26ZM35 86 31 90V116L35 120H55L59 116V90L55 86Z",
  "M19 0H71L90 20V126L71 146H19L0 126V100H31V114L35 118H55L59 114V81L52 87H18L0 69V20ZM35 27L31 31V57L35 61H55L59 57V31L55 27Z",
];
const SPACE = 14;

/** Numerals side by side, from 0. Anything but one to three digits is null. */
function numerals(number: string | null | undefined) {
  const digits = number?.trim() ?? "";
  if (!/^\d{1,3}$/.test(digits)) return null;
  let x = 0;
  const glyphs = Array.from(digits, (digit, index) => {
    const glyph = { key: `${index}-${digit}`, x, d: cuts[Number(digit)] };
    x += (digit === "1" ? 80 : 90) + SPACE;
    return glyph;
  });
  return { glyphs, width: x - SPACE };
}

const SHIRT =
  "M75 17Q100 23 125 17L146 25Q144 52 148 76 153 120 154 184 100 197 46 184 47 120 52 76 56 52 54 25Z";
const SLEEVE = "M144 24Q160 28 165 45L190 143 165 151 146 82Z";
const letters = { C: "Captain", A: "Alternate" } as const;

export type SweaterProps = {
  /** Without one, or with letters, the back says what there is. */
  number?: string | null;
  /** Plain dark cloth without them. */
  colors?: SweaterColors;
  side?: "back" | "front";
  /** On the shoulders of the back. */
  name?: string;
  /** On the chest. */
  letter?: keyof typeof letters;
  /** On the chest: the logo, or else the initials. */
  crest?: CrestTeam;
  /** Names the drawing. Leave it out beside words that say the same. */
  label?: string;
  className?: string;
};

/** Everything but what is written on it. A line draws it once for all. */
export function Cloth({ kit, front }: { kit: SweaterKit; front?: boolean }) {
  const id = useId();
  const shirt = `${id}shirt`;
  const arm = `${id}sleeve`;
  const sleeve = (
    <g id={`${arm}s`}>
      <path d={SLEEVE} fill={kit.body} />
      <g clipPath={`url(#${arm})`}>
        <path
          d="M136 10H180V54L146 62ZM160 145 196 135.5 200 150 164 158Z"
          fill={kit.yoke}
        />
        <path
          d="M140 66 178 56 179 61 141 71ZM148 100 190 89 191.5 95 149.5 106ZM156 129 198 118 199.5 124 157.5 135Z"
          fill={kit.line}
        />
        <path d="M151 110 193 99 197 114 155 125Z" fill={kit.stripe} />
        <path d="M144 60 166 151 158 158 140 84Z" opacity=".22" />
      </g>
      <path d={SLEEVE} className="ui-sweater__seam" />
    </g>
  );
  return (
    <>
      <clipPath id={shirt}>
        <path d={SHIRT} />
      </clipPath>
      <clipPath id={arm}>
        <path d={SLEEVE} />
      </clipPath>
      {sleeve}
      <use href={`#${arm}s`} transform="translate(200 0) scale(-1 1)" />
      <path d={SHIRT} fill={kit.body} />
      <g clipPath={`url(#${shirt})`}>
        <g transform={front ? undefined : "translate(0 -11)"}>
          <path d="M40 0H160V43Q130 52 100 52 70 52 40 43Z" fill={kit.yoke} />
          <path
            d="M40 43Q70 52 100 52T160 43V47.5Q130 56.5 100 56.5T40 47.5Z"
            fill={kit.line}
          />
        </g>
        <path
          d="M40 154.5Q100 168.5 160 154.5V167Q100 181 40 167Z"
          fill={kit.stripe}
        />
        <path
          d="M40 146Q100 160 160 146V151Q100 165 40 151ZM40 170.5Q100 184.5 160 170.5V175.5Q100 189.5 40 175.5Z"
          fill={kit.line}
        />
        <path d="M146 40Q137 96 146 150L140 200H170V40Z" opacity=".2" />
        <path d="M52 70Q60 120 55 188H40V70Z" opacity=".1" />
      </g>
      <path d={SHIRT} className="ui-sweater__seam" />
    </>
  );
}

/** The collar, the name and the number. */
function Back({
  number,
  name,
  kit,
}: Pick<SweaterProps, "number" | "name"> & { kit: SweaterKit }) {
  const written = (name ?? "").trim().toUpperCase();
  const digits = numerals(number);
  const tall = written ? 66 : 74;
  // Three digits are set as wide as the back allows.
  const scale = Math.min(tall / 146, 86 / (digits?.width ?? 1));
  const top = (written ? 74 : 62) + (tall - 146 * scale) / 2;
  const other = digits ? "" : (number ?? "").trim().slice(0, 3).toUpperCase();
  return (
    <>
      <path
        d="M75 17Q100 23 125 17 119 29 100 29.5 81 29 75 17Z"
        fill={kit.stripe}
      />
      <path
        d="M80 19Q100 24 120 19 115 25.5 100 26 85 25.5 80 19Z"
        opacity=".55"
      />
      {written && (
        <text
          className="ui-sweater__text"
          x="100"
          y="64"
          fontSize="17"
          fill={kit.number}
          stroke={kit.rim}
          textLength={written.length > 6 ? 72 : undefined}
          lengthAdjust="spacingAndGlyphs"
        >
          {written}
        </text>
      )}
      {digits?.glyphs.map(({ key, x, d }) => (
        <path
          key={key}
          transform={`translate(${(100 + (x - digits.width / 2) * scale).toFixed(2)} ${top.toFixed(2)}) scale(${scale.toFixed(4)})`}
          d={d}
          fill={kit.number}
          stroke={kit.rim}
          strokeWidth={16}
          strokeLinejoin="round"
          paintOrder="stroke"
        />
      ))}
      {other && (
        <text
          className="ui-sweater__text"
          x="100"
          y={written ? 131 : 126}
          fontSize={other.length > 2 ? 44 : 62}
          fill={kit.number}
          stroke={kit.rim}
        >
          {other}
        </text>
      )}
    </>
  );
}

/** The back alone, to stand in a drawing of its own. Its box is 200 by 200. */
export function SweaterBack({
  colors,
  ...written
}: Pick<SweaterProps, "number" | "name" | "colors">) {
  const kit = sweaterKit(colors);
  return (
    <>
      <Cloth kit={kit} />
      <Back {...written} kit={kit} />
    </>
  );
}

/** A team's sweater. Its outline follows `--ink`, so it stands out from the
 * ice and from every paint. Size it with `--sweater` or its box. */
export function Sweater({
  number,
  colors,
  side = "back",
  name,
  letter,
  crest,
  label,
  className,
  cloth,
}: SweaterProps & {
  /** The id of a `Cloth` that stands in the page already. */
  cloth?: string;
}) {
  const [failed, setFailed] = useState<string>();
  const kit = sweaterKit(colors);
  const front = side === "front";
  const initials =
    crest?.initials?.trim() ||
    (crest?.name ?? "")
      .split(/\s+/)
      .map((word) => Array.from(word)[0])
      .join("");
  return (
    <span
      className={className ? `ui-sweater ${className}` : "ui-sweater"}
      {...(label
        ? { role: "img", "aria-label": label }
        : { "aria-hidden": true })}
    >
      <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
        {cloth ? <use href={`#${cloth}`} /> : <Cloth kit={kit} front={front} />}
        {front ? (
          <>
            <path
              d="M74 16.5Q100 24 126 16.5L117 34 100 51 83 34Z"
              fill={kit.stripe}
            />
            <path d="M80 19Q100 25 120 19L113 32 100 44 87 32Z" />
            <path
              className="ui-sweater__lace"
              d="M92 33 108 39M108 33 92 39M94 39.5 105 44.5M106 39.5 95 44.5"
            />
            {crest?.logoUrl && crest.logoUrl !== failed ? (
              <image
                href={crest.logoUrl}
                onError={() => setFailed(crest.logoUrl ?? undefined)}
                x="66"
                y="64"
                width="68"
                height="68"
              />
            ) : (
              initials && (
                <text
                  className="ui-sweater__text"
                  x="100"
                  y="116"
                  fontSize="50"
                  fill={kit.number}
                  stroke={kit.rim}
                >
                  {Array.from(initials.toUpperCase()).slice(0, 2).join("")}
                </text>
              )
            )}
            {letter && (
              <text
                className="ui-sweater__text"
                x="134"
                y="69"
                fontSize="17"
                fill={kit.number}
                stroke={kit.rim}
              >
                {letter}
              </text>
            )}
          </>
        ) : (
          <Back number={number} name={name} kit={kit} />
        )}
      </svg>
    </span>
  );
}

/** The number by itself, as large as it is allowed to be, with the name over
 * it. `rim` goes around the numerals. */
export function SweaterNumber({
  number,
  name,
  colors,
  label,
}: {
  number: string;
  name?: string;
  colors: SweaterColors;
  label?: string;
}) {
  const kit = sweaterKit(colors);
  const digits = numerals(number);
  if (!digits) return null;
  const width = digits.width + 16;
  const written = (name ?? "").trim().toUpperCase();
  const top = written ? 48 : 8;
  const style = {
    "--across": width / (top + 154),
    aspectRatio: `${width} / ${top + 154}`,
  } as CSSProperties;
  return (
    <span
      className="ui-sweater ui-sweater--number"
      style={style}
      {...(label
        ? { role: "img", "aria-label": label }
        : { "aria-hidden": true })}
    >
      <svg
        viewBox={`0 0 ${width} ${top + 154}`}
        aria-hidden="true"
        focusable="false"
      >
        {written && (
          <text
            className="ui-sweater__name"
            x={width / 2}
            y="29"
            fontSize="27"
            textLength={
              written.length * 21 > width - 6 ? width - 10 : undefined
            }
            lengthAdjust="spacingAndGlyphs"
          >
            {written}
          </text>
        )}
        {digits.glyphs.map(({ key, x, d }) => (
          <path
            key={key}
            transform={`translate(${x + 8} ${top})`}
            d={d}
            fill={kit.number}
            stroke={kit.rim}
            strokeWidth={13}
            strokeLinejoin="round"
            paintOrder="stroke"
          />
        ))}
      </svg>
    </span>
  );
}
