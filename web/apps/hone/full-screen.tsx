import { Maximize, Minimize } from "lucide-react";
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { holdTab } from "../../../packages/ui/src/focus-guards";
import { useBackCloses } from "../../shell/layers";

/** Keep the same canvas, clock and controls. Only the containing page or
 * drill can enter fullscreen. A video would take the overlays away on iOS. */
export function useFullScreen(ref: RefObject<HTMLElement | null>) {
  const [mode, set] = useState<"window" | "turned" | "browser">();
  const wide = !!mode;
  const exit = useCallback(() => {
    if (ref.current && document.fullscreenElement === ref.current)
      void document.exitFullscreen().catch(() => set(undefined));
    else set(undefined);
  }, [ref]);
  useBackCloses(wide, exit);

  useEffect(() => {
    const changed = () => {
      if (ref.current && document.fullscreenElement === ref.current)
        set("browser");
      else set((before) => (before === "browser" ? undefined : before));
    };
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, [ref]);

  // The top layer also reaches beyond a sheet's scrolling and clipping.
  useLayoutEffect(() => {
    const frame = ref.current;
    if (!frame || !mode) return;
    // A drill can live inside Steps. Catch Escape before the parent
    // dialog handles it. Elsewhere let the player's open menus go first.
    const nested = !!frame.closest('dialog, [role="dialog"]');
    const onEscape = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Escape") return;
      event.preventDefault();
      if (nested) event.stopPropagation();
      exit();
    };
    window.addEventListener("keydown", onEscape, nested);
    const release = holdTab(frame);
    if (mode !== "browser" && frame.showPopover) {
      frame.popover = "manual";
      frame.showPopover();
    }
    return () => {
      window.removeEventListener("keydown", onEscape, nested);
      release();
      if (frame.popover === "manual") frame.popover = null;
    };
  }, [mode, ref, exit]);

  function fullscreen() {
    if (wide) return exit();
    const frame = ref.current;
    if (!frame || frame instanceof HTMLMediaElement) return;
    // On iPhone the viewport is the player, even if a WebView advertises
    // support for fullscreen media.
    if (
      document.fullscreenEnabled &&
      frame.requestFullscreen &&
      !/iPhone|iPod/.test(navigator.userAgent)
    ) {
      void frame.requestFullscreen().catch(() => {
        if (ref.current === frame) set("window");
      });
    } else set("window");
  }
  return {
    wide,
    fullscreen,
    expand(on: boolean) {
      if (on) set("window");
      else exit();
    },
    // An explicit choice survives every rotation. Only undo a view entered
    // automatically when turning a phone to watch film.
    turnScreen(on: boolean) {
      set((before) =>
        on ? (before ?? "turned") : before === "turned" ? undefined : before,
      );
    },
  };
}

export function FullScreenButton({
  wide,
  onClick,
  className,
  preview,
}: {
  preview?: boolean;
  wide: boolean;
  onClick(): void;
  className: string;
}) {
  const label = wide
    ? "Exit full screen"
    : preview
      ? "3D full screen"
      : "Full screen";
  const Icon = wide ? Minimize : Maximize;
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon aria-hidden size={preview ? 18 : undefined} />
      {preview && "3D"}
    </button>
  );
}
