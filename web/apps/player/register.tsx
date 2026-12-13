import { useRef, useState } from "react";
import { moduleOn } from "../../../src/core/module-registry";
import { HOLLOW_CATALOG } from "../../../src/hollows";
import { Crest, clubCrest, JerseyDisc } from "../../brand";
import {
  Button,
  Field,
  Form,
  Modal,
  Notice,
  RingImage,
  SelectField,
  Sheet,
} from "../../ui";
import { useWorkspace } from "../../workspace";
import type { PlayerMe } from "./api";
import { profileTeams, useProfileWrite, useTabletUp } from "./shared";

const CUSTOM = "custom";
const NONE = "none";

/** Locked numbers are checked against the current roster by the same transaction as the save. */
export function RegisterDialog({
  me,
  onClose,
}: {
  me: PlayerMe;
  onClose: () => void;
}) {
  const Dialog = useTabletUp() ? Modal : Sheet;
  const { busy, write, reload } = useProfileWrite();
  const sharpening = moduleOn(useWorkspace(), "sharpening");
  const saved = me.registration;
  const memberships = saved.memberships ?? [];
  const expectedMemberships = memberships.map(({ id, numeral }) => ({
    id,
    numeral,
  }));
  const signature = JSON.stringify(expectedMemberships);
  const [reviewed, setReviewed] = useState(signature);
  const [refreshing, setRefreshing] = useState(false);
  const stale = reviewed !== signature;
  const needsTeam = !memberships.length;
  const needsNumber = needsTeam || memberships.some((team) => !team.numeral);
  const [name, setName] = useState(saved.name);
  const [number, setNumber] = useState(saved.number);
  const [team, setTeam] = useState(saved.teamId ?? CUSTOM);
  const selected = saved.teams.some((row) => row.id === team) ? team : CUSTOM;
  const [custom, setCustom] = useState(saved.customTeam);
  const [hollow, setHollow] = useState(saved.hollow ?? NONE);
  const [failure, setFailure] = useState<string>();
  const owner = useRef<HTMLInputElement>(null);
  const working = busy !== null || refreshing;
  const title = me.registered ? "Edit profile" : "Register";
  const form = "player-register";
  const teams = profileTeams(me);
  const footer = (
    <>
      <Button onClick={onClose} disabled={working}>
        Cancel
      </Button>
      {stale ? (
        <Button
          key="review"
          type="button"
          variant="primary"
          disabled={working}
          onClick={() => {
            setReviewed(signature);
            setFailure(undefined);
            owner.current?.focus();
          }}
        >
          Review changes
        </Button>
      ) : (
        <Button
          key="save"
          type="submit"
          form={form}
          variant="primary"
          disabled={working}
        >
          {me.registered ? "Save" : "Register"}
        </Button>
      )}
    </>
  );
  return (
    <Dialog title={title} onClose={onClose} busy={working} footer={footer}>
      <Form
        id={form}
        className="player-register"
        onSubmit={async (event) => {
          event.preventDefault();
          if (working || stale) return;
          setFailure(undefined);
          const outcome = await write(
            "register",
            "register",
            {
              name: name.trim(),
              expectedMemberships,
              ...(needsNumber ? { number: number.trim() } : {}),
              ...(needsTeam ? { teamId: selected } : {}),
              ...(needsTeam && selected === CUSTOM
                ? { customTeam: custom.trim() }
                : {}),
              ...(sharpening
                ? { hollow: hollow === NONE ? null : hollow }
                : {}),
            },
            { inlineFailure: true },
          );
          if (outcome.ok) {
            outcome.notify(me.registered ? "Profile saved." : "Registered.");
            onClose();
          } else if (
            outcome.kind === "failed" &&
            outcome.field === "expectedMemberships"
          ) {
            setReviewed("");
            setRefreshing(true);
            try {
              await reload();
            } finally {
              setRefreshing(false);
            }
          } else setFailure(outcome.message);
        }}
      >
        {stale && (
          <Notice tone="warning">
            Your teams changed. Check your jersey number.
          </Notice>
        )}
        <div className="player-register__name">
          <Field label="Name">
            <input
              ref={owner}
              name="name"
              autoComplete="name"
              maxLength={80}
              required
              pattern=".*\S.*"
              data-invalid="Enter your name."
              disabled={working}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          {needsNumber && (
            <div data-tour="player-jersey">
              <Field label="Jersey number">
                <input
                  name="number"
                  inputMode="numeric"
                  maxLength={2}
                  pattern="\d{1,2}"
                  data-invalid="Enter 0–99 or 00."
                  required
                  disabled={working}
                  value={number}
                  onChange={(event) => setNumber(event.target.value)}
                />
              </Field>
            </div>
          )}
        </div>
        {!!memberships.length && (
          <ul
            data-tour="player-memberships"
            className="player-register__teams"
            aria-label="My teams"
          >
            {memberships.map((team) => (
              <li key={team.id}>
                <Crest
                  team={clubCrest(
                    teams.find((row) => row.id === team.id) ?? team,
                  )}
                  size={32}
                  decorative
                />
                <b>{team.name}</b>
                {team.numeral && <JerseyDisc number={team.numeral} size={32} />}
              </li>
            ))}
          </ul>
        )}
        {needsTeam && (
          <div data-tour="player-team">
            <SelectField
              label="Team"
              options={[
                ...saved.teams.map((entry) => ({
                  value: entry.id,
                  label: entry.name,
                })),
                { value: CUSTOM, label: "Other / Independent" },
              ]}
              value={selected}
              disabled={working}
              onValueChange={setTeam}
              required
            />
          </div>
        )}
        {needsTeam && selected === CUSTOM && (
          <Field label="Custom team">
            <input
              name="customTeam"
              maxLength={80}
              value={custom}
              disabled={working}
              onChange={(event) => setCustom(event.target.value)}
            />
          </Field>
        )}
        {sharpening && (
          <SelectField
            label="Preferred hollow"
            options={[
              { value: NONE, label: "No preference" },
              ...saved.hollows.map((entry) => {
                const ring = HOLLOW_CATALOG.find(
                  (item) => item.id === entry.id,
                );
                return {
                  value: entry.id,
                  label: entry.label,
                  content: ring ? (
                    <span className="hollow-value">
                      <RingImage ring={ring} />
                      {entry.label}
                    </span>
                  ) : undefined,
                };
              }),
            ]}
            value={hollow}
            disabled={working}
            onValueChange={setHollow}
          />
        )}
        <p className="player-register__who">
          Teammates see your name and number.
          {sharpening ? " Sharpeners see your hollow." : null}
        </p>
        {failure && <Notice tone="error">{failure}</Notice>}
      </Form>
    </Dialog>
  );
}
