import { Block, Button, LineChange, Poster } from "@sharpen/ui";
import { useState } from "react";

const skaters = [
  { name: "Hollander", stall: "4" },
  { name: "Dolo", stall: "11" },
  { name: "Dunlop", stall: "27" },
] as const;

export default function NextSkater() {
  const [turn, setTurn] = useState(0);
  const { name, stall } = skaters[turn % skaters.length] ?? skaters[0];

  return (
    <LineChange id={String(turn)} label={`${name}, stall ${stall}`}>
      <Block
        id={name}
        paint="accent"
        shut={{ name, fact: "Stall" }}
        heading="h3"
      >
        <Poster lines={[stall]} width={0.5} />
        <Button onClick={() => setTurn(turn + 1)}>Next skater</Button>
      </Block>
    </LineChange>
  );
}
