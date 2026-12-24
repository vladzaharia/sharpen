import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { computeAccess } from "../src/core/access";
import type { SectionField, SectionId } from "../src/core/sections";
import { integerBounds, SECTIONS, validateSection } from "../src/core/sections";
import { DEFAULT_SETTINGS, validateSettings } from "../src/settings";

// The web client reads the page location when it loads; the renderers themselves do not.
vi.stubGlobal("location", new URL("http://127.0.0.1/settings"));
const { fieldLabel, fieldSummary, rendererOf, unrenderable } = await import(
  "../web/settings/fields"
);

const fields = SECTIONS.flatMap((section) => section.fields);

describe("settings field renderers", () => {
  it("draws every declared field", () => {
    expect(unrenderable(fields)).toEqual([]);
  });

  it("names a field whose kind has no renderer", () => {
    const later = [
      ...fields,
      { id: "iceDay", kind: "calendar" },
      { id: "iceDays", kind: "palette" },
    ] as unknown as SectionField[];
    expect(unrenderable(later)).toEqual([
      { id: "iceDay", kind: "calendar" },
      { id: "iceDays", kind: "palette" },
    ]);
  });

  it("draws a set of choices and a weekday, each with a way to a draft and back", () => {
    for (const kind of ["choices", "weekday"] as const) {
      expect(rendererOf({ kind }), kind).toBeDefined();
    }
    const day = rendererOf({ kind: "weekday" });
    expect(day?.toValue?.(day.toDraft?.(5, {} as never), {} as never)).toBe(5);
    expect(day?.toValue?.("", {} as never)).toBeNull();
  });

  it("draws a choice under a ticked parent as ticked and disabled, and leaves it out of what it sends", () => {
    const options = [
      { value: "region:a", label: "Region A" },
      { value: "rink:1", label: "Rink 1", parent: "region:a" },
      { value: "region:b", label: "Region B" },
      { value: "rink:2", label: "Rink 2", parent: "region:b" },
    ];
    const sent: unknown[] = [];
    const tree = createElement(
      rendererOf({ kind: "choices" })?.Control as never,
      {
        field: { id: "follow", kind: "choices" },
        label: "Rinks",
        draft: ["region:a"],
        onChange: (next: unknown) => sent.push(next),
        options,
      },
    );
    const html = renderToStaticMarkup(tree);
    const box = (value: string) =>
      html.match(new RegExp(`<input[^>]*value="${value}"[^>]*>`))?.[0] ?? "";
    expect(box("region:a")).toContain("checked");
    expect(box("rink:1")).toContain("checked");
    expect(box("rink:1")).toContain("disabled");
    expect(box("rink:2")).not.toContain("checked");
    expect(box("rink:2")).not.toContain("disabled");
    expect(html).toContain("check-row-nested");
    expect(sent).toEqual([]);
  });

  it("labels a fixed list of choices from the field's names, and an own list from its own labels", () => {
    const control = (
      field: Partial<SectionField>,
      options?: { value: string; label: string }[],
    ) =>
      renderToStaticMarkup(
        createElement(rendererOf({ kind: "choices" })?.Control as never, {
          field: { kind: "choices", ...field },
          label: "Things",
          draft: [],
          onChange: () => {},
          options,
        }),
      );
    const fixed = control({ id: "fetchScope", choices: ["off", "full"] });
    expect(fixed).toContain("Schedule, rosters and results");
    expect(fixed).not.toContain("Unknown");
    expect(
      control({ id: "groups", checkedBy: "store" }, [
        { value: "drop-in:youth", label: "Drop-in · Youth" },
      ]),
    ).toContain("Drop-in · Youth");
  });

  it("lists the choices of every choices field, or has its store check them", () => {
    for (const field of fields.filter((item) => item.kind === "choices"))
      expect(
        field.choices !== undefined || field.checkedBy === "store",
        field.id,
      ).toBe(true);
  });

  it("finds no renderer for an unknown kind", () => {
    expect(rendererOf({ kind: "calendar" } as never)).toBeUndefined();
  });

  it("names a field the copy has no label for, so it is never shown by its id", () => {
    const later = [
      ...fields,
      { id: "iceDay", kind: "text", group: "time", editor: "admin" },
    ] as unknown as SectionField[];
    expect(unrenderable(later)).toEqual([{ id: "iceDay", kind: "text" }]);
    expect(fieldLabel(later.at(-1) as SectionField)).toBeUndefined();
  });

  it("never repeats the words of a label in its unit", () => {
    for (const field of fields.filter((item) => item.unit)) {
      const label = (fieldLabel(field) ?? "").toLowerCase().split(/\W+/);
      for (const word of (field.unit ?? "").toLowerCase().split(/\W+/))
        if (word.length > 2) expect(label, field.id).not.toContain(word);
    }
  });
});

describe("integer fields", () => {
  const integers = fields.filter((field) => field.kind === "integer");

  it("declare their range once", () => {
    for (const field of integers) {
      expect(field.min, field.id).toBeTypeOf("number");
      expect(field.max, field.id).toBeTypeOf("number");
      expect(integerBounds(field.id)).toEqual({
        min: field.min,
        max: field.max,
      });
    }
  });

  const settingsBacked = integers.filter((field) => field.path);
  const ownStore = integers.filter((field) => !field.path);

  it("are accepted at their ends and refused just outside, as the control says (settings)", () => {
    const save = (field: SectionField, value: number) => {
      const key = field.path ?? field.id;
      const input = key.includes(".")
        ? { ...DEFAULT_SETTINGS, sharpening: { [field.id]: value } }
        : { ...DEFAULT_SETTINGS, [key]: value };
      return () => validateSettings(input);
    };
    expect(settingsBacked.length).toBeGreaterThan(0);
    for (const field of settingsBacked) {
      const { min = 0, max = 0 } = field;
      expect(save(field, min), field.id).not.toThrow();
      expect(save(field, max), field.id).not.toThrow();
      expect(save(field, min - 1), field.id).toThrow();
      expect(save(field, max + 1), field.id).toThrow();
    }
  });

  it("are accepted at their ends and refused just outside, as the control says (own store)", () => {
    const save =
      (section: SectionId, field: SectionField, value: number) => () =>
        validateSection(section, { [field.id]: value }, DEFAULT_SETTINGS, {
          access: computeAccess(
            { id: "1", name: "Admin", roles: [], permissions: "32" },
            DEFAULT_SETTINGS,
          ),
          modules: { enabledModules: ["stick-puck", "team"] },
          own: {},
        });
    expect(ownStore.length).toBeGreaterThan(0);
    for (const section of SECTIONS)
      for (const field of section.fields.filter(
        (item) => item.kind === "integer" && !item.path,
      )) {
        const { min = 0, max = 0 } = field;
        expect(save(section.id, field, min), field.id).not.toThrow();
        expect(save(section.id, field, max), field.id).not.toThrow();
        expect(save(section.id, field, min - 1), field.id).toThrow();
        expect(save(section.id, field, max + 1), field.id).toThrow();
      }
  });

  // The page says its hours as "10:00 PM", so what a row held before is said the same way.
  it("sums up a quiet hour by the twelve-hour clock", () => {
    const summary = (id: string, draft: string) =>
      fieldSummary({
        field: fields.find((item) => item.id === id),
        draft,
      } as never);
    expect(summary("quietStart", "22:00")).toBe("10:00 PM");
    expect(summary("quietEnd", "00:30")).toBe("12:30 AM");
  });
});
