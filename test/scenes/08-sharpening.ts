import { type Bench, stored } from "./bench";
import { club, game, sharpening, skates } from "./club";
import type { Scene } from "./scene";

const night = "2026-12-17T10:06";
/** A ring of 3/8″ on the bench. */
const ring = (b: Bench) =>
  b.inServer((_, sql) =>
    sql.exec(
      "INSERT OR REPLACE INTO hollows (id, enabled) VALUES ('radius-3_8', 1)",
    ),
  );
const reserve = async (b: Bench, hollow = "radius-1_2") => {
  await b.press("sharpen:reserve");
  return b.submit({ hollow });
};
const at = (
  title: string,
  act: Parameters<typeof stored>[1],
  facts = club(night, game(), sharpening(), skates("Bo")),
): Scene => ({ page: "04", title, ...stored(facts, act) });

const scenes: Scene[] = [
  at("A night with free slots", (b) => b.press("sharpen:view")),
  at("In and back", (b) => reserve(b)),
  at("A hollow he has never skated on", async (b) => {
    await ring(b);
    return reserve(b, "radius-3_8");
  }),
  at("A hollow change", async (b) => {
    await ring(b);
    await reserve(b, "radius-3_8");
    return b.press("Yes, reserve");
  }),
  at("Cancelled by him", async (b) => {
    await reserve(b);
    return b.press("sharpen:cancel");
  }),
  at("Too late to cancel", async (b) => {
    await reserve(b);
    b.at("2026-12-17T20:02");
    return b.press("sharpen:cancel");
  }),
  at("Browse hollows", (b) => b.press("hollows:browse")),
  at("Request a hollow", async (b) => {
    await b.press("hollows:browse");
    return b.press("hollows:request");
  }),
  at("No requests", async (b) => {
    await b.press("hollows:browse");
    return b.press("hollows:mine");
  }),
  at("What is coming", async (b) => {
    await b.press("hollows:browse");
    return b.press("sharpen:upcoming");
  }),
];
export default scenes;
