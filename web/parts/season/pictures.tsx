import type { ReactNode } from "react";
import { Styles } from "../../shell/styles";
import styles from "./picture.css?url";

const Picture = ({ children }: { children: ReactNode }) => (
  <>
    <Styles href={styles} />
    <svg
      className="parts-picture"
      viewBox="0 0 240 240"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  </>
);

/** A place in the room with no name on its tape and one stick left in it: nobody's team yet. */
export const Stall = () => (
  <Picture>
    <path d="M34 14H206V196H34Z" />
    <path data-tone="paper" d="M44 26H122V48H44Z" />
    <path data-line d="M34 62H206M62 62V82a11 11 0 0 0 22 0v-7" />
    <path data-tone="red" d="M22 172H218V196H22Z" />
    <path data-line d="M46 196V228M194 196V228" />
    <path data-tone="paper" d="M166 4L182 9L130 196L114 192Z" />
    <path d="M114 192L130 196L126 212C124 222 118 228 106 228H62V210H102C108 210 110 206 111 202Z" />
  </Picture>
);

/** The whistle that has not gone yet: no games to come. */
export const Whistle = () => (
  <Picture>
    <path data-cord d="M62 126C8 92 22 18 92 18s96 44 72 88" />
    <path d="M100 104H222V142H160A54 54 0 1 1 100 104Z" />
    <path data-tone="paper" d="M196 104H222V142H196Z" />
    <path data-line d="M128 104V126H160V104" />
    <circle data-tone="red" cx="106" cy="158" r="21" />
    <circle data-ring cx="62" cy="126" r="11" />
  </Picture>
);

/** The lamp behind the goal, not lit: no games played. */
export const Lamp = () => (
  <Picture>
    <path data-tone="red" d="M62 150V96a58 58 0 0 1 116 0v54Z" />
    <path data-glint d="M86 128V98a34 34 0 0 1 24-32" />
    <path data-line d="M120 38V150M62 112H178" />
    <path d="M44 150H196V178H44Z" />
    <path d="M72 178H168V222H72Z" />
    <path data-line d="M92 200H148" />
  </Picture>
);

/** The bell with its rope hanging still: nothing has been called out. */
export const Bell = () => (
  <Picture>
    <path d="M34 12H206V40H34Z" />
    <path data-line d="M52 26H188" />
    <path d="M106 40H134V62H106Z" />
    <path
      data-tone="red"
      d="M120 58C166 58 178 92 180 132L200 170H40L60 132C62 92 74 58 120 58Z"
    />
    <path data-glint d="M86 128c0-22 5-36 18-44" />
    <path data-line d="M56 142H184" />
    <circle data-tone="paper" cx="120" cy="184" r="15" />
    <path data-line d="M120 199V228" />
  </Picture>
);

/** A cup without a name on it: nobody leads. */
export const Cup = () => (
  <Picture>
    <path
      data-handle
      d="M66 34H34c0 34 14 50 42 52M174 34h32c0 34-14 50-42 52"
    />
    <path d="M62 16H178C178 72 160 100 136 106V122H104V106C80 100 62 72 62 16Z" />
    <path data-tone="paper" d="M90 122H150V140H90Z" />
    <path d="M78 140H162V166H78Z" />
    <path data-tone="red" d="M66 166H174V192H66Z" />
    <path d="M50 192H190V224H50Z" />
    <path data-glint d="M80 34c2 22 8 38 18 48" />
  </Picture>
);
