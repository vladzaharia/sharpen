import { Button, Inline, LoadMore, Stack, Table } from "@sharpen/ui";
import { useRef, useState } from "react";

const games = [
  ["Owls", "3–2"],
  ["Huskies", "1–1"],
  ["Foxes", "2–4"],
  ["Wave", "5–3"],
];

export default function OlderGames() {
  const opener = useRef<HTMLButtonElement>(null);
  const [shown, show] = useState(2);
  const [pending, wait] = useState(false);
  const [error, report] = useState<Error>();
  function respond(failed: boolean) {
    if (!failed) show(games.length);
    report(
      failed ? new Error("Couldn’t load older games. Try again.") : undefined,
    );
    wait(false);
    opener.current?.focus();
  }
  return (
    <Stack>
      <Table
        label="Recent results"
        headers={["Opponent", "Score"]}
        numeric={[1]}
        rows={games
          .slice(0, shown)
          .map((cells) => ({ key: cells.join("-"), cells }))}
      />
      <LoadMore
        ref={opener}
        label="Older games"
        total={games.length}
        shown={shown}
        onLoad={() => wait(true)}
        pending={pending}
        error={error}
      />
      {pending && (
        <Inline>
          <Button onClick={() => respond(false)}>Receive scores</Button>
          <Button onClick={() => respond(true)}>Simulate error</Button>
        </Inline>
      )}
    </Stack>
  );
}
