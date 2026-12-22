import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Action,
  Button,
  Chips,
  Choice,
  IconButton,
  Keypad,
  LatePick,
  Reorder,
  ScoreEntry,
  Segmented,
} from "../packages/ui/src";

const html = (node: ReactElement) => renderToStaticMarkup(node);
const nothing = () => {};
const answers = [
  { value: "in", label: "In" },
  { value: "maybe", label: "Maybe" },
  { value: "out", label: "Out" },
] as const;

describe("a blocked control", () => {
  const reason = "Publishing needs a signal";
  it.each([
    [
      "Button",
      <Button key="b" blocked={reason}>
        Publish
      </Button>,
    ],
    [
      "IconButton",
      <IconButton key="i" label="Publish" blocked={reason}>
        <i />
      </IconButton>,
    ],
    [
      "Action",
      <Action key="a" sign={<i />} blocked={reason}>
        Publish
      </Action>,
    ],
  ])("%s keeps its label and focus and has its reason", (_, node) => {
    const out = html(node);
    expect(out).toContain("Publish");
    expect(out).toContain('aria-disabled="true"');
    expect(out).not.toMatch(/ disabled=/);
    const id = /aria-describedby="([^"]+)"/.exec(out)?.[1];
    expect(out).toContain(`<span hidden="" id="${id}">${reason}</span>`);
  });
  it("describes a whole choice", () => {
    const out = html(
      <Choice
        answer
        label="Your answer"
        options={answers}
        value="in"
        onChange={nothing}
        blocked="Answers closed"
      />,
    );
    expect(out.match(/aria-disabled="true"/g)).toHaveLength(4);
    expect(out).not.toMatch(/ disabled=/);
    expect(out).toContain("Answers closed");
  });
});

describe("Choice", () => {
  it("is a group of buttons for an answer, so no arrow key sends one", () => {
    const out = html(
      <Choice
        answer
        label="Your answer"
        options={answers}
        value="maybe"
        onChange={nothing}
      />,
    );
    expect(out).toContain('role="group"');
    expect(out).not.toContain("radio");
    expect(out.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(out).toContain('data-answer="perhaps"');
  });
  it("is a radio group otherwise", () => {
    const out = html(
      <Choice
        label="Period"
        options={answers}
        value={null}
        onChange={nothing}
      />,
    );
    expect(out).toContain('role="radiogroup"');
    expect(out).not.toContain("checked");
    expect(out).toContain("data-none");
  });
  it("shows what was pressed and says what holds", () => {
    const out = html(
      <Choice
        answer
        label="Your answer"
        options={answers}
        value="in"
        pending="out"
        onChange={nothing}
      />,
    );
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('data-answer="no"');
    expect(out).toMatch(/aria-pressed="true"[^>]*>.*?In</);
    expect(out).not.toContain("lucide-check");
  });
});

it("names a field and its options", () => {
  const out = html(
    <Segmented
      label="Kind"
      name="kind"
      defaultValue="game"
      options={[
        { value: "game", label: "Game" },
        { value: "skate", label: "Skate", disabled: true },
      ]}
    />,
  );
  expect(out).toContain("<legend>Kind</legend>");
  expect(out.match(/name="kind"/g)).toHaveLength(2);
  expect(out.match(/ disabled=""/g)).toHaveLength(1);
});

it("says the minutes in words", () => {
  const out = html(<LatePick value={30} onChange={nothing} />);
  expect(out).toContain('aria-label="Minutes late"');
  expect(out).toContain('aria-label="5 minutes"');
  expect(out).toMatch(/aria-pressed="true" aria-label="30 minutes or more"/);
});

it("presses every chip that is on", () => {
  const out = html(
    <Chips
      label="Show"
      options={answers}
      value={["in", "out"]}
      onChange={nothing}
    />,
  );
  expect(out).toContain('aria-label="Show"');
  expect(out.match(/aria-pressed="true"/g)).toHaveLength(2);
});

it("has one field behind the keys", () => {
  const out = html(
    <Keypad label="Number" length={2} value="00" onChange={nothing} />,
  );
  expect(out.match(/<input/g)).toHaveLength(1);
  expect(out).toContain('value="00"');
  expect(out.match(/tabindex="-1"/gi)).toHaveLength(12);
});

describe("ScoreEntry", () => {
  const home = { name: "Ice Owls", paint: "accent" } as const;
  const away = { name: "Wolves", paint: "steel" } as const;
  it("says the score, and that there is none", () => {
    expect(html(<ScoreEntry home={home} away={away} value={null} />)).toContain(
      'aria-label="Ice Owls vs Wolves, no score yet"',
    );
    const out = html(
      <ScoreEntry home={home} away={away} value={{ home: 0, away: 2 }} />,
    );
    expect(out).toContain('aria-label="Ice Owls 0, Wolves 2"');
    expect(out).toContain('aria-label="Wolves, one more"');
    expect(out).not.toContain("data-won");
  });
  it("is a picture with a winner once it stands", () => {
    const out = html(
      <ScoreEntry
        readOnly
        home={home}
        away={away}
        value={{ home: 0, away: 2 }}
      />,
    );
    expect(out).toContain('role="img"');
    expect(out).toContain('data-won="away"');
    expect(out).not.toMatch(/<button|<input/);
  });
});

it("moves each row by its handle and by a button", () => {
  const out = html(
    <Reorder
      label="Drills"
      items={[
        { id: "a", label: "Tight turns" },
        { id: "b", label: "Shootout" },
      ]}
      onChange={nothing}
    />,
  );
  expect(out).toContain('aria-label="Move Tight turns, arrow keys"');
  expect(out).toContain('aria-label="Move Shootout up"');
  expect(out.match(/aria-disabled="true"/g)).toHaveLength(1);
});
