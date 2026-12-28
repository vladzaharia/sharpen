import { SquarePen, Trash2, UserPlus, X } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useId,
  useRef,
  useState,
} from "react";
import {
  Action,
  Actions,
  Button,
  Checkbox,
  Field,
  Form,
  InputGroup,
  Options,
  Segmented,
  SelectField,
} from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import {
  SHIRT,
  SLEEVE,
  Sweater,
} from "../../../../packages/ui/src/sweater";
import type { PracticePerson } from "../../../../src/team/coaching/practice-api";
import { shirtColors } from "../../../../src/team/coaching/replay-print";
import type { Side } from "../../../../src/team/coaching/topics";
import type { JerseyColors } from "../../../../src/team/coaching/video-api";
import { Task } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import { GoalieMask } from "../../calendar/signs";
import { plusPaint } from "../film";
import { clothOf } from "../scrimmages/cloth";
import css from "./kits.css?url";
import {
  type Draft,
  type Edit,
  type Game,
  internal,
  kits,
  type Player,
} from "./model";

export const sweaters = shirtColors
  .map((name, id) => ({ id: String(id), name }))
  .slice(1);

type Kit = JerseyColors[Side];
const dyed = (value: string) => /^#[a-f\d]{6}$/i.test(value);
/** Both colors are there. */
export const worn = (kit: Kit) => dyed(kit.primary) && dyed(kit.secondary);
/** Everything film needs to know about one player. */
export const known = (p: Player, session: boolean) =>
  !!p.personId &&
  !!p.role &&
  /^\d{1,2}$/.test(p.number) &&
  (!session || !!p.color);
const dye = (color: string) => ({ "--kt-dye": color }) as CSSProperties;

/** A sweater no color is chosen for, hatched like its empty swatches. */
function Undyed() {
  const hatch = useId();
  return (
    <span className="ui-sweater kt-undyed" aria-hidden="true">
      <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
        <pattern
          id={hatch}
          width="9"
          height="9"
          patternUnits="userSpaceOnUse"
        >
          <rect width="2.6" height="9" />
        </pattern>
        <g fill={`url(#${hatch})`}>
          <path d={SLEEVE} />
          <path d={SLEEVE} transform="translate(200 0) scale(-1 1)" />
          {/* Its own ground, so the sleeves do not show through. */}
          <path className="kt-undyed__ground" d={SHIRT} />
          <path d={SHIRT} />
        </g>
      </svg>
    </span>
  );
}

function Color({
  label,
  value,
  set,
}: {
  label: string;
  value: string;
  set: (value: string) => void;
}) {
  const valid = dyed(value);
  return (
    <div className="kt-dye">
      <InputGroup
        label={label}
        start={
          <input
            type="color"
            aria-label={`Pick ${label.toLowerCase()}`}
            data-empty={!valid || undefined}
            value={valid ? value : "#000000"}
            onChange={(e) => set(e.currentTarget.value)}
          />
        }
      >
        <input
          type="text"
          dir="ltr"
          spellCheck={false}
          autoComplete="off"
          required
          maxLength={7}
          pattern="#[a-fA-F0-9]{6}"
          value={value}
          data-invalid="Choose a color"
          onChange={(e) => {
            const v = e.currentTarget.value.trim();
            set(v && !v.startsWith("#") ? `#${v}` : v);
          }}
        />
      </InputGroup>
      <fieldset className="kt-swatches" aria-label={`${label} colors`}>
        {sweaters.map(({ id, name }) => {
          const color = clothOf(Number(id))?.primary ?? "";
          return (
            <button
              key={id}
              type="button"
              aria-label={name}
              aria-pressed={color === value.toLowerCase()}
              style={dye(color)}
              onClick={() => set(color)}
            />
          );
        })}
      </fieldset>
    </div>
  );
}

/** The page's own form is around a task: nothing sent in here, not even a save
 * that lacks something, may reach it and order the film. */
function Apart({ children }: { children: ReactNode }) {
  return <div onSubmit={(event) => event.stopPropagation()}>{children}</div>;
}

function KitTask({
  side,
  name,
  kit,
  onSave,
  onClose,
}: {
  side: Side;
  name: string;
  kit: Kit;
  onSave: (kit: Kit) => void;
  onClose: () => void;
}) {
  const [now, set] = useState(kit);
  const form = useId();
  const changed =
    now.primary !== kit.primary || now.secondary !== kit.secondary;
  const label = side === "home" ? "Home" : "Away";
  return (
    <Task
      title={name ? `${label}, ${name}` : label}
      paint={plusPaint}
      unsaved={changed}
      onClose={onClose}
      footer={
        <div className="hone-kits kt-foot">
          <Button type="submit" form={form} variant="primary" size="big">
            Save
          </Button>
        </div>
      }
    >
      <Apart>
        <Form
          id={form}
          className="hone-kits kt-task"
          onSubmit={(event) => {
            event.preventDefault();
            if (changed) onSave(now);
            onClose();
          }}
        >
          <div className="kt-band">
            <div>
              {dyed(now.primary) || dyed(now.secondary) ? (
                <Sweater number="" side="front" colors={now} />
              ) : (
                <Undyed />
              )}
            </div>
          </div>
          <fieldset
            className="kt-dye"
            aria-label={name ? `${label}, ${name}` : label}
          >
            <Color
              label="Primary"
              value={now.primary}
              set={(primary) => set({ ...now, primary })}
            />
            <Color
              label="Secondary"
              value={now.secondary}
              set={(secondary) => set({ ...now, secondary })}
            />
          </fieldset>
        </Form>
      </Apart>
    </Task>
  );
}

export function Uniforms({
  draft: d,
  edit,
  team,
  game,
  ours,
  field,
  many,
  open: asked,
  onOpen,
}: {
  draft: Draft;
  edit: Edit;
  team: string;
  game?: Game;
  ours?: JerseyColors;
  /** It fills a block from edge to edge. */
  field?: boolean;
  /** One of several games. */
  many?: boolean;
  /** The colors that are open, where the page opens them too. */
  open?: Side;
  onOpen?: (side?: Side) => void;
}) {
  const [own, setOwn] = useState<Side>();
  const open = onOpen ? asked : own;
  const show = onOpen ?? setOwn;
  if (internal(game)) return null;
  const side = d.side;
  const ready = !game || !!side;
  const nameOf = (s: Side) =>
    !ready
      ? ""
      : game
        ? s === side
          ? team
          : game.opponent || "Opponent"
        : d[s].trim();
  return (
    <section
      className="hone-kits kt-sides"
      aria-label="Game jerseys"
      data-field={field || undefined}
      data-many={many || undefined}
    >
      <Styles href={css} />
      <div className="kt-pair" data-many={many || undefined}>
        {(["home", "away"] as const).map((s) => {
          const kit = d.colors[s];
          const name = nameOf(s);
          const label = s === "home" ? "Home" : "Away";
          return (
            <button
              key={s}
              type="button"
              className="hv-kit"
              data-side={s}
              disabled={!ready}
              aria-label={`${label}${name && `, ${name}`}. Change colors`}
              {...paintProps(
                ready && worn(kit)
                  ? { team: kit.secondary, second: kit.primary }
                  : "steel",
              )}
              onClick={() => show(s)}
            >
              <span className="kt-name">
                <b>{label}</b>
                {name && <span>{name}</span>}
              </span>
              <Sweater
                number=""
                side="front"
                colors={ready ? kit : undefined}
              />
              <span className="kt-dyes">
                {([kit.primary, kit.secondary] as const).map((color, i) => (
                  <i
                    key={i === 0 ? "primary" : "secondary"}
                    data-empty={!ready || !dyed(color) || undefined}
                    style={ready && dyed(color) ? dye(color) : undefined}
                  />
                ))}
                {ready && <SquarePen aria-hidden />}
              </span>
            </button>
          );
        })}
      </div>
      <div className="kt-ask">
        {game && !game.side && (
          <Segmented
            label={`${team} were`}
            required
            options={[
              { value: "home", label: "Home" },
              { value: "away", label: "Away" },
            ]}
            value={side ?? ""}
            onValueChange={(v) => {
              const next = v === "home" ? "home" : "away";
              edit({
                side: next,
                colors: kits(next, ours),
                kitsConfirmed: false,
              });
            }}
          />
        )}
        {ready && (
          <Checkbox
            label="Confirm sides and colors worn in this game"
            required
            disabled={!worn(d.colors.home) || !worn(d.colors.away)}
            checked={d.kitsConfirmed}
            onCheckedChange={(kitsConfirmed) => edit({ kitsConfirmed })}
          />
        )}
      </div>
      {open && ready && (
        <KitTask
          key={open}
          side={open}
          name={nameOf(open)}
          kit={d.colors[open]}
          onSave={(kit) =>
            edit({
              colors: { ...d.colors, [open]: kit },
              kitsConfirmed: false,
            })
          }
          onClose={() => show(undefined)}
        />
      )}
    </section>
  );
}

/** One player: who, the number, and the role or the sweater. */
export function PlayerForm({
  id,
  place,
  people,
  game,
  colors,
  player: p,
  set,
  onSave,
}: {
  id: string;
  /** Counted from one. */
  place: number;
  /** Those who are not linked yet, and this one. */
  people: PracticePerson[];
  game: Game;
  /** What this team wore. */
  colors?: Kit;
  player: Player;
  set: (player: Player) => void;
  onSave: () => void;
}) {
  const skaters = game.kind === "scrimmage";
  const session = internal(game);
  const update = (patch: Partial<Player>) => set({ ...p, ...patch });
  return (
    <Form
      id={id}
      className="hone-kits kt-task"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div className="kt-band" data-low>
        <div>
          <Sweater
            number={p.number}
            name={people.find((person) => person.id === p.personId)?.name}
            colors={session ? clothOf(p.color) : colors}
          />
        </div>
      </div>
      <div className="kt-who">
        <SelectField
          label={`Player ${place}`}
          value={p.personId}
          required
          empty={p.personId ? undefined : "Choose player"}
          options={people.map((person) => ({
            value: person.id,
            label: person.name,
          }))}
          onValueChange={(personId) => {
            const number = people.find(
              (person) => person.id === personId,
            )?.number;
            update({
              personId,
              color: undefined,
              number:
                number && /^\d{1,2}$/.test(number)
                  ? String(Number(number))
                  : "",
              role: skaters ? "skater" : "",
            });
          }}
        />
        <Field label="Number">
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]{1,2}"
            data-invalid="Use 0 to 99, or 00."
            maxLength={2}
            autoComplete="off"
            required
            value={p.number}
            onChange={(e) => update({ number: e.currentTarget.value })}
          />
        </Field>
      </div>
      {!skaters && (
        <Segmented
          label="Role"
          hideLabel
          required
          value={p.role}
          options={[
            { value: "skater", label: "Skater" },
            { value: "goalie", label: "Goalie" },
          ]}
          onValueChange={(role) =>
            update({ role: role === "goalie" ? "goalie" : "skater" })
          }
        />
      )}
      {session && (
        <Field label="Sweater color">
          <Options
            required
            empty="Choose color"
            options={sweaters}
            value={p.color ?? ""}
            onChange={(e) =>
              update({ color: Number(e.currentTarget.value) || undefined })
            }
          />
        </Field>
      )}
    </Form>
  );
}

function PlayerTask({
  before,
  onSave,
  onRemove,
  onClose,
  ...rest
}: {
  before?: Player;
  onSave: (player: Player) => void;
  onRemove: () => void;
  onClose: () => void;
  place: number;
  people: PracticePerson[];
  game: Game;
  colors?: Kit;
}) {
  const start: Player = before ?? {
    personId: "",
    number: "",
    role: rest.game.kind === "scrimmage" ? "skater" : "",
  };
  const [now, set] = useState(start);
  const form = useId();
  const changed = (["personId", "number", "role", "color"] as const).some(
    (key) => now[key] !== start[key],
  );
  const name = rest.people.find((p) => p.id === before?.personId)?.name;
  return (
    <Task
      title={name ? `${name}, ${Number(before?.number)}` : "Link player"}
      paint={plusPaint}
      sign={name ? undefined : <UserPlus />}
      unsaved={changed}
      onClose={onClose}
      footer={
        <div className="hone-kits kt-foot">
          <Button type="submit" form={form} variant="primary" size="big">
            Save
          </Button>
          {before && (
            <Actions>
              <Action
                sign={<Trash2 />}
                aria-label={`Remove player ${rest.place}`}
                onClick={onRemove}
              >
                Remove
              </Action>
            </Actions>
          )}
        </div>
      }
    >
      <Apart>
        <PlayerForm
          {...rest}
          id={form}
          player={now}
          set={set}
          onSave={() => {
            if (changed) onSave(now);
            onClose();
          }}
        />
      </Apart>
    </Task>
  );
}

export function PlayerLinks({
  roster,
  draft: d,
  edit,
  game,
  open: asked,
  onOpen,
  main,
}: {
  roster: PracticePerson[];
  draft: Draft;
  edit: Edit;
  game: Game;
  /** The player who is open, where the page opens one too. */
  open?: number;
  onOpen?: (place?: number) => void;
  /** The one button of the job. What else can be done stands under it. */
  main?: ReactNode;
}) {
  const [own, setOwn] = useState<number>();
  const open = onOpen ? asked : own;
  const show = onOpen ?? setOwn;
  const list = useRef<HTMLElement>(null);
  if (!roster.length) return null;
  const skaters = game.kind === "scrimmage";
  const session = internal(game);
  const set = (players: Player[]) => edit({ players, playersConfirmed: false });
  const selected = d.players.map((p) => p.personId);
  const colors = session ? undefined : d.colors[d.side ?? "home"];
  // The sweater that was pressed is gone.
  const toAdd = () =>
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        list.current
          ?.querySelector<HTMLButtonElement>("button[data-add]")
          ?.focus();
    });
  return (
    <section
      ref={list}
      className="hone-kits kt-players"
      aria-label={skaters ? "Skater numbers" : "Player numbers"}
    >
      <Styles href={css} />
      {d.players.length ? (
        <ul className="kt-wall">
          {d.players.map((p, i) => {
            const name =
              roster.find((r) => r.id === p.personId)?.name ?? "Player";
            const goalie = p.role === "goalie";
            return (
              <li key={p.personId}>
                <button
                  type="button"
                  aria-label={`Edit player ${i + 1}: ${name}, ${p.number}${goalie ? ", Goalie" : ""}`}
                  onClick={() => show(i)}
                >
                  <Sweater
                    number={p.number}
                    colors={session ? clothOf(p.color) : colors}
                  />
                  <b>
                    {name}
                    {goalie && <GoalieMask />}
                  </b>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="kt-none">
          <Sweater number="" colors={colors} />
          <p>No numbers</p>
        </div>
      )}
      {d.players.length > 0 && (
        <Checkbox
          label={
            skaters
              ? "Confirm these skaters, numbers and colors"
              : session
                ? "Confirm these players, numbers, colors and roles"
                : "Confirm these players, numbers and roles"
          }
          checked={d.playersConfirmed}
          disabled={!d.players.every((p) => known(p, session))}
          required
          onCheckedChange={(playersConfirmed) => edit({ playersConfirmed })}
        />
      )}
      {main}
      <Actions>
        <Action
          sign={<UserPlus />}
          data-add=""
          disabled={d.players.length >= Math.min(roster.length, 50)}
          onClick={() => show(d.players.length)}
        >
          Link player
        </Action>
        {d.players.length > 1 && (
          <Action
            sign={<X />}
            aria-label="Clear all players"
            onClick={() => {
              set([]);
              toAdd();
            }}
          >
            Clear all
          </Action>
        )}
      </Actions>
      {open !== undefined && (
        <PlayerTask
          key={open}
          before={d.players[open]}
          place={open + 1}
          people={roster.filter(
            (person) =>
              person.id === selected[open] || !selected.includes(person.id),
          )}
          game={game}
          colors={colors}
          onSave={(player) =>
            set(
              open < d.players.length
                ? d.players.map((p, i) => (i === open ? player : p))
                : [...d.players, player],
            )
          }
          onRemove={() => {
            set(d.players.filter((_, i) => i !== open));
            show(undefined);
            toAdd();
          }}
          onClose={() => show(undefined)}
        />
      )}
    </section>
  );
}
