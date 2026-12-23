import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ProductTheme } from "../../theme";
import { useLooks } from "./theme";

vi.mock("../../../packages/ui/src/feel", () => ({ feel: () => undefined }));

let looks: ReturnType<typeof useLooks> | undefined;
function Probe({ save }: { save: unknown }) {
  looks = useLooks({
    choice: "app",
    icon: "app",
    pack: "enamel",
    save,
  } as ProductTheme);
  return null;
}

describe("a press made while another saves", () => {
  it("is kept, and the last one wins", async () => {
    const saved: unknown[] = [];
    let open = () => {};
    const first = new Promise<void>((resolve) => {
      open = resolve;
    });
    const save = vi.fn(async (changes: unknown) => {
      saved.push(changes);
      if (saved.length === 1) await first;
      return undefined;
    });
    renderToStaticMarkup(<Probe save={save} />);
    const done = looks?.wear({ icon: "app", pack: "clean" });
    void looks?.wear({ icon: "team" });
    void looks?.wear({ icon: "pride" });
    open();
    await done;
    expect(saved).toEqual([
      { icon: "app", pack: "clean" },
      { icon: "pride", pack: "clean" },
    ]);
  });
});
