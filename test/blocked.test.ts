import { describe, expect, it, vi } from "vitest";
import { sayBlocked } from "../packages/ui/src/blocked";
import { toast } from "../packages/ui/src/toast";

vi.mock("../packages/ui/src/toast.js", () => ({ toast: vi.fn() }));

describe("a blocked press", () => {
  it("says why in a receipt of its own, so a failure stays", () => {
    sayBlocked("Ask a manager.");
    expect(toast).toHaveBeenCalledWith("Ask a manager.", "neutral", "blocked");
  });
});
