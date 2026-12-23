import { runInDurableObject } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import type { Core } from "../src/core/module";
import { postPicture } from "../src/pictures/post";
import type { PictureSpec } from "../src/pictures/spec";
import type { Painter } from "../src/pictures/store";
import { channelId, workshop } from "./helpers";
import { expectLogs } from "./setup";

// A file of its own: the renderer is started once, so this has to be the first
// drawing its isolate is asked for.
const spec: PictureSpec = {
  face: "announced",
  alt: "Thu, Dec 17, 9:30 PM, Ice Owls practice, Rink 2",
  data: {
    us: { name: "Ice Owls", short: "IO", primary: "#14532d" },
    what: "Practice",
    day: "Thu",
    date: "17",
    month: "Dec",
    time: "9:30 PM",
    rink: "Rink 2",
  },
};

it("leaves the words alone while the renderer does not load, and tries it again", {
  timeout: 60_000,
}, async () => {
  expectLogs("picture_failed");
  const load = vi
    .spyOn(WebAssembly, "instantiate")
    .mockRejectedValueOnce(new Error("The module did not load"));
  const draw = () =>
    runInDurableObject(workshop(), (_, state) =>
      postPicture(
        { storage: state.storage } as Core,
        channelId,
        spec,
        { left: 1 },
        state.exports.Pictures as unknown as Painter,
      ),
    );
  expect(await draw()).toBeNull();
  expect(await draw()).toMatchObject({ file: { name: "ticket.png" } });
  expect(load).toHaveBeenCalledTimes(2);
});
