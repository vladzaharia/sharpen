import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});
vi.mock("./client", async (original) => ({
  ...(await original<typeof import("./client")>()),
  post: vi.fn(),
}));
const { ApiError, post } = await import("./client");
const { useMutationPost } = await import("./use-write");

let send: ReturnType<typeof useMutationPost>;
function Write() {
  send = useMutationPost("/api/action", "guild", "csrf");
  return null;
}
afterEach(() => vi.unstubAllGlobals());

it("says in plain words that no answer came, and tries again under the same request", async () => {
  renderToStaticMarkup(<Write />);
  vi.mocked(post).mockRejectedValue(new TypeError("Failed to fetch"));
  vi.stubGlobal("navigator", { onLine: false });
  await expect(send({ name: "Rae" })).rejects.toThrow("No signal. Try again.");
  vi.stubGlobal("navigator", { onLine: true });
  await expect(send({ name: "Rae" })).rejects.toThrow("No answer. Try again.");
  const ids = vi
    .mocked(post)
    .mock.calls.map(
      ([, , , body]) => (body as { requestId: string }).requestId,
    );
  expect(ids[0]).toBe(ids[1]);
});

it("keeps the server's own words", async () => {
  renderToStaticMarkup(<Write />);
  vi.mocked(post).mockRejectedValue(new ApiError("That ring is empty.", 409));
  await expect(send({ name: "Rae" })).rejects.toThrow("That ring is empty.");
});
