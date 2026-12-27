import { FastForward } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";
import { Task } from "../../../shell/side";
import { angleName } from "./picture-row";
import { Frame } from "./strip";
import { replayClock } from "./timeline";
import type { Desk } from "./use-desk";
import { useWide } from "./use-wide";

/** Where the film is watched from. */
export function Angles({
  desk,
  on,
  free,
  close,
}: {
  desk: Desk;
  /** The picture stays on somebody. */
  on: boolean;
  /** Lets them go: an angle looks at the play. */
  free(): void;
  close(): void;
}) {
  const { net, index, view, passed, state } = desk;
  const now = Math.floor(state.seconds / 3);
  const picture = useSyncExternalStore(passed.subscribe, () =>
    passed.pictures.get(now),
  );
  const named = angleName(desk);
  const chosen = on && named === "Auto" ? undefined : named;
  // Under the film it is a sheet. Beside it, or in full screen, where nothing
  // outside the film shows, it takes the strip's place.
  const beside = useWide();
  const sheet = !beside && !desk.wide;
  const tray = useRef<HTMLDivElement>(null);
  const shut = useEffectEvent(close);
  useEffect(() => {
    if (sheet) return;
    tray.current
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.focus({ preventScroll: true });
    const tap = ({ target }: Event) => {
      if (!(target instanceof Element)) return;
      if (!target.closest(".hone-angles, button[data-angle]")) shut();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector("[role=dialog]")) return;
      event.preventDefault();
      shut();
    };
    document.addEventListener("click", tap, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("click", tap, true);
      document.removeEventListener("keydown", key);
    };
  }, [sheet]);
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
  const angles = (
    // biome-ignore lint/a11y/useSemanticElements: buttons, not a form
    <div
      ref={tray}
      className="hone-angles"
      data-sheet={sheet || undefined}
      role="group"
      aria-label="Angle"
    >
      {list.map(({ name, press, off }) => (
        <button
          key={name}
          type="button"
          className="hone-angles__angle"
          aria-pressed={chosen === name}
          disabled={off}
          onClick={() => {
            free();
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
  return sheet ? (
    <Task title="Angle" paint="plus" onClose={close}>
      {angles}
    </Task>
  ) : (
    <div className="hone-angles__slot">{angles}</div>
  );
}
