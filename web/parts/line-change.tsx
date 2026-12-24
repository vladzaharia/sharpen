import { UserPlus } from "lucide-react";
import { useState } from "react";
import { Block, type Leaving, LineChange, Poster } from "../../packages/ui/src";
import type { States } from "./main";
import { crests, Foot, Framed, Main, Quiet, teams } from "./pages";

const pairs = [
  { name: "Hollander", hollow: "1/2″", paint: "accent", sign: crests.owls },
  { name: "Dolo", hollow: "5/8″", paint: teams.barn, sign: crests.barn },
  { name: "Dunlop", hollow: "7/16″", paint: teams.deep, sign: crests.north },
] as const;

function Pairs() {
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState<Leaving>("done");
  const pair = pairs[index % pairs.length] ?? pairs[0];
  const next = (how: Leaving) => {
    setLeaving(how);
    setIndex(index + 1);
  };
  return (
    <>
      <button
        type="button"
        className="button"
        onClick={() => next("withdrawn")}
      >
        Taken away
      </button>
      <Framed tall="420px">
        <LineChange
          id={String(index)}
          label={`${pair.name}, ${pair.hollow}`}
          leaving={leaving}
        >
          <Block
            id={pair.name}
            paint={pair.paint}
            shut={{ sign: pair.sign, name: pair.name, fact: "8:45 PM" }}
            heading="h3"
          >
            <Poster lines={[pair.hollow]} />
            <Foot>
              <Main onClick={() => next("done")}>Sharpened</Main>
              <Quiet acts={[[<UserPlus key="s" />, "Walk-in"]]} />
            </Foot>
          </Block>
        </LineChange>
        <p>What stands under it</p>
      </Framed>
    </>
  );
}

export const states: States = { "The next pair": Pairs };
