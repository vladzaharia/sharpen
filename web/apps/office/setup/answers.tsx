import { Minus, Plus } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Styles } from "../../../shell/styles";
import { Button, Empty, SearchField } from "../../../ui";
import { OfficePane } from "../parts/office-pane";
import picksCss from "./picks.css?url";

/** One question of a page: what it is called, what it says now, and how it is answered. */
export type Ask = {
  key: string;
  name: string;
  value: string;
  /** Nothing chosen: the value is the default. */
  muted?: boolean;
  icon: ReactNode;
  /** What someone receives or may do, where it is chosen. */
  tells?: string;
  draft: unknown;
  /** Why this answer cannot be taken, so a sheet holds it. */
  problem?: (draft: unknown) => string | null | undefined;
  commit: (draft: unknown) => void;
  body: (draft: unknown, change: (draft: unknown) => void) => ReactNode;
};

export type Option = {
  value: string;
  label: string;
  under?: string;
  end?: string;
  /** Cannot be newly chosen, such as a channel that is gone. */
  closed?: boolean;
};

/** Radios, or checkboxes up to `limit`, one in a row, with a search when there is one to make. */
export function Picks({
  name,
  options,
  value,
  onChange,
  limit,
  search,
  none,
  onPress,
}: {
  name: string;
  options: Option[];
  value: string[];
  onChange: (value: string[]) => void;
  /** Present for checkboxes. */
  limit?: number;
  search?: string;
  none?: string;
  /** An answer was pressed, not passed over with the arrows. */
  onPress?: () => void;
}) {
  const [query, setQuery] = useState("");
  const id = useId();
  const multi = limit !== undefined;
  const wanted = query.trim().toLocaleLowerCase();
  const shown = options.filter((option) =>
    `${option.label} ${option.under ?? ""}`
      .toLocaleLowerCase()
      .includes(wanted),
  );
  return (
    <>
      <Styles href={picksCss} />
      {search && (
        <SearchField
          label={search}
          hideLabel
          placeholder={search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {shown.length ? (
        <fieldset className="office-setup__picks">
          <legend className="sr-only">{name}</legend>
          {shown.map((option) => {
            const checked = value.includes(option.value);
            return (
              <label key={option.value}>
                <input
                  type={multi ? "checkbox" : "radio"}
                  name={id}
                  checked={checked}
                  // Arrow keys also click a radio, with no detail.
                  onClick={(event) => event.detail && onPress?.()}
                  onKeyDown={(event) => event.key === "Enter" && onPress?.()}
                  disabled={
                    !checked &&
                    (option.closed || (multi && value.length >= limit))
                  }
                  onChange={(event) =>
                    onChange(
                      !multi
                        ? [option.value]
                        : event.target.checked
                          ? [...value, option.value]
                          : value.filter((item) => item !== option.value),
                    )
                  }
                />
                <span>
                  {option.label}
                  {option.under && <small>{option.under}</small>}
                </span>
                {option.end && <em>{option.end}</em>}
              </label>
            );
          })}
        </fieldset>
      ) : (
        <Empty
          action={
            query ? (
              <Button onClick={() => setQuery("")}>Clear search</Button>
            ) : undefined
          }
        >
          {query ? "No matches." : (none ?? "No choices.")}
        </Empty>
      )}
    </>
  );
}

/** A whole number with one press each way. */
export function Stepper({
  label,
  unit,
  value,
  min,
  max,
  error,
  onChange,
}: {
  label: string;
  unit?: string;
  value: string;
  min?: number;
  max?: number;
  error?: string | null;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const number = Number(value || min || 0);
  const step = (by: number) =>
    onChange(
      String(
        Math.min(max ?? Infinity, Math.max(min ?? -Infinity, number + by)),
      ),
    );
  return (
    <div className="office-setup__stepper">
      <div>
        <Button
          aria-label="Fewer"
          disabled={min !== undefined && number <= min}
          onClick={() => step(-1)}
        >
          <Minus aria-hidden size={18} />
        </Button>
        <input
          type="number"
          inputMode="numeric"
          aria-label={label}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? id : undefined}
          min={min}
          max={max}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <Button
          aria-label="More"
          disabled={max !== undefined && number >= max}
          onClick={() => step(1)}
        >
          <Plus aria-hidden size={18} />
        </Button>
        {unit && <span>{unit}</span>}
      </div>
      {error && (
        <p className="field-error" id={id}>
          {error}
        </p>
      )}
    </div>
  );
}

/** The answer to one question. Beside the list a choice counts at once; on a
 * sheet it counts when Done is pressed. */
export function AnswerPane({
  ask,
  beside,
  unasked,
  onClose,
}: {
  ask: Ask;
  beside: boolean;
  unasked: boolean;
  onClose: () => void;
}) {
  const [held, setHeld] = useState(ask.draft);
  const draft = beside ? ask.draft : held;
  const done = () => {
    if (JSON.stringify(held) !== JSON.stringify(ask.draft)) ask.commit(held);
    onClose();
  };
  return (
    <OfficePane
      title={ask.name}
      onClose={onClose}
      unasked={unasked}
      unsaved={false}
      footer={
        beside ? undefined : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!!ask.problem?.(held)}
              onClick={done}
            >
              Done
            </Button>
          </>
        )
      }
    >
      {ask.tells && <p className="office-setup__tells">{ask.tells}</p>}
      {ask.body(draft, beside ? ask.commit : setHeld)}
    </OfficePane>
  );
}
