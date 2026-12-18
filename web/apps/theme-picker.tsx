import { useLocation, useRouter } from "@tanstack/react-router";
import { Palette } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { ColorSwatches } from "../../packages/ui/src";
import { isTheme, THEMES, type Theme, themeColor } from "../../src/core/theme";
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
export function ThemeButton({
  theme,
  settings = false,
}: {
  theme: ProductTheme;
  settings?: boolean;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const selection = useId();
  const router = useRouter();
  const open = useLocation({
    select: (location) => location.state.themePicker,
  });
  const { app, team, choice, setPreview } = theme;
  useLayoutEffect(() => {
    if (open) return () => setPreview(undefined);
  }, [open, setPreview]);
  const trigger = {
    ref: anchor,
    "aria-label": title,
    "aria-haspopup": "dialog" as const,
    "aria-expanded": !!open,
    onClick: () =>
      void router.navigate({
        to: ".",
        search: true,
        hash: true,
        state: (state) => ({ ...state, themePicker: true }),
        resetScroll: false,
        hashScrollIntoView: false,
      }),
  };
  return (
    <>
      <Button
        {...trigger}
        title={settings ? `Theme · ${THEMES[choice]}` : undefined}
        aria-describedby={settings ? selection : undefined}
        variant={settings ? "secondary" : "quiet"}
        className={settings ? undefined : "theme-trigger"}
      >
        <Palette size={18} aria-hidden />
        <span>Theme</span>
        {settings && (
          <span id={selection} className="sr-only">
            {THEMES[choice]}
          </span>
        )}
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
            <ColorSwatches
              layout="list"
              label="Accent"
              hideLabel
              name="theme"
              value={choice}
              onValueChange={(value) => {
                if (isTheme(value)) setPreview(value);
              }}
              options={(Object.keys(THEMES) as Theme[]).map((value) => ({
                value,
                label: THEMES[value],
                color: themeColor(app, value, team),
              }))}
            />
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
