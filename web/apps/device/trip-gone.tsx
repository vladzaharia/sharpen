import { Poster } from "../../../packages/ui/src";
import type { Agenda, Plan } from "../../../src/mobile/model";
import { useChangedWords } from "./trip-changed";
import { keptName } from "./trip-names";

/** Which game or plan, and what became of it. Nothing counts down to it. */
export function Changed({
  what,
  id,
  plan,
  agenda,
  left,
  now,
}: {
  /** What to call it when neither a read nor the phone knows it. */
  what: "game" | "plan";
  id?: string;
  plan?: Plan;
  agenda: Agenda;
  left: number;
  now: number;
}) {
  const said = useChangedWords(id, plan, agenda, now);
  if (!said) {
    const was = keptName(agenda.scope, id);
    return (
      <Poster
        lede={was ? `${was} changed` : `That ${what} changed`}
        lines={[left ? "Choose another" : "Night off"]}
      />
    );
  }
  return (
    <Poster
      lede={said.moved ? `${said.name} is now` : said.name}
      lines={said.lines}
      aside={said.aside}
    />
  );
}
