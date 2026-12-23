import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Field } from "../packages/ui/src/forms";
import { Reveal } from "../packages/ui/src/reveal";
import { SwitchBlock, SwitchHalves } from "../packages/ui/src/switch-block";

describe("form parts", () => {
  it("ties the hint and the fault to the input", () => {
    const html = renderToStaticMarkup(
      <Field label="Name" hint="Your team sees this." error="Required.">
        <input id="name" />
      </Field>,
    );
    expect(html).toContain('for="name"');
    expect(html).toContain('aria-describedby="name-hint name-error"');
    expect(html).toContain('aria-invalid="true"');
  });

  it("keeps what is closed out of the page", () => {
    const html = renderToStaticMarkup(
      <Reveal when={false}>
        <input defaultValue="12" />
      </Reveal>,
    );
    expect(html).toMatch(/^<div class="ui-reveal " hidden="">/);
  });

  it("opens a switch block while its change waits", () => {
    const block = (waits: boolean) =>
      renderToStaticMarkup(
        <SwitchBlock
          name="Available to sub"
          value={false}
          onChange={() => {}}
          message={
            waits
              ? {
                  tone: "waits",
                  text: "Turns on when connected",
                  action: "Cancel",
                  onAction: () => {},
                }
              : null
          }
        >
          <input />
        </SwitchBlock>,
      );
    expect(block(false)).toContain('hidden=""');
    expect(block(true)).not.toContain('hidden=""');
    expect(block(true)).toContain('aria-checked="false"');
    expect(block(true)).toContain('aria-disabled="true"');
  });

  it("names each half after the thing and its team", () => {
    const html = renderToStaticMarkup(
      <SwitchHalves
        name="Clips for goalies"
        halves={[
          { id: "a", name: "Ice Owls", value: true },
          { id: "b", name: "Barn Owls", value: false, pending: true },
        ]}
        onChange={() => {}}
      />,
    );
    expect(html).toMatch(
      /aria-label="Clips for goalies, Ice Owls" aria-checked="true"/,
    );
    expect(html).toMatch(
      /aria-label="Clips for goalies, Barn Owls" aria-checked="false" aria-busy="true" aria-disabled="true"/,
    );
  });
});
