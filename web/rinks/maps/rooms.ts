import type { RinkGuide, RinkGuideId } from "../../../src/core/rink-guides";
import type { Place, Step, Survey } from "./model";

export const sheetDestination = (guide: RinkGuide, sheet?: number) =>
  sheet && guide.sheets[sheet - 1]
    ? `r${guide.id === "angel" ? 2 : sheet}`
    : undefined;

/** Only turn a complete room label into a door. Never pick the first number
 * out of a range, a named room, a sheet or a season. */
export function roomDestination(
  id: RinkGuideId,
  survey: Survey,
  label: string | null | undefined,
) {
  if (!label) return "roomArea";
  const match = /^(?:(?:lr|locker\s*room|room)\s*)?[-#:.]?\s*(\d{1,2})$/i.exec(
    label.trim(),
  );
  if (match) {
    const n = Number(match[1]);
    if (id === "showare" && n >= 1 && n <= 4) return "corridor";
    if (survey.places[`l${n}`]) return `l${n}`;
  }
  return id === "angel" ? "arena" : id === "showare" ? "roomArea" : "desk";
}

/** Only the Iceplex plan identifies individual screens. At other rinks,
 * highlight the known check-in point while showing the posting instructions. */
export function roomMarker(id: RinkGuideId, destination: string) {
  if (destination !== "roomArea" || id === "iceplex") return destination;
  return id === "angel" ? "arena" : "desk";
}

export function iceplexRooms() {
  const rooms: Record<string, Place> = {};
  // The lobby gaps between room pairs are visible on the east-west plan.
  const rows = [234, 280, 326, 387, 433, 494, 538];
  for (const [index, y] of rows.entries()) {
    for (const odd of [true, false]) {
      const n = index * 2 + (odd ? 1 : 2);
      const dir = odd ? "left" : "right";
      const side = odd ? "Rink 2 · Smartsheet" : "Rink 3 · VMFH";
      const turns = odd ? `H504V${y}H541` : `H681V${y}H644`;
      const last =
        index === 0
          ? `Look for the first numbered room on your ${dir}.`
          : n >= 13
            ? `Look for ${n} at the far end on your ${dir}.`
            : `Look on your ${dir}, just past room ${n - 2}.`;
      const steps: Step[] = [
        [
          side,
          `Go through the rink doors and keep the ice on your ${odd ? "right" : "left"}.`,
        ],
        [`Room ${n}`, last],
      ];
      const tips = [
        n < 5
          ? "Changing only. Use the lobby restrooms."
          : n < 11
            ? `Shared bathroom and shower with room ${odd ? n + 1 : n - 1}.`
            : n < 13
              ? "Check shower access at the desk."
              : "Confirm access and facilities at Guest Services.",
        "No photos or video in locker rooms.",
      ];
      rooms[`l${n}`] = {
        name: `Locker room ${n}`,
        hint: odd ? "Rink 2 side" : "Rink 3 side",
        way: {
          steps: [
            [
              "East lobby · Level 1",
              "Check the screens outside Rinks 2 and 3.",
            ],
            ...steps,
          ],
          tips,
          path: `M582 61V133${turns}`,
        },
        alternate: {
          steps: [
            ["West boardwalk · Level 2", "Enter beside the Medical Pavilion."],
            [
              "Down to the lobby",
              "Walk between Starbucks and the Team Store. Take the elevator or stairs to Level 1.",
            ],
            ...steps,
          ],
          tips,
          path: `M526 120V133${turns}`,
          transfer: "M567 534H561V128H551",
        },
      };
    }
  }
  return rooms;
}

export function snoqualmieRooms() {
  const rooms: Record<string, Place> = {};
  const order = ["first", "second", "third", "fourth", "fifth", "sixth"];
  for (let n = 1; n <= 12; n++) {
    const a = n <= 6;
    const side = a ? "Rink A" : "Rink B";
    const rank = a ? 6 - n : n - 7;
    const x = 174 + 71 * (5 - rank);
    const path = a ? `V222H${x}V242` : `V390H${x}V362`;
    const steps: Step[] = [
      [
        "Front desk",
        `Face the ice. Take the corridor to the ${a ? "right" : "left"} of the desk along ${side}.`,
      ],
      [
        `Room ${n}`,
        `The ${order[rank]} door on the ${a ? "left" : "right"} from the lobby${rank ? `, just past room ${a ? n + 1 : n - 1}` : ""}.`,
      ],
    ];
    const tips = [
      "Room numbers follow the 2019 plan. Check the signs at the rink.",
    ];
    rooms[`l${n}`] = {
      name: `Locker room ${n}`,
      hint: `${side} side · 2019 plan`,
      way: {
        steps: [
          [
            "East lobby",
            "Enter below the tall windows on the parking lot side.",
          ],
          ...steps,
        ],
        tips,
        path: `M825 304H728${path}`,
      },
      alternate: {
        steps: [
          [
            "Southeast doors",
            "Pass the stairs and elevator. Continue to the front desk.",
          ],
          ...steps,
        ],
        tips,
        path: `M789 366L777 343H728${path}`,
      },
    };
  }
  return rooms;
}
