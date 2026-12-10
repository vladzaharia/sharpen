import { useEffect, useState } from "react";
import {
  Button,
  Field,
  Form,
  Modal,
  SelectField,
  Sheet,
  toast,
} from "../../ui";
import type { PlayerMe } from "./api";
import { useWrite } from "./shared";
import "./css/register.css";

const CUSTOM = "custom";
const NONE = "none";

/** Phone: a sheet. Tablet and up: a modal. */
function useWide() {
  const query = "(min-width: 48rem)";
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setWide(list.matches);
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, []);
  return wide;
}

/** Register, or edit what was registered: the fields of the Discord form, saved by the same rules. */
export function RegisterDialog({
  me,
  onClose,
}: {
  me: PlayerMe;
  onClose: () => void;
}) {
  const wide = useWide();
  const { busy, write } = useWrite();
  const saved = me.registration;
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
          number: number.trim(),
          teamId: team,
          ...(team === CUSTOM ? { customTeam: custom.trim() } : {}),
          hollow: hollow === NONE ? null : hollow,
        });
        if (outcome.ok) {
          toast(me.registered ? "Profile saved." : "Registered.");
          onClose();
        }
      }}
    >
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
      {team === CUSTOM ? (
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
