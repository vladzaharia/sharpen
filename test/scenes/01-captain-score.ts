/** The score form, as a Captain opens it from a direct message. */

import { fogHawks, onTeam, WED } from "./03-captain-answers";
import { stored } from "./bench";
import { club } from "./club";
import type { Scene } from "./scene";

export default [
  {
    page: "01",
    title: "Enter the score",
    ...stored(
      club("2026-12-23T23:16", onTeam("Hollander"), fogHawks),
      async (b) => {
        await b.alarm();
        await b.pressOn(
          b.out.findLast((one) =>
            JSON.stringify(one).includes(`:${WED}:score"`),
          ),
          `tm:dm:100000000000000002:${WED}:score`,
          "Hollander",
        );
      },
    ),
  },
] satisfies Scene[];
