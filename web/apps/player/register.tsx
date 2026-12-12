import { useState } from "react";
import { JerseyDisc } from "../../brand";
import { Button, Field, Form, Modal, SelectField, Sheet } from "../../ui";
import type { PlayerMe } from "./api";
import { useTabletUp, useWrite } from "./shared";
import "./css/register.css";

const CUSTOM = "custom";
const NONE = "none";

/** Register, or edit what was registered: the fields of the Discord form, saved by the same rules. */
export function RegisterDialog({
  me,
  onClose,
}: {
  me: PlayerMe;
  onClose: () => void;
}) {
  const wide = useTabletUp();
  const { busy, write } = useWrite();
  const saved = me.registration;
  const memberships = saved.memberships ?? [];
  const needsTeam = !memberships.length;
  const needsNumber = needsTeam || memberships.some((team) => !team.numeral);
  const [name, setName] = useState(saved.name);
  const [number, setNumber] = useState(saved.number);
  const [team, setTeam] = useState(
    saved.teamId ??
      (saved.customTeam || !me.registered
        ? CUSTOM
        : (saved.teams[0]?.id ?? CUSTOM)),
  );
  const [custom, setCustom] = useState(saved.customTeam);
  const [hollow, setHollow] = useState(saved.hollow ?? NONE);
  const working = busy !== null;
  const title = me.registered ? "Edit profile" : "Register";
  const form = "player-register";
  const footer = (
    <>
      <Button onClick={onClose} disabled={working}>
        Go back
      </Button>
      <Button type="submit" form={form} variant="primary" disabled={working}>
        {me.registered ? "Save" : "Register"}
      </Button>
    </>
  );
  const body = (
    <Form
      id={form}
      className="player-register"
      onSubmit={async (event) => {
        event.preventDefault();
        const outcome = await write("register", "register", {
          name: name.trim(),
          ...(needsNumber ? { number: number.trim() } : {}),
          ...(needsTeam ? { teamId: team } : {}),
          ...(needsTeam && team === CUSTOM
            ? { customTeam: custom.trim() }
            : {}),
          hollow: hollow === NONE ? null : hollow,
        });
        if (outcome.ok) {
          outcome.notify(me.registered ? "Profile saved." : "Registered.");
          onClose();
        }
      }}
    >
      <div className="player-register__name">
        <Field label="Name">
          <input
            name="name"
            autoComplete="name"
            maxLength={80}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        {needsNumber ? (
          <Field label="Jersey number">
            <input
              name="number"
              inputMode="numeric"
              maxLength={2}
              pattern="\d{1,2}"
              required
              value={number}
              onChange={(event) => setNumber(event.target.value)}
            />
          </Field>
        ) : null}
      </div>
      {memberships.length ? (
        <ul className="player-register__teams" aria-label="My teams">
          {memberships.map((team) => (
            <li key={team.id}>
              <b>{team.name}</b>
              {team.numeral ? (
                <JerseyDisc number={team.numeral} size={32} />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {needsTeam ? (
        <SelectField
          label="Team"
          options={[
            ...saved.teams.map((entry) => ({
              value: entry.id,
              label: entry.name,
            })),
            { value: CUSTOM, label: "Other / Independent" },
          ]}
          value={team}
          onValueChange={setTeam}
          required
        />
      ) : null}
      {needsTeam && team === CUSTOM ? (
        <Field label="Custom team">
          <input
            name="customTeam"
            maxLength={80}
            value={custom}
            onChange={(event) => setCustom(event.target.value)}
          />
        </Field>
      ) : null}
      <SelectField
        label="Hollow"
        options={[
          { value: NONE, label: "No preference" },
          ...saved.hollows.map((entry) => ({
            value: entry.id,
            label: entry.label,
          })),
        ]}
        value={hollow}
        onValueChange={setHollow}
      />
      <p className="player-register__who">
        Teammates and Sharpeners see these.
      </p>
    </Form>
  );
  return wide ? (
    <Modal title={title} onClose={onClose} busy={working} footer={footer}>
      {body}
    </Modal>
  ) : (
    <Sheet title={title} onClose={onClose} busy={working} footer={footer}>
      {body}
    </Sheet>
  );
}
