import { useLocation, useRouter } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import {
  type ComponentProps,
  cloneElement,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { ListRow, RowList } from "../../../packages/ui/src";
import { SideLink, useSide } from "../../shell/area";
import type { TaskProps } from "../../shell/side";
import { Sign } from "../../shell/sign";
import { SteppedTask } from "../step";
import styles from "./settings.css?url";
import { PANELS, type PanelName } from "./settings-names";
import { useReturnFocus } from "./side-return";

/** The row a person left Settings by, until the list stands again. */
let left: PanelName | undefined;

/** The entries of the history that hold a panel opened from Settings: who left one for a page
 * and comes back finds the arrow where it was. */
const within = new Set<string>();

/** The way back to Settings, for a panel that one of its rows opened. */
export function useBackToSettings(name: PanelName) {
  const side = useSide();
  const { history } = useRouter();
  const entry = useLocation({ select: ({ state }) => state.__TSR_key });
  const [step, setStep] = useState(() => ({
    name,
    inside: !!entry && within.has(entry),
  }));
  if (step.name !== name) setStep({ name, inside: step.name === "settings" });
  const inside = step.name === name ? step.inside : step.name === "settings";
  useEffect(() => {
    if (inside && entry) within.add(entry);
  }, [inside, entry]);
  if (!inside || name === "settings") return undefined;
  return () => {
    left = name;
    // Its row added a step, so the arrow and the phone's own swipe end at the same place.
    history.back();
  };
}

/** One panel: Settings itself, or one of the things it lists. */
export function SettingsPanel({
  name,
  onBack,
  tall = false,
  children,
  ...task
}: {
  name: PanelName;
  onBack?: () => void;
  /** Its content fills a phone: the sheet has its full height before it is read. */
  tall?: boolean;
  children: ReactNode;
} & Pick<TaskProps, "onClose" | "fact">) {
  const { title, sign } = PANELS[name];
  useReturnFocus();
  return (
    <SteppedTask
      {...task}
      unshared
      title={title}
      sign={<Sign of={sign} />}
      back={
        onBack && {
          to: PANELS.settings.title,
          onClick: () => {
            left = name;
            onBack();
          },
        }
      }
      className={`stride-settings__sheet ${tall ? "" : "stride-settings__sheet--short"}`}
    >
      <link rel="stylesheet" href={styles} precedence="player" />
      {children}
    </SteppedTask>
  );
}

/** What a panel holds, calm over a page that is loud. Until it is read, and when it could not
 * be read, a short sheet stands as high as `holds` is with its controls. */
export const PanelBody = ({
  holds,
  ...props
}: ComponentProps<"div"> & { holds?: PanelName }) => (
  <div
    {...props}
    className="stride-settings"
    data-volume="calm"
    data-holds={holds}
  />
);

/** The list, in short groups. Back from a panel or from the rulebook, its row has the focus. */
export function SettingsList({ children }: { children: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const from = left;
    left = undefined;
    const row = list.current?.querySelector<HTMLElement>(
      from ? `[data-panel="${from}"] .list-row__open` : "[data-landing]",
    );
    if (!row) return;
    // The sheet takes the focus a frame after the pressed button went, so the row takes it back.
    // A list that came after its title takes it from there.
    const again = () => {
      if (document.activeElement?.matches("body, .sheet, h1, h2"))
        row.focus({ preventScroll: true });
    };
    if (from) row.focus({ preventScroll: true });
    else again();
    let frame = requestAnimationFrame(() => {
      again();
      frame = requestAnimationFrame(again);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div ref={list} className="stride-settings__groups">
      {children}
    </div>
  );
}

export const SettingsGroup = ({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) => (
  <RowList label={label} cells={{ lead: true, last: true }}>
    {children}
  </RowList>
);

/** A row of Settings: the sign, the name, and what it is set to now. */
export function SettingsRow({
  panel,
  sign = panel && PANELS[panel].sign,
  name = panel && PANELS[panel].title,
  value,
  open = panel && <SideLink side={panel} />,
}: {
  panel?: PanelName;
  sign?: ComponentProps<typeof Sign>["of"];
  name?: string;
  value?: string | false;
  open?: ReactElement<{ "aria-describedby"?: string }>;
}) {
  const id = useId();
  return (
    <ListRow
      name={name}
      data-panel={panel}
      lead={sign && <Sign of={sign} />}
      open={
        open &&
        cloneElement(open, { "aria-describedby": value ? id : undefined })
      }
      menu={
        <span className="stride-settings__value">
          {value && <span id={id}>{value}</span>}
          <ChevronRight size={18} aria-hidden />
        </span>
      }
    />
  );
}
