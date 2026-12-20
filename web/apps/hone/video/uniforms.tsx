import {
  Button,
  Checkbox,
  Field,
  InputGroup,
  Options,
  Segmented,
  SelectField,
} from "../../../../packages/ui/src";
import type { PracticePerson } from "../../../../src/team/coaching/practice-api";
import { shirtColors } from "../../../../src/team/coaching/replay-print";
import type { Side } from "../../../../src/team/coaching/topics";
import type { JerseyColors } from "../../../../src/team/coaching/video-api";
import {
  type Draft,
  type Edit,
  type Game,
  internal,
  kits,
  type Player,
} from "./model";

const sweaters = shirtColors
  .map((name, id) => ({ id: String(id), name }))
  .slice(1);

function Color({
  label,
  value,
  set,
}: {
  label: string;
  value: string;
  set: (value: string) => void;
}) {
  const valid = /^#[a-f\d]{6}$/i.test(value);
  return (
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
        placeholder="#RRGGBB"
        value={value}
        data-invalid="Choose a color or enter six hex digits."
        onChange={(e) => {
          const v = e.currentTarget.value.trim();
          set(v && !v.startsWith("#") ? `#${v}` : v);
        }}
      />
    </InputGroup>
  );
}

export function Uniforms({
  draft: d,
  edit,
  team,
  game,
  ours,
}: {
  draft: Draft;
  edit: Edit;
  team: string;
  game?: Game;
  ours?: JerseyColors;
}) {
  if (internal(game)) return null;
  const side = d.side;
  const change = (side: Side, key: "primary" | "secondary", value: string) =>
    edit({
      colors: { ...d.colors, [side]: { ...d.colors[side], [key]: value } },
      kitsConfirmed: false,
    });
  return (
    <section className="hv-stack hv-rule">
      <h3>Game jerseys</h3>
      {game && !game.side && (
        <Segmented
          label={team}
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
      {(!game || side) && (
        <>
          <div className="hv-kits">
            {(["home", "away"] as const).map((s) => {
              const name = game
                ? s === side
                  ? team
                  : game.opponent || "Opponent"
                : d[s].trim();
              const label = s === "home" ? "Home" : "Away";
              return (
                <fieldset key={s} className="hv-kit">
                  <legend>
                    {label}
                    {name && ` · ${name}`}
                  </legend>
                  <div className="hv-pair">
                    <Color
                      label="Primary"
                      value={d.colors[s].primary}
                      set={(v) => change(s, "primary", v)}
                    />
                    <Color
                      label="Secondary"
                      value={d.colors[s].secondary}
                      set={(v) => change(s, "secondary", v)}
                    />
                  </div>
                </fieldset>
              );
            })}
          </div>
          <Checkbox
            label="Confirm sides and colors worn in this game"
            required
            checked={d.kitsConfirmed}
            onCheckedChange={(kitsConfirmed) => edit({ kitsConfirmed })}
          />
        </>
      )}
    </section>
  );
}

export function PlayerLinks({
  roster,
  draft: d,
  edit,
  game,
}: {
  roster: PracticePerson[];
  draft: Draft;
  edit: Edit;
  game: Game;
}) {
  if (!roster.length) return null;
  const skaters = game.kind === "scrimmage";
  const session = internal(game);
  const set = (players: Player[]) => edit({ players, playersConfirmed: false });
  const selected = d.players.map((p) => p.personId);
  return (
    <section className="hv-stack hv-rule">
      <div className="hv-line">
        <h3>{skaters ? "Skater numbers" : "Player numbers"}</h3>
        <Button
          variant="quiet"
          disabled={
            d.players.length >= Math.min(roster.length, 50) ||
            selected.includes("")
          }
          onClick={() =>
            set([
              ...d.players,
              { personId: "", number: "", role: skaters ? "skater" : "" },
            ])
          }
        >
          Link player
        </Button>
      </div>
      {d.players.map((p, i) => {
        const choices = roster.filter(
          (person) => p.personId === person.id || !selected.includes(person.id),
        );
        const update = (patch: Partial<Player>) =>
          set(
            d.players.map((item, index) =>
              index === i ? { ...item, ...patch } : item,
            ),
          );
        return (
          <div
            className={
              skaters ? "hv-stack hv-entry hv-skaters" : "hv-stack hv-entry"
            }
            key={p.personId}
          >
            <div className="hv-player">
              <SelectField
                label={`Player ${i + 1}`}
                value={p.personId}
                required
                empty={p.personId ? undefined : "Choose player"}
                options={choices.map((person) => ({
                  value: person.id,
                  label: person.name,
                }))}
                onValueChange={(personId) => {
                  const number = choices.find(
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
                  maxLength={2}
                  required
                  value={p.number}
                  onChange={(e) => update({ number: e.currentTarget.value })}
                />
              </Field>
              {session && (
                <Field label="Sweater color" className="hv-sweater">
                  <Options
                    required
                    empty="Choose color"
                    options={sweaters}
                    value={p.color ?? ""}
                    onChange={(e) =>
                      update({
                        color: Number(e.currentTarget.value) || undefined,
                      })
                    }
                  />
                </Field>
              )}
            </div>
            <div className="hv-line">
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
              <Button
                variant="quiet"
                aria-label={`Remove player ${i + 1}`}
                onClick={() => set(d.players.filter((player) => player !== p))}
              >
                Remove
              </Button>
            </div>
          </div>
        );
      })}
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
          required
          onCheckedChange={(playersConfirmed) => edit({ playersConfirmed })}
        />
      )}
    </section>
  );
}
