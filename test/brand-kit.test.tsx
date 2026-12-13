import { CalendarDays, DoorOpen } from "lucide-react";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  AnswerControl,
  Crest,
  FactsRow,
  GameHero,
  JerseyDisc,
} from "../web/brand";
import { Badge } from "../web/ui";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useId: () => "group",
}));

const inputs = (node: ReactNode): ReactElement<Record<string, unknown>>[] => {
  if (Array.isArray(node)) return node.flatMap(inputs);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  if (node.type === "input")
    return [node as ReactElement<Record<string, unknown>>];
  return inputs(node.props.children);
};

const html = (node: React.ReactElement) => renderToStaticMarkup(node);

describe("JerseyDisc", () => {
  it("shows the number exactly as given", () => {
    for (const number of ["00", "7", "93", "0"]) {
      const out = html(<JerseyDisc number={number} />);
      expect(out).toContain(`>${number}<`);
      expect(out).toContain(`aria-label="Jersey ${number}"`);
    }
  });
  it("names each roll-call state in words", () => {
    const names = {
      notMarked: "Not marked",
      here: "Here",
      late: "Late",
      noShow: "No-show",
      excused: "Excused",
    } as const;
    for (const [state, word] of Object.entries(names)) {
      const out = html(
        <JerseyDisc number="00" rollCall={state as keyof typeof names} />,
      );
      expect(out).toContain(`aria-label="Jersey 00, ${word.toLowerCase()}"`);
      expect(out).toContain(`jersey-disc--${state}`);
    }
  });
  it("draws a glyph chip for marked states only", () => {
    expect(html(<JerseyDisc number="7" rollCall="here" />)).toContain(
      "jersey-disc__glyph",
    );
    expect(html(<JerseyDisc number="7" rollCall="notMarked" />)).not.toContain(
      "jersey-disc__glyph",
    );
  });
  it("sizes and variants", () => {
    expect(html(<JerseyDisc number="7" size={92} />)).toContain(
      "jersey-disc--92",
    );
    expect(html(<JerseyDisc number="7" variant="me" />)).toContain(
      "jersey-disc--me",
    );
    const gap = html(<JerseyDisc number="" variant="gap" />);
    expect(gap).toContain("jersey-disc--gap");
    expect(gap).toContain('aria-label="Open spot"');
  });
});

describe("AnswerControl", () => {
  const options = [
    { value: "in", label: "In" },
    { value: "maybe", label: "Maybe" },
    { value: "out", label: "Out" },
  ] as const;
  it("is a radio group with one chosen segment", () => {
    const out = html(
      <AnswerControl
        label="Your answer"
        options={options}
        value="maybe"
        onChange={() => {}}
      />,
    );
    expect(out).toContain('role="radiogroup"');
    expect(out).toContain('aria-label="Your answer"');
    expect(out.match(/type="radio"/g)).toHaveLength(3);
    expect(out.match(/checked=""/g)).toHaveLength(1);
    expect(out).toMatch(/checked=""[^>]*value="maybe"/);
    expect(out.match(/is-chosen/g)).toHaveLength(1);
  });
  it("marks only the submitted answer and keeps the confirmed check", () => {
    const out = html(
      <AnswerControl
        label="Going"
        options={options}
        value="in"
        pending="out"
        onChange={() => {}}
      />,
    );
    expect(out.match(/data-sending/g)).toHaveLength(1);
    expect(out).toMatch(/data-sending="true"[^>]*><input[^>]*value="out"/);
    expect(out.match(/checked=""/g)).toHaveLength(1);
    expect(out).toMatch(/checked=""[^>]*value="in"/);
  });
  it("reports the value of the option that changed", () => {
    const onChange = vi.fn();
    const tree = AnswerControl({
      label: "Going",
      options: [options[0], options[1], options[2]],
      value: "maybe",
      onChange,
    });
    const radios = inputs(tree);
    expect(radios).toHaveLength(3);
    for (const radio of radios) (radio.props.onChange as () => void)();
    expect(onChange.mock.calls.map((call) => call[0])).toEqual(
      options.map((option) => option.value),
    );
  });
  it("is keyboard operable: native radios share one name, only the chosen is in tab order", () => {
    const out = html(
      <AnswerControl
        label="Going"
        options={[options[0], options[1]]}
        value={null}
        onChange={() => {}}
      />,
    );
    const names = new Set(out.match(/name="[^"]+"/g));
    expect(names.size).toBe(1);
    expect(out).not.toContain("is-chosen");
    expect(out).not.toContain('tabindex="-1"');
  });
});

describe("Crest, GameHero and FactsRow", () => {
  it("falls back to initials without a logo", () => {
    const out = html(<Crest team={{ name: "Wolves" }} size={48} />);
    expect(out).toContain(">W<");
    expect(out).toContain('aria-label="Wolves"');
  });
  it("shows a logo plain, with no plate or keyline", () => {
    const out = html(
      <Crest team={{ name: "Wolves", logoUrl: "/x.png", colour: "#112233" }} />,
    );
    expect(out).toContain('<img class="crest crest--logo" src="/x.png"');
    expect(out).toContain('alt="Wolves"');
    expect(out).not.toContain("<svg");
    expect(out).not.toContain("crest__keyline");
  });
  it("lays out the hero", () => {
    const out = html(
      <GameHero
        left={{ name: "Blue Team" }}
        right={{ name: "Wolves" }}
        top={{ icon: CalendarDays, text: "Tomorrow" }}
        under="Starts in 2 h"
        rink="Rink 2"
      >
        <b>10:15</b>
      </GameHero>,
    );
    for (const text of ["Blue Team", "Wolves", "Tomorrow", "10:15", "Rink 2"])
      expect(out).toContain(text);
  });
  it("keeps each fact whole", () => {
    const out = html(
      <FactsRow items={[{ icon: DoorOpen, text: "Locker room 3" }]} />,
    );
    expect(out).toContain("facts-row__item");
    expect(out).toContain("Locker room 3");
  });
});

describe("Badge fills", () => {
  it("adds fills without changing tones", () => {
    expect(html(<Badge tone="error">x</Badge>)).toBe(
      '<span class="badge badge--error">x</span>',
    );
    expect(html(<Badge fill="danger">x</Badge>)).toContain(
      "badge--fill-danger",
    );
  });
});
