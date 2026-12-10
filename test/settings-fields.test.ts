import { describe, expect, it, vi } from "vitest";
import type { SectionField } from "../src/core/sections";
import { integerBounds, SECTIONS } from "../src/core/sections";
import { DEFAULT_SETTINGS, validateSettings } from "../src/settings";

// The web client reads the page location when it loads; the renderers themselves do not.
vi.stubGlobal("location", new URL("http://127.0.0.1/settings"));
const { fieldLabel, rendererOf, unrenderable } = await import(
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
      { id: "iceDay", kind: "weekday" },
      { id: "iceDays", kind: "choices" },
    ] as unknown as SectionField[];
    expect(unrenderable(later)).toEqual([
      { id: "iceDay", kind: "weekday" },
      { id: "iceDays", kind: "choices" },
    ]);
  });

  it("finds no renderer for an unknown kind", () => {
    expect(rendererOf({ kind: "weekday" } as never)).toBeUndefined();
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

  it("are accepted at their ends and refused just outside, as the control says", () => {
    const save = (field: SectionField, value: number) => {
      const key = field.path ?? field.id;
      const input = key.includes(".")
        ? { ...DEFAULT_SETTINGS, sharpening: { [field.id]: value } }
        : { ...DEFAULT_SETTINGS, [key]: value };
      return () => validateSettings(input);
    };
    for (const field of integers) {
      const { min = 0, max = 0 } = field;
      expect(save(field, min), field.id).not.toThrow();
      expect(save(field, max), field.id).not.toThrow();
      expect(save(field, min - 1), field.id).toThrow();
      expect(save(field, max + 1), field.id).toThrow();
    }
  });
});
