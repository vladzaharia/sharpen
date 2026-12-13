import { useLocation, useRouter } from "@tanstack/react-router";
import { Palette } from "lucide-react";
import { type CSSProperties, useLayoutEffect, useRef } from "react";
import { palette, THEMES, type Theme, themeColor } from "../../src/core/theme";
import type { ProductTheme } from "../theme";
import { Button } from "../ui";
import { ChoiceDialog } from "./choice-dialog";

declare module "@tanstack/react-router" {
  interface HistoryState {
    themePicker?: true;
  }
}

const title = "Theme picker";

/** A history entry only owns the open sheet. Drafts live in the current
 * header so Back or a lost workspace always discards the preview. */
export function ThemeButton({ theme }: { theme: ProductTheme }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const open = useLocation({
    select: (location) => location.state.themePicker,
  });
  const { app, team, choice, setPreview } = theme;
  useLayoutEffect(() => {
    if (open) return () => setPreview(undefined);
  }, [open, setPreview]);
  return (
    <>
      <Button
        ref={anchor}
        variant="quiet"
        className="theme-trigger"
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={!!open}
        onClick={() =>
          void router.navigate({
            to: ".",
            search: true,
            hash: true,
            state: (state) => ({ ...state, themePicker: true }),
            resetScroll: false,
            hashScrollIntoView: false,
          })
        }
      >
        <Palette size={18} aria-hidden />
        Theme
      </Button>
      {open && (
        <ChoiceDialog
          title={title}
          anchor={anchor}
          onClose={() => router.history.back()}
        >
          <form
            className="theme-form"
            onSubmit={(event) => {
              event.preventDefault();
              theme.save();
              if (router.state.location.state.appChooser) router.history.go(-2);
              else router.history.back();
            }}
          >
            {(Object.keys(THEMES) as Theme[]).map((value) => {
              const swatch = palette(themeColor(app, value, team));
              return (
                <label className="theme-option" key={value}>
                  <span
                    className="theme-swatch"
                    style={
                      {
                        "--swatch": swatch["--primary"],
                        "--swatch-edge": swatch["--primary-edge"],
                      } as CSSProperties
                    }
                  />
                  {THEMES[value]}
                  <input
                    type="radio"
                    name="theme"
                    value={value}
                    checked={choice === value}
                    onChange={() => setPreview(value)}
                  />
                </label>
              );
            })}
            <div className="theme-actions">
              <Button onClick={() => router.history.back()}>Cancel</Button>
              <Button type="submit" variant="primary">
                Done
              </Button>
            </div>
          </form>
        </ChoiceDialog>
      )}
    </>
  );
}
