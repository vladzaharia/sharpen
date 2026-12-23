import { FastForward } from "lucide-react";
import { useSyncExternalStore } from "react";
import { angleName } from "./keys";
import { Frame } from "./strip";
import { replayClock } from "./timeline";
import type { Desk } from "./use-desk";

/** Where the film is watched from. */
export function Angles({ desk, close }: { desk: Desk; close(): void }) {
  const { net, index, view, passed, state } = desk;
  const now = Math.floor(state.seconds / 3);
  const picture = useSyncExternalStore(passed.subscribe, () =>
    passed.pictures.get(now),
  );
  const chosen = angleName(desk);
  const rink = () => net?.choose("rink");
  const list = [
    ...(index.lens
      ? [
          {
            name: "Auto",
            press: () => {
              rink();
              if (view !== "auto") desk.angle("auto");
            },
            off: desk.fixed,
          },
        ]
      : []),
    {
      name: "Pano",
      press: () => {
        rink();
        if (view !== "pano") desk.angle("pano");
      },
      off: false,
    },
    ...(net?.cut
      ? [
          { name: "Goalie view", press: () => net.choose("net"), off: false },
          { name: "Both angles", press: () => net.choose("both"), off: false },
        ]
      : []),
  ];
  return (
    // biome-ignore lint/a11y/useSemanticElements: buttons, not a form
    <div className="hone-angles" role="group" aria-label="Angle">
      {list.map(({ name, press, off }) => (
        <button
          key={name}
          type="button"
          className="hone-angles__angle"
          aria-pressed={chosen === name}
          disabled={off}
          onClick={() => {
            press();
            close();
          }}
        >
          <span className="hone-angles__angle-pic" aria-hidden>
            {picture && !name.startsWith("G") && <Frame picture={picture} />}
          </span>
          {name}
        </button>
      ))}
      {net?.at !== undefined && (
        <button
          type="button"
          className="button hone-angles__cam"
          onClick={() => {
            net.jump();
            close();
          }}
        >
          <FastForward aria-hidden />
          {net.cuts.length > 1 ? "Next clip" : "Goalie clip"}{" "}
          {replayClock(net.at)}
        </button>
      )}
    </div>
  );
}
