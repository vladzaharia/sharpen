import { useLocation, useRouter } from "@tanstack/react-router";
import { Palette, Shirt } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { ColorSwatch, RadioGroup, Segmented } from "../../packages/ui/src";
import {
  canChoosePack,
  type IconPack,
  iconImage,
  iconPacks,
  launcherIcon,
} from "../../src/core/app-icons";
import { prideStripe } from "../../src/core/editions";
import {
  isTheme,
  jerseySwatch,
  type Preference,
  productPalette,
  standardThemes,
  THEMES,
  type Theme,
} from "../../src/core/theme";
import type { ProductTheme } from "../theme";
import { Button, InFlight, Notice } from "../ui";
import { ChoiceDialog } from "./choice-dialog";

declare module "@tanstack/react-router" {
  interface HistoryState {
    themePicker?: true | "account";
  }
}

const title = "Theme picker";

/** A history entry only owns the open sheet. Drafts live in the current
 * header so Back or a lost workspace always discards the preview. */
export function ThemeButton({
  theme,
  settings = false,
  account = false,
}: {
  theme: ProductTheme;
  settings?: boolean;
  account?: boolean;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const selection = useId();
  const router = useRouter();
  const owner = account ? "account" : true;
  // In the account it is the sweater being changed.
  const Sign = account ? Shirt : Palette;
  const open = useLocation({
    select: (location) => location.state.themePicker === owner,
  });
  const { app, team, choice, icon, setPreview } = theme;
  const [field, setField] = useState<Preference>("theme");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const { canChangeIcon, pack } = theme;
  const icons = canChangeIcon && field === "icon";
  function option(value: Theme) {
    const label = THEMES[value];
    const colors = productPalette(app, value, team);
    const swatch =
      value === "pride"
        ? prideStripe
        : value === "team-light" || value === "team-dark"
          ? jerseySwatch(colors)
          : undefined;
    return {
      value,
      label,
      content: (
        <span className="ui-color-option">
          {icons ? (
            <img
              className="icon-preview"
              src={iconImage(app, launcherIcon(app, value, team, pack))}
              alt=""
              width="32"
              height="32"
            />
          ) : swatch ? (
            <img
              className="ui-color-swatch"
              src={swatch}
              alt=""
              width="26"
              height="26"
            />
          ) : (
            <ColorSwatch
              value={colors["--primary"]}
              aria-hidden
              style={{
                borderColor: colors["--ground"] ?? colors["--primary-edge"],
              }}
            />
          )}
          {label}
        </span>
      ),
    };
  }
  const group = {
    className: "ui-color-list",
    name: field,
    value: icons ? icon : choice,
    disabled: busy,
    onValueChange(value: string) {
      setFailure("");
      if (isTheme(value)) setPreview((draft) => ({ ...draft, [field]: value }));
    },
  };
  useLayoutEffect(() => {
    if (open)
      return () => {
        setPreview(undefined);
        setField("theme");
        setFailure("");
      };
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
        state: (state) => ({ ...state, themePicker: owner }),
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
        <Sign size={18} aria-hidden />
        <span>Theme</span>
        {settings && (
          <span id={selection} className="sr-only">
            <span>{THEMES[choice]}</span>
            {canChangeIcon && ` · App icon · ${THEMES[icon]}`}
          </span>
        )}
      </Button>
      {open && (
        <ChoiceDialog
          title={title}
          anchor={anchor}
          onClose={() => {
            if (busy) return false;
            router.history.back();
          }}
          heading={
            canChangeIcon ? (
              <Segmented
                label="Customize"
                hideLabel
                value={field}
                disabled={busy}
                options={[
                  { value: "theme", label: "Theme" },
                  { value: "icon", label: "App icon" },
                ]}
                onValueChange={(v) => setField(v === "icon" ? "icon" : "theme")}
              />
            ) : (
              <h1>Theme</h1>
            )
          }
        >
          <form
            className="theme-form"
            data-device-icons={canChangeIcon ? "" : undefined}
            onSubmit={async (event) => {
              event.preventDefault();
              if (busy) return;
              const form = event.currentTarget;
              setBusy(true);
              setFailure("");
              const error = await theme.save({
                ...theme.preview,
                ...(icons && { icon }),
              });
              setBusy(false);
              if (!form.isConnected) return;
              if (error) {
                setFailure(error);
                setField("icon");
                return;
              }
              if (router.state.location.state.appChooser) router.history.go(-2);
              else router.history.back();
            }}
          >
            <div className="theme-choices">
              <div className="theme-options">
                <RadioGroup
                  {...group}
                  label={icons ? "App icon" : "Theme"}
                  hideLabel
                  options={standardThemes.map(option)}
                />
                <RadioGroup
                  {...group}
                  label="Special editions"
                  options={theme.editions.map(option)}
                />
              </div>
              {icons && canChoosePack(icon) && (
                <Segmented
                  label="Icon pack"
                  value={pack}
                  hideLabel
                  className="icon-pack"
                  disabled={busy}
                  options={Object.entries(iconPacks).map(([value, label]) => ({
                    value,
                    label,
                  }))}
                  onValueChange={(value) => {
                    if (!Object.hasOwn(iconPacks, value)) return;
                    setFailure("");
                    setPreview((draft) => ({
                      ...draft,
                      icon,
                      pack: value as IconPack,
                    }));
                  }}
                />
              )}
            </div>
            {failure && <Notice tone="error">{failure}</Notice>}
            <div className="theme-actions">
              <Button disabled={busy} onClick={() => router.history.back()}>
                Cancel
              </Button>
              <Button disabled={busy} type="submit" variant="primary">
                {busy && <InFlight>{null}</InFlight>}Done
              </Button>
            </div>
          </form>
        </ChoiceDialog>
      )}
    </>
  );
}
