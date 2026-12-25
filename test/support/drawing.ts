import { vi } from "vitest";
import { Pictures } from "../../src/pictures/render";

/** The head of a picture 1020 wide: its signature, then its size. */
export const PICTURE = Uint8Array.of(
  ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  ...[0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52],
  ...[0, 0, 0x03, 0xfc, 0, 0, 0x03, 0xfc],
);

/** Pictures are answered at once, for tests of what is sent and not of how it looks. */
export const fakeDrawing = () =>
  vi.spyOn(Pictures.prototype, "draw").mockImplementation(async () => PICTURE);
