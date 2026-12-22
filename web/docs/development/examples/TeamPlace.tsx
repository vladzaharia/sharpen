import { Band, Button, Empty, Group, Page } from "@sharpen/ui";
import { useState } from "react";

export default function TeamPlace() {
  const [games, setGames] = useState<string[]>([]);

  return (
    <>
      <Band
        paint={{ team: "#12355f", second: "#7fd6f7" }}
        low
        heading="h3"
        name="Ice Owls"
        fact="Winter"
      />
      <Page>
        <Group
          heading="h3"
          name="This week"
          fact={games.length || undefined}
          action={
            <Button onClick={() => setGames([...games, "Northshore"])}>
              Add a game
            </Button>
          }
        >
          {games.length ? (
            <ul>
              {games.map((game, index) => (
                // The list only grows.
                // biome-ignore lint/suspicious/noArrayIndexKey: games repeat
                <li key={index}>{game}</li>
              ))}
            </ul>
          ) : (
            <Empty>No games this week.</Empty>
          )}
        </Group>
      </Page>
    </>
  );
}
