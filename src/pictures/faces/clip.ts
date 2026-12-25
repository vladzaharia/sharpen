// A clip's face: a still of the film on the torn ticket, the Hone+ mark on the stub.
import { escapeXml, HEIGHT, STUB_X, torn, WIDTH, words } from "../draw";

export type Clip = {
  /** Where the still's bytes lie. */
  still: { key: string; offset: number; bytes: number };
  /** The bytes as they are drawn, read just before. */
  href?: string;
};

export const clip = (alt: string, { href = "" }: Clip) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img"><title>${escapeXml(alt)}</title>${torn(
    `<image width="${STUB_X}" height="${HEIGHT}" preserveAspectRatio="xMidYMid slice" href="${escapeXml(href)}"/>`,
    `<path fill="#12e8ca" d="M${STUB_X} 0H${WIDTH}V${HEIGHT}H${STUB_X}Z"/>${words("H+", (STUB_X + WIDTH) / 2 + 2, 232, 56, 100, "#04182e", { align: "middle", level: true })}`,
  )}</svg>`;
