import { Block, Button, Clock, Crest, FaceOff, Net } from "@sharpen/ui";

const team = (name: string, color: string, second?: string) => ({
  name,
  team: color,
  second,
  crest: <Crest team={{ name, colour: second ?? color }} decorative />,
});

export default function GamePicture({
  heading = "h3",
}: {
  heading?: "h2" | "h3";
}) {
  return (
    <div className="stack">
      <Block
        id="tonight"
        paint="accent"
        heading={heading}
        shut={{ name: "Tonight", fact: "Rink 2" }}
        cover={
          <FaceOff
            home={team("Owls", "#7fd6f7", "#12355f")}
            away={team("Northshore", "#0f6a4a")}
          >
            <Clock time="8:45" suffix="PM" />
          </FaceOff>
        }
      >
        <Button size="big" wide>
          I’m in
        </Button>
      </Block>
      <Block
        id="goalie"
        paint="trouble"
        heading={heading}
        shut={{ name: "No goalie", fact: "8:45 PM" }}
      >
        <Net ice={<a href="#game-picture">Rink 2</a>}>
          <p>
            <b>20 min</b>left to ask
          </p>
        </Net>
        <Button size="big" wide>
          Find goalie
        </Button>
      </Block>
    </div>
  );
}
