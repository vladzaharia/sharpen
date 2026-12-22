import { useState } from "react";
import {
  Block,
  Button,
  Clock,
  FaceOff,
  type FaceOffTeam,
} from "../../packages/ui/src";
import type { States } from "./main";
import { faces } from "./pages";

const heading = { name: "Tonight, Thu Dec 17", fact: "in 3 h 45 min" };
const drop = <Clock time="9:30" suffix="PM" />;
const show = (
  home: FaceOffTeam,
  away: FaceOffTeam,
  middle: React.ReactNode = drop,
  fresh = false,
) => (
  <Block
    id="game"
    paint="accent"
    shut={heading}
    cover={
      <FaceOff home={home} away={away} fresh={fresh}>
        {middle}
      </FaceOff>
    }
  >
    <p>Iceplex Rink 2</p>
  </Block>
);

function Meets() {
  const [round, setRound] = useState(0);
  return (
    <>
      <Button onClick={() => setRound(round + 1)}>Play</Button>
      <div key={round}>{show(faces.owls, faces.north, drop, true)}</div>
    </>
  );
}

export const states: States = {
  "Before the game": () => show(faces.owls, faces.north),
  "The score": () => show(faces.owls, faces.north, "4–2"),
  "Light colors, no logo": () =>
    show(
      { name: "Lakeside Community Skaters", team: "#f3d9a4" },
      { name: "Wolves", team: "#d3202f" },
      "Final",
    ),
  "A long name": () =>
    show(faces.owls, {
      ...faces.north,
      name: "Northshore Neighborhood Thunderbirds Oldtimers",
    }),
  "Comes in": Meets,
};
