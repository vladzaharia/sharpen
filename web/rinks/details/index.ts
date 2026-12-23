import type { RinkGuideId } from "../../../src/core/rink-guides";
import { type Detail, ice, link, sno } from "./guide";
import type { Activity } from "./hockey";

export function atRink(id: RinkGuideId, { arrival, kind }: Activity): Detail[] {
  const rules =
    id === "iceplex"
      ? ice.rules
      : id === "kirkland" || id === "renton" || id === "snoqualmie"
        ? `${sno.rink}policies/`
        : undefined;
  const rows: Detail[] = [
    ["Check-in", arrival],
    kind === "skate"
      ? [
          "Before stepping on",
          "Fasten your skates, wear warm layers and gloves, and check the session rules for helmets.",
        ]
      : [
          "Locker rooms",
          "Use only your assigned space. Ask staff about separate changing arrangements. Keep cameras off in changing areas.",
        ],
  ];
  if (rules)
    rows.push([
      "Ice cuts",
      "Keep the boards clear and stay off the ice until staff close the resurfacer doors.",
      link("Rink rules", rules),
    ]);
  return rows;
}
