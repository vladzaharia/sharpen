import {
  Beer,
  Car,
  ClipboardList,
  Clock3,
  DoorOpen,
  House,
  MapPin,
  Shirt,
  SquareParking,
} from "lucide-react";
import type { Fact } from "../../../packages/ui/src";
import type { Plan } from "../../../src/mobile/model";
import type { PlayerGameRow } from "../player/api";
import { placeFacts, spotFact } from "../player/next/parts";
import { jerseyWords, type Part, roomOf, short } from "./trip-words";

/** What to know in this part of the night. */
export function factsOf({
  plan,
  part,
  row,
  hero,
  parking,
}: {
  plan: Plan;
  part: Part;
  row?: PlayerGameRow;
  hero?: Parameters<typeof placeFacts>[0]["hero"];
  parking: number;
}): Fact[] {
  const time = (at: number) => short(plan, at);
  const [rink] = row
    ? placeFacts({ game: row, hero } as Parameters<typeof placeFacts>[0], {
        className: "device-trip__place",
      })
    : [];
  const place: Fact[] = rink
    ? [rink]
    : plan.place
      ? [{ icon: MapPin, text: plan.place }]
      : [];
  const room = roomOf(plan);
  const rooms: Fact[] = room
    ? [{ icon: DoorOpen, text: `Locker room ${room}` }]
    : [];
  const wear = jerseyWords(plan);
  const jersey: Fact[] = wear ? [{ icon: Shirt, text: wear }] : [];
  const dressed: Fact[] =
    plan.dress === undefined
      ? []
      : [{ icon: Clock3, text: `Dressed by ${time(plan.dress)}` }];
  const home: Fact[] =
    plan.back === undefined
      ? []
      : [{ icon: House, text: `Home ${time(plan.back)}` }];
  const duty: Fact[] = (plan.duties ?? [])
    .slice(0, 1)
    .map((text) =>
      /^beer$/i.test(text)
        ? { icon: Beer, text: "Beer is on you" }
        : { icon: ClipboardList, text },
    );
  const spot = row ? spotFact(row) : [];
  const drive =
    plan.leave === undefined || plan.arrive === undefined
      ? 0
      : (plan.arrive - plan.leave) / 60_000 - parking;
  const driving: Fact[] = drive
    ? [{ icon: Car, text: `${drive} min drive` }]
    : [];
  switch (part) {
    case "night":
      return [
        ...place,
        ...rooms,
        ...(plan.arrive === undefined
          ? []
          : [{ icon: Clock3, text: `Arrive ${time(plan.arrive)}` }]),
        // A phone shows the first four: when I am home again is one of them.
        ...home,
        ...jersey,
        ...driving,
      ];
    case "drive":
      return [
        ...place,
        ...(parking
          ? [{ icon: SquareParking, text: `${parking} min to park` }]
          : []),
        ...dressed,
        ...(duty.length ? duty : rooms),
      ];
    case "arrive":
      return [...place, ...dressed, ...jersey, ...duty];
    case "dressing":
      return [...jersey, ...spot, ...dressed, ...(spot.length ? duty : rooms)];
    case "playing":
      return [...place, ...home, ...jersey, ...spot];
    case "home":
      return [...place, ...driving, ...duty];
  }
}
