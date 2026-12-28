import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  CheckboxGroup,
  type ChoiceOption,
  Field,
  Form,
  Notice,
  Options,
  RadioGroup,
  Sweater,
} from "../../../../packages/ui/src";
import { refusalWords } from "../../../../packages/ui/src/states";
import { dayOfDate, gameDateTime } from "../../../../src/core/game-clock";
import {
  shirtColors,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import type {
  ScrimmageChange,
  ScrimmageHistory,
} from "../../../../src/team/coaching/scrimmage-types";
import { filmFacts } from "../../../../src/team/film-facts";
import { Task } from "../../../shell/side";
import { plural } from "../../../team/format";
import { label } from "../practice/session";
import { clothOf } from "../scrimmages/cloth";
import { Figures } from "./figures";

const today = () => gameDateTime(Date.now() / 1000);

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
        automatic: assignment?.automatic,
        withheld: assignment?.withheld,
        sweater: assignment?.sweater,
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
    automatic: current.automatic,
    choices,
    dates,
    withheld: current.withheld,
    sweater: owner && name && !current.withheld ? current.sweater : undefined,
  };
}

type Target = NonNullable<ReturnType<typeof jerseyTarget>>;
type Selection = {
  player: string;
  dates: string[];
  confirmed: boolean;
  sweater?: string;
};

export function jerseyReview(
  opened: Target,
  current: Target,
  selection: Selection,
) {
  const stale = JSON.stringify(opened) !== JSON.stringify(current);
  const { version, number, owner, choices, dates } = opened;
  if (selection.sweater !== undefined) {
    const { sweater } = opened;
    const options: ChoiceOption[] = (sweater?.colors ?? [])
      .filter(validColor)
      .map((color) => ({
        value: String(color),
        label: shirtColors[color] ?? "",
        disabled: !opened.automatic && color === sweater?.color,
      }));
    if (sweater?.color !== undefined)
      options.push({
        value: "clear",
        label: `Clear ${shirtColors[sweater.color]}`,
        disabled: false,
      });
    const date = dates[0]?.date;
    const valid =
      !stale &&
      !!owner &&
      !selection.player &&
      !!date &&
      selection.dates.length === 1 &&
      selection.dates[0] === date &&
      options.some((o) => !o.disabled && o.value === selection.sweater);
    const color =
      selection.sweater === "clear" ? null : Number(selection.sweater);
    const consequence =
      color === null
        ? opened.automatic
          ? "Clear the suggested sweater for this scrimmage"
          : "Stop using this sweater for draft pairings"
        : "Use this sweater in draft pairings";
    const body: ScrimmageChange | undefined =
      valid && selection.confirmed
        ? {
            action: "scrimmage-link",
            version,
            number,
            person: owner,
            dates: [date],
            sweater: color,
            confirmed: true,
          }
        : undefined;
    return { stale, options, valid, consequence, body };
  }
  const player = choices.find((p) => p.id === selection.player);
  const options = dates.map(({ date, taken }) => ({
    value: date,
    label: dayOfDate(date, today()),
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
  history,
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
  const [failed, setFailed] = useState<Error>();
  const locked = useRef(false);
  const form = useId();
  const pending = busy || saving;
  const skater = history.sessions
    .find((s) => s.date === date)
    ?.skaters.find((s) => s.number === number);
  const trigger = target.owner
    ? `Unlink ${target.name || "player"}`
    : "Link player";
  const sweater = selection.sweater !== undefined;
  const review = opened && jerseyReview(opened, target, selection);
  const sweaterLabel =
    target.sweater?.color === undefined
      ? "Choose sweater"
      : target.automatic
        ? `Review, ${shirtColors[target.sweater.color]?.toLowerCase()}`
        : `Sweater, ${shirtColors[target.sweater.color]?.toLowerCase()}`;
  function open(color: boolean) {
    if (opened || pending) return;
    setSelection({
      player: "",
      dates: [date],
      confirmed: false,
      ...(color && { sweater: "" }),
    });
    setFailed(undefined);
    setExpired(false);
    setOpened(target);
  }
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
    setFailed(undefined);
    try {
      if (await write(review.body)) setOpened(undefined);
    } catch (error) {
      setFailed(error as Error);
    } finally {
      setSelection({ ...selection, confirmed: false });
      locked.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      {target.withheld && (
        <Notice tone="warning">Jersey link excluded from coaching.</Notice>
      )}
      <div className="hone-scrimmage__duo">
        <Button
          aria-label={`${trigger} ${target.owner ? "from" : "to"} #${number}`}
          aria-haspopup="dialog"
          // The task makes the opener inert. Keep it focusable while the
          // task closes so WebKit can return to this jersey after a save.
          disabled={
            !opened && (pending || (!target.owner && !target.choices.length))
          }
          onClick={() => open(false)}
        >
          {trigger}
        </Button>
        {target.sweater && (
          <Button
            aria-label={`${sweaterLabel} for #${number}`}
            aria-haspopup="dialog"
            disabled={!opened && pending}
            onClick={() => open(true)}
          >
            {sweaterLabel}
          </Button>
        )}
      </div>
      {opened && review && (
        <Task
          title={`${sweater ? "Sweater" : "Jersey"} #${number}`}
          paint="plus"
          fact={dayOfDate(date, today())}
          busy={pending}
          onClose={close}
          footer={
            <>
              <Button
                size="big"
                data-landing={opened.owner ? "" : undefined}
                disabled={pending}
                onClick={close}
              >
                Cancel
              </Button>
              <Button
                variant={opened.owner && !sweater ? "danger" : "primary"}
                size="big"
                type="submit"
                form={form}
                disabled={pending || expired || !review.body}
              >
                {sweater
                  ? selection.sweater === "clear"
                    ? "Clear sweater"
                    : "Confirm sweater"
                  : opened.owner
                    ? "Remove link"
                    : "Link jersey"}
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
              className="hone-scrimmage__form"
              id={form}
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              {skater && (
                <div className="hone-scrimmage__both">
                  <Figures
                    items={[
                      { label: "On the ice", value: filmFacts(skater).ice },
                      {
                        label: skater.shifts === 1 ? "Shift" : "Shifts",
                        value: skater.shifts,
                      },
                    ]}
                  />
                  <Sweater
                    number={String(number)}
                    colors={clothOf(opened.sweater?.color)}
                  />
                </div>
              )}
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
              {sweater ? (
                <RadioGroup
                  label={`${opened.name}, ${dayOfDate(date, today())}`}
                  options={review.options}
                  value={selection.sweater ?? ""}
                  disabled={pending}
                  onValueChange={(value) =>
                    setSelection({
                      ...selection,
                      sweater: value,
                      confirmed: false,
                    })
                  }
                />
              ) : (
                <CheckboxGroup
                  label="Scrimmages"
                  options={review.options}
                  value={selection.dates}
                  disabled={pending || (!opened.owner && !selection.player)}
                  onValueChange={(dates) =>
                    setSelection({ ...selection, dates, confirmed: false })
                  }
                />
              )}
              <Checkbox
                label={review.consequence}
                disabled={pending || !review.valid}
                checked={selection.confirmed}
                onCheckedChange={(confirmed) =>
                  setSelection({ ...selection, confirmed })
                }
              />
              {failed && <Notice tone="error">{refusalWords(failed)}</Notice>}
            </Form>
          )}
        </Task>
      )}
    </>
  );
}
