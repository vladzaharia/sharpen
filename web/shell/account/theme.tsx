import { Temporal } from "@js-temporal/polyfill";
import { Check, CircleAlert } from "lucide-react";
import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { Button, Segmented } from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import { sweaterKit } from "../../../packages/ui/src/ice";
import {
  canChoosePack,
  type IconPack,
  iconImage,
  iconPacks,
  launcherIcon,
} from "../../../src/core/app-icons";
import { APP_DEFAULT_ACCENTS } from "../../../src/core/app-names";
import { EDITIONS, isEdition, rainbow } from "../../../src/core/editions";
import { dateLabel } from "../../../src/core/game-clock";
import {
  productPalette,
  standardThemes,
  THEMES,
  type Theme,
} from "../../../src/core/theme";
import { themeSheet } from "../../../src/shell/theme-sheet";
import type { ProductTheme } from "../../theme";
import { ACCOUNT_TITLE, useRoom } from "./context";
import { Tray } from "./parts";
import { teamSweater } from "./words";

type Look = Pick<ProductTheme, "app" | "team">;
type Changes = Parameters<ProductTheme["save"]>[0];

function untilWords({ first, last }: NonNullable<ProductTheme["holiday"]>) {
  const today = Temporal.Now.plainDateISO();
  if (today.equals(last) && !first.equals(last)) return "Last day";
  return `Until ${dateLabel(last, today)}`;
}

/** The cloth of a theme and the stripes sewn on it. */
function clothOf(value: Theme, { app, team }: Look): CSSProperties {
  const home = sweaterKit(teamSweater(team));
  const away = sweaterKit(teamSweater(team, true));
  const { player, gameday, sharpening, launcher } = APP_DEFAULT_ACCENTS;
  let [cloth, ...stripes]: string[] = [];
  if (value === "app")
    [cloth, ...stripes] = [home.body, player, gameday, sharpening, launcher];
  else if (value === "team-light")
    [cloth, ...stripes] = [away.body, away.stripe, home.stripe];
  else if (value === "team-dark")
    [cloth, ...stripes] = [home.body, home.line, home.stripe];
  else if (value === "pride")
    [cloth, ...stripes] = [home.body, ...rainbow.slice(0, 4)];
  else if (isEdition(value)) {
    const { background, primary, ink, accent } = EDITIONS[value];
    [cloth, ...stripes] = [background, primary, ink, accent, primary];
  } else
    [cloth, ...stripes] = [
      value === "team" ? home.body : "#1b2023",
      productPalette(app, value, team)["--primary"],
    ];
  return Object.fromEntries([
    ["--look", cloth],
    ...[0, 1, 2, 3].map((i) => [`--c${i}`, stripes[i % stripes.length]]),
  ]);
}

/** Every press is kept at once. What was worn on the way in can come back. */
export function useLooks(theme: ProductTheme) {
  const { choice, icon, pack, save, standing } = theme;
  const [worn] = useState({ theme: choice, icon, pack, standing });
  const [failed, fail] = useState<Changes>();
  const [said, say] = useState("");
  const saving = useRef(false);
  const next = useRef<{ changes: Changes; done: string }>(undefined);
  const write = useRef(save);
  write.current = save;
  /** A press made while another saves waits its turn, and the last one wins. */
  async function wear(changes: Changes, done = "") {
    if (saving.current) {
      next.current = { changes, done };
      return false;
    }
    saving.current = true;
    say("");
    let now = { changes, done };
    let refused: Changes | undefined;
    for (;;) {
      const error = await write.current(now.changes);
      // A later choice of colors says nothing about a refused icon.
      if (error) refused = now.changes;
      else if (now.changes.icon) refused = undefined;
      const later = next.current;
      if (!later) break;
      next.current = undefined;
      const { pack } = now.changes;
      now = {
        done: later.done,
        // The pack just chosen may not have been drawn yet.
        changes: {
          ...(later.changes.icon && pack && { pack }),
          ...later.changes,
        },
      };
    }
    saving.current = false;
    fail(refused);
    feel(refused ? "failure" : "tick");
    if (!refused) say(now.done);
    return !refused;
  }
  const icons = icon !== worn.icon || pack !== worn.pack;
  return {
    failed,
    said,
    wear,
    changed: choice !== worn.theme || icons,
    undo: () =>
      wear(
        {
          standing: worn.standing,
          ...(icons && { icon: worn.icon, pack: worn.pack }),
        },
        "Undone",
      ),
  };
}

export function UndoLook({ looks }: { looks: ReturnType<typeof useLooks> }) {
  return (
    <button
      type="button"
      className="shell-theme__undo"
      hidden={!looks.changed}
      onClick={(event) => {
        // The button goes away with what it undoes.
        const title = event.currentTarget.parentElement?.querySelector(
          "h1, h2",
        ) as HTMLElement | null;
        void looks.undo().then((undone) => undone && title?.focus());
      }}
    >
      Undo
    </button>
  );
}

export function Looks({
  theme,
  looks: { failed, said, wear },
}: {
  theme: ProductTheme;
  looks: ReturnType<typeof useLooks>;
}) {
  const { app, team, choice, canChangeIcon, pack } = theme;
  const [field, setField] = useState<"theme" | "icon">("theme");
  const alert = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const editions = useId();
  const name = useId();
  const icons = canChangeIcon && field === "icon";
  const on = icons ? theme.icon : choice;
  useEffect(() => {
    if (!failed) return;
    alert.current?.scrollIntoView({ block: "nearest" });
    alert.current?.focus({ preventScroll: true });
  }, [failed]);
  // The holiday that runs stands on top, and only there.
  const holiday = icons ? undefined : theme.holiday;
  const scheme = theme.standing.theme === "team-light" ? "light" : "dark";
  const look = (value: Theme, until?: string) => {
    const icon = icons && launcherIcon(app, value, team, pack);
    // A special theme shows its own field, pattern and drawing: its sheet
    // dresses whatever carries its name.
    const special = !icon && isEdition(value);
    return (
      <label
        className="shell-theme__look"
        data-now={until ? true : undefined}
        key={value}
      >
        <input
          className="sr-only"
          type="radio"
          name={name}
          value={value}
          checked={on === value}
          onChange={() => void wear({ [field]: value })}
        />
        <span
          className="shell-theme__cloth"
          data-special={special || undefined}
          data-worn={special ? value : undefined}
          data-worn-scheme={special ? scheme : undefined}
          style={
            icon
              ? ({ "--look": icon.background } as CSSProperties)
              : clothOf(value, theme)
          }
          aria-hidden
        >
          {icon ? (
            <img src={iconImage(app, icon)} alt="" width="54" height="54" />
          ) : special ? (
            <i />
          ) : (
            [0, 1, 2, 3].map((i) => <i key={i} />)
          )}
          <em>
            <Check size={15} strokeWidth={3.6} />
          </em>
        </span>
        <b>{THEMES[value]}</b>
        {until && <small>{until}</small>}
      </label>
    );
  };
  return (
    <div className="shell-theme" ref={root}>
      {canChangeIcon && (
        <Segmented
          label="Customize"
          hideLabel
          className="shell-theme__kind"
          value={field}
          options={[
            { value: "theme", label: "Colors" },
            { value: "icon", label: "App icon" },
          ]}
          onValueChange={(value) =>
            setField(value === "icon" ? "icon" : "theme")
          }
        />
      )}
      {failed && (
        <div
          className="shell-theme__fail"
          role="alert"
          tabIndex={-1}
          ref={alert}
        >
          <span>
            <CircleAlert size={20} aria-hidden />
            The icon didn’t change.
          </span>
          <Button
            onClick={() =>
              void wear(failed, "Icon changed").then(
                (worn) =>
                  worn &&
                  root.current
                    ?.querySelector<HTMLElement>("input:checked")
                    ?.focus(),
              )
            }
          >
            Try again
          </Button>
        </div>
      )}
      {theme.editions.map((id) => {
        const sheet = themeSheet(id);
        return (
          sheet && (
            <link key={id} rel="stylesheet" href={sheet} precedence="themes" />
          )
        );
      })}
      <div role="radiogroup" aria-label={icons ? "App icon" : "Theme"}>
        {holiday && (
          <div className="shell-theme__now">
            {look(holiday.id, untilWords(holiday))}
          </div>
        )}
        <div className="shell-theme__grid shell-theme__grid--five">
          {standardThemes.map((value) => look(value))}
        </div>
        {!!theme.editions.length && (
          <>
            <h3 className="shell-theme__editions" id={editions}>
              Special editions
            </h3>
            {/* biome-ignore lint/a11y/useSemanticElements: a fieldset has no grid of its own in Safari. */}
            <div
              className="shell-theme__grid shell-theme__grid--special"
              role="group"
              aria-labelledby={editions}
            >
              {theme.editions
                .filter((id) => id !== holiday?.id)
                .map((id) => look(id))}
            </div>
          </>
        )}
      </div>
      {icons && canChoosePack(theme.icon) && (
        <Segmented
          label="Icon pack"
          hideLabel
          className="shell-theme__kind"
          value={pack}
          options={Object.entries(iconPacks).map(([value, label]) => ({
            value,
            label,
          }))}
          onValueChange={(value) => {
            if (Object.hasOwn(iconPacks, value))
              void wear({ icon: theme.icon, pack: value as IconPack });
          }}
        />
      )}
      <p className="sr-only" role="status">
        {said}
      </p>
    </div>
  );
}

/** One level into the account: the sweater above wears the choice. */
export function ThemeTray({ theme }: { theme: ProductTheme }) {
  const { back } = useRoom();
  const looks = useLooks(theme);
  return (
    <Tray
      title="Theme"
      from={ACCOUNT_TITLE}
      onBack={back}
      action={<UndoLook looks={looks} />}
    >
      <Looks theme={theme} looks={looks} />
    </Tray>
  );
}
