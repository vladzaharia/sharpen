import { useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  CheckboxGroup,
  Field,
  Form,
  Modal,
  Notice,
  Options,
} from "../../../../packages/ui/src";
import type {
  ScrimmageChange,
  ScrimmageHistory,
} from "../../../../src/team/coaching/scrimmage-types";
import { dateLabel, plural } from "../../../team/format";
import { label } from "../practice/session";
import styles from "./link.css?url";

type Props = {
  history: ScrimmageHistory;
  date: string;
  number: number;
  write: (body: ScrimmageChange) => Promise<boolean>;
  busy: boolean;
};

export function jerseyTarget({
  history,
  date,
  number,
}: Pick<Props, "history" | "date" | "number">) {
  const { version, roster, sessions } = history;
  if (!version || !roster) return;
  const rows = sessions.flatMap((s) => {
    if (!s.links || !s.skaters.some((p) => p.number === number)) return [];
    const assignment = s.links.find((link) => link.number === number);
    return [
      {
        date: s.date,
        owner: assignment?.personId,
        withheld: assignment?.withheld,
        taken: s.links.map((link) => link.personId),
      },
    ];
  });
  const current = rows.find((row) => row.date === date);
  if (!current) return;
  const { owner } = current;
  const name = roster.find((p) => p.id === owner)?.name;
  const choices = roster
    .filter((p) => !current.taken.includes(p.id))
    .map((p) => ({ id: p.id, name: p.name, option: label(p) }));
  // A removal can only apply to this same person's assignments. Adding a
  // player never replaces an assignment, even on an additional date.
  const dates = [
    current,
    ...rows.filter((row) => row.date !== date && row.owner === owner),
  ];
  return {
    version,
    number,
    owner,
    name,
    choices,
    dates,
    withheld: current.withheld,
  };
}

type Target = NonNullable<ReturnType<typeof jerseyTarget>>;
type Selection = {
  player: string;
  dates: string[];
  confirmed: boolean;
};

export function jerseyReview(
  opened: Target,
  current: Target,
  selection: Selection,
) {
  const stale = JSON.stringify(opened) !== JSON.stringify(current);
  const { version, number, owner, choices, dates } = opened;
  const player = choices.find((p) => p.id === selection.player);
  const options = dates.map(({ date, taken }) => ({
    value: date,
    label: `${dateLabel(date)}, ${date.slice(0, 4)}`,
    disabled: !owner && taken.includes(selection.player),
  }));
  const valid =
    !stale &&
    (owner ? !selection.player : !!player) &&
    selection.dates.length > 0 &&
    new Set(selection.dates).size === selection.dates.length &&
    selection.dates.every((date) =>
      options.some((o) => o.value === date && !o.disabled),
    );
  const who = (owner ? opened.name : player?.name) || "the player";
  const action = owner
    ? `Remove #${number}’s shifts from`
    : `Add #${number}’s shifts to`;
  const consequence = `${action} ${who}’s history for ${plural(selection.dates.length, "scrimmage")}`;
  const body: ScrimmageChange | undefined =
    valid && selection.confirmed
      ? {
          action: "scrimmage-link",
          version,
          number,
          person: owner ? null : selection.player,
          dates: selection.dates,
        }
      : undefined;
  return { stale, options, valid, consequence, body };
}

export function LinkJersey(props: Props) {
  const target = jerseyTarget(props);
  if (!target) return null;
  return (
    <Picker key={`${props.date}/${props.number}`} {...props} target={target} />
  );
}

function Picker({
  target,
  busy,
  date,
  number,
  write,
}: Props & { target: Target }) {
  const [opened, setOpened] = useState<Target>();
  const [selection, setSelection] = useState<Selection>({
    player: "",
    dates: [date],
    confirmed: false,
  });
  const [saving, setSaving] = useState(false);
  const [expired, setExpired] = useState(false);
  const [failed, setFailed] = useState(false);
  const locked = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const pending = busy || saving;
  const trigger = target.owner
    ? `Unlink ${target.name || "player"}`
    : "Link player";
  const review = opened && jerseyReview(opened, target, selection);
  // A late response from an older request must not revive a stale confirmation.
  useLayoutEffect(() => {
    if (review?.stale) setExpired(true);
  }, [review?.stale]);
  const close = () => {
    if (!pending && !locked.current) setOpened(undefined);
  };
  async function save() {
    if (!review?.body || expired || pending || locked.current) return;
    locked.current = true;
    setSaving(true);
    setFailed(false);
    try {
      if (await write(review.body)) setOpened(undefined);
    } catch {
      setFailed(true);
    } finally {
      setSelection({ ...selection, confirmed: false });
      locked.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      {styles && (
        <link rel="stylesheet" href={styles} precedence="hone-jersey" />
      )}
      {target.withheld && (
        <Notice tone="warning">Jersey link excluded from coaching.</Notice>
      )}
      <Button
        className="hs-jersey-trigger"
        aria-label={`${trigger} ${target.owner ? "from" : "to"} #${number}`}
        aria-haspopup="dialog"
        // The modal makes the opener inert. Keep it focusable while the
        // dialog closes so WebKit can return to this jersey after a save.
        disabled={
          !opened && (pending || (!target.owner && !target.choices.length))
        }
        onClick={() => {
          if (opened || pending) return;
          setSelection({ player: "", dates: [date], confirmed: false });
          setFailed(false);
          setExpired(false);
          setOpened(target);
        }}
      >
        {trigger}
      </Button>
      {opened && review && (
        <Modal
          title={`Jersey #${number}`}
          busy={pending}
          initialFocus={opened.owner ? cancel : undefined}
          onClose={close}
          footer={
            <>
              <Button ref={cancel} disabled={pending} onClick={close}>
                Cancel
              </Button>
              <Button
                variant={opened.owner ? "danger" : "primary"}
                disabled={pending || expired || !review.body}
                onClick={save}
              >
                {opened.owner ? "Remove link" : "Link jersey"}
              </Button>
            </>
          }
        >
          {expired || review.stale ? (
            <Notice tone="warning">
              Scrimmages changed. Open the jersey again.
            </Notice>
          ) : (
            <Form
              className="hs-jersey-form"
              onSubmit={(e) => e.preventDefault()}
            >
              {!opened.owner && (
                <Field label="Player">
                  <Options
                    empty="Choose player"
                    value={selection.player}
                    options={opened.choices.map((p) => ({
                      id: p.id,
                      name: p.option,
                    }))}
                    disabled={pending}
                    onChange={(e) =>
                      setSelection({
                        player: e.currentTarget.value,
                        dates: [date],
                        confirmed: false,
                      })
                    }
                  />
                </Field>
              )}
              <CheckboxGroup
                label="Scrimmages"
                options={review.options}
                value={selection.dates}
                disabled={pending || (!opened.owner && !selection.player)}
                onValueChange={(dates) =>
                  setSelection({ ...selection, dates, confirmed: false })
                }
              />
              <Checkbox
                label={review.consequence}
                disabled={pending || !review.valid}
                checked={selection.confirmed}
                onCheckedChange={(confirmed) =>
                  setSelection({ ...selection, confirmed })
                }
              />
              {failed && (
                <Notice tone="error">Couldn’t save the link. Try again.</Notice>
              )}
            </Form>
          )}
        </Modal>
      )}
    </>
  );
}
