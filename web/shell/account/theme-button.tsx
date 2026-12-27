import { useLocation, useRouter } from "@tanstack/react-router";
import { Palette } from "lucide-react";
import { Suspense, useId, useRef } from "react";
import { THEMES } from "../../../src/core/theme";
import { ChoiceDialog } from "../../apps/choice-dialog";
import type { ProductTheme } from "../../theme";
import { Button } from "../../ui";
import { Styles } from "../styles";
import { Looks, UndoLook, useLooks } from "./theme";
import styles from "./theme.css?url";

declare module "@tanstack/react-router" {
  interface HistoryState {
    themePicker?: true;
  }
}

const title = "Theme picker";

function ThemeDialog({
  theme,
  ...dialog
}: {
  theme: ProductTheme;
  anchor: React.RefObject<HTMLButtonElement | null>;
  end?: boolean;
  onClose: () => void;
}) {
  const looks = useLooks(theme);
  return (
    <ChoiceDialog
      {...dialog}
      title={title}
      paint="accent"
      heading={
        <>
          <h1 tabIndex={-1}>Theme</h1>
          <UndoLook looks={looks} />
        </>
      }
    >
      <div className="theme-form">
        <div className="theme-options">
          <Looks theme={theme} looks={looks} />
        </div>
      </div>
    </ChoiceDialog>
  );
}

/** Where there is no account to open it from. Its history entry only owns the
 * open sheet, so Back closes it. */
export function ThemeButton({
  theme,
  settings = false,
  end,
}: {
  theme: ProductTheme;
  settings?: boolean;
  /** Its button stands at the right, so on a wide screen it hangs there. */
  end?: boolean;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const selection = useId();
  const router = useRouter();
  const open = useLocation({
    select: (location) => !!location.state.themePicker,
  });
  const { choice, icon, canChangeIcon } = theme;
  return (
    <>
      <Styles href={styles} />
      <Button
        ref={anchor}
        aria-label={title}
        aria-haspopup="dialog"
        aria-expanded={open}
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
        title={settings ? `Theme · ${THEMES[choice]}` : undefined}
        aria-describedby={settings ? selection : undefined}
        variant={settings ? "secondary" : "quiet"}
        className={settings ? undefined : "theme-trigger"}
      >
        <Palette size={18} aria-hidden />
        <span>Theme</span>
        {settings && (
          <span id={selection} className="sr-only">
            <span>{THEMES[choice]}</span>
            {canChangeIcon && ` · App icon · ${THEMES[icon]}`}
          </span>
        )}
      </Button>
      {open && (
        // The picker waits for its themes' sheets here. A wait further up hides the
        // dialog it was opened from, which then comes back on top of the picker.
        <Suspense fallback={null}>
          <ThemeDialog
            theme={theme}
            anchor={anchor}
            end={end}
            onClose={() => router.history.back()}
          />
        </Suspense>
      )}
    </>
  );
}
