import { CircleAlert, Minus, Plus } from "lucide-react";
import {
  type CSSProperties,
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useId,
} from "react";
import { IconButton, Refusal, type Sheet } from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import { counted, cyclesLeft, SCENES } from "../../../src/copy";
import { hollowLabel } from "../../../src/hollows";
import { publicUrl } from "../../../src/hosts";
import type { Dashboard } from "../../client";
import { edgeLine, hollowSize, hollowWords, isFire } from "../../hollows/blade";
import { Ring as Drawn } from "../../hollows/ring";
import { Failed } from "../../shell/failed";
import { FrameContext } from "../../shell/frame";
import { Place } from "../../shell/place";
import { Scene } from "../../shell/scene";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { Failure, PageHeading } from "../../ui";
import { BrokenWheel } from "./bench/art";
import { life, type Ring } from "./stock";

/** Says above a page that its last read did not arrive. */
export const Stale = createContext<ReactNode>(null);

/** A page under its name on a tab. Outside the frame it has the heading of the old pages. */
export function StockPlace({
  id,
  title,
  sign,
  fact,
  action,
  way,
  poster,
  children,
}: {
  id: string;
  title: string;
  sign: ReactElement;
  fact?: ReactNode;
  action?: ReactNode;
  way?: ReactNode;
  poster?: ReactNode;
  children: ReactNode;
}) {
  const stale = useContext(Stale);
  if (useContext(FrameContext))
    return (
      <div className="grind-rings-page__place">
        <Place
          id={id}
          title={title}
          paint="accent"
          low={!poster}
          wide
          sign={sign}
          fact={fact}
          action={action}
          way={way}
          poster={poster}
        >
          {stale}
          {children}
        </Place>
      </div>
    );
  return (
    <>
      <PageHeading title={title}>{action}</PageHeading>
      {poster}
      {stale}
      {children}
    </>
  );
}

type PaneProps = {
  title: string;
  onClose: () => void;
  fact?: ReactNode;
  footer?: ReactNode;
  busy?: boolean;
  /** Whether leaving loses something. By default, anything typed. */
  unsaved?: boolean;
  /** Also asks before a link beside the pane takes the page away. */
  links?: boolean;
  sheet?: typeof Sheet;
  tools?: ReactNode;
  children: ReactNode;
};

/** Something to do on these pages: beside the page in the frame, else a sheet. */
export function Pane({ fact, ...props }: PaneProps) {
  return <Task className="grind-rings-page__pane" fact={fact} {...props} />;
}

/** The hollow as it is said, with FIRE smaller behind the size. */
export function Cut({ id }: { id: string }) {
  const label = hollowLabel(id);
  return (
    <span className="grind-rings-page__cut">
      {hollowSize(label)}
      {isFire(label) && <small> FIRE</small>}
    </span>
  );
}

export const cutWords = (id: string) => hollowWords(hollowLabel(id));

const ROUND = 2 * Math.PI * 56;

/** The drawn ring in a track of what it still cuts. The words beside it say the numbers. */
export function RingLife({
  ring,
  settings,
  figures,
}: {
  ring: Ring;
  settings: Dashboard["settings"];
  figures?: boolean;
}) {
  const { left, full, held } = life(ring, settings);
  const dash = (cycles: number) => `${(cycles / full) * ROUND} ${ROUND}`;
  return (
    <span className="grind-ring-life" key={ring.generation}>
      <svg viewBox="0 0 124 124" aria-hidden="true">
        <circle cx="62" cy="62" r="56" />
        {held > 0 && (
          <circle
            cx="62"
            cy="62"
            r="56"
            data-part="held"
            strokeDasharray={dash(left)}
          />
        )}
        {left > held && (
          <circle
            cx="62"
            cy="62"
            r="56"
            data-part="left"
            strokeDasharray={dash(left - held)}
          />
        )}
      </svg>
      <Drawn id={ring.id} figures={figures} />
    </span>
  );
}

/** Cycles in a bar: what is free, what is set aside, and what the work on the screen takes. */
export function LifeBar({
  label,
  left,
  full,
  held = 0,
  taken = 0,
  tall,
}: {
  label: string;
  left: number;
  full: number;
  held?: number;
  taken?: number;
  tall?: boolean;
}) {
  const share = (cycles: number) =>
    ({ flexBasis: `${(cycles / full) * 100}%` }) as CSSProperties;
  const used = Math.min(left, taken);
  const aside = Math.min(left - used, held);
  const free = left - used - aside;
  return (
    <span
      className="grind-rings-page__bar"
      data-tall={tall || undefined}
      role="img"
      aria-label={`${label}, ${cyclesLeft(left - used)}`}
    >
      {free > 0 && <i data-part="left" style={share(free)} />}
      {aside > 0 && <i data-part="held" style={share(aside)} />}
      {used > 0 && <i data-part="taken" style={share(used)} />}
      {left - used < full && <i />}
    </span>
  );
}

/** The foot of a blade with this hollow. */
export function BladeFoot({ id }: { id: string }) {
  const edge = edgeLine(hollowLabel(id));
  return (
    <svg
      className="grind-rings-page__foot"
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={`M0 0L${edge}L100 0Z`} />
      <path data-part="edge" d={`M${edge}`} />
    </svg>
  );
}

/** A whole number between two buttons. */
export function Count({
  label,
  value,
  onChange,
  min,
  max,
  by = 1,
  after,
  disabled,
  error,
  name,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min: number;
  max: number;
  by?: number;
  after?: ReactNode;
  disabled?: boolean;
  error?: string;
  name?: string;
}) {
  const id = useId();
  const now = Number(value);
  const step = (to: number) => {
    feel("tick");
    onChange(String(Math.min(max, Math.max(min, to))));
  };
  return (
    <div className="grind-rings-page__count">
      <label htmlFor={id}>{label}</label>
      <div>
        <IconButton
          label={`Decrease ${label}`}
          disabled={disabled || now <= min}
          onClick={() => step(now - by)}
        >
          <Minus size={20} aria-hidden />
        </IconButton>
        <input
          id={id}
          name={name}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={value}
          disabled={disabled}
          aria-invalid={!!error || !whole(value, min, max) || undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) =>
            onChange(event.target.value.replace(/\D/g, "").slice(0, 5))
          }
        />
        <IconButton
          label={`Increase ${label}`}
          disabled={disabled || now >= max}
          onClick={() => step(now + by)}
        >
          <Plus size={20} aria-hidden />
        </IconButton>
        {after && <span>{after}</span>}
      </div>
      {error && (
        <p className="field-error" id={`${id}-error`}>
          <CircleAlert size={15} aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}

export const whole = (value: string, min: number, max: number) =>
  value !== "" && Number(value) >= min && Number(value) <= max;

export { Refusal };

/** What could not be read. With `page` nothing of the page stands, and it takes
 * the scene of Grind's other broken pages. */
export function Unread({
  said,
  retry,
  page,
}: {
  said: string;
  retry: () => void;
  page?: boolean;
}) {
  return page ? (
    <Failed
      under
      scene="broke"
      drawing={<BrokenWheel />}
      what={said.replace("Couldn’t load ", "")}
      error={null}
      retry={retry}
    />
  ) : (
    <Failure error={new Error(said)} retry={retry} />
  );
}

/** A page that is not this person's to open: the scene, what it takes, and out. */
export function NoAccess({
  what,
  children,
}: {
  what: "Sharpening" | "Scheduling";
  /** Another way on than the apps, with the class "er__btn". */
  children?: ReactNode;
}) {
  return (
    <Scene
      under
      scene="denied"
      words={{
        ...SCENES.denied,
        title: [`${what} access`, "required"],
        line: "",
      }}
    >
      {children ?? (
        <a
          className="er__btn"
          href={publicUrl("/apps", window.location.origin)}
        >
          My apps
        </a>
      )}
    </Scene>
  );
}

export const reserved = (count: number) => `${counted(count, "pair")} reserved`;
export const pairsLeft = (count: number) => counted(count, "pair");

/** A number plate read aloud. */
export const wornWords = (number: string, letter?: "C" | "A") =>
  `Number ${number}${letter === "C" ? ", Captain" : letter === "A" ? ", Alternate" : ""}`;
