// The Hone+ guide's share picture: the H+ sign on its black. Run by hand.
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { PLUS_MARK } from "./plus-mark.mjs";

const mark = PLUS_MARK.slice(
  PLUS_MARK.indexOf("<g "),
  PLUS_MARK.indexOf("</svg>"),
);
await sharp(
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><path d="M0 0H1200V630H0Z"/><path fill="#12e8ca" d="M0 594H1200V630H0Z"/><g fill="#12e8ca" transform="translate(338 137) scale(4)">${mark}</g></svg>`,
  ),
)
  .png({ palette: true })
  .toFile(
    fileURLToPath(
      new URL("../../public/brand/hone-plus-og.png", import.meta.url),
    ),
  );
