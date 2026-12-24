import { CircleAlert, CircleMinus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  PHONE_CLEAR,
  PHONE_CLEARED,
  PHONE_CLEARED_LINE,
  PHONE_MODAL_TITLE,
  PHONE_SAVED,
  PHONE_SAVED_BY,
  PHONE_WHO,
} from "../../../src/copy";
import { ApiError } from "../../client";
import { formatPhone, phoneValid, showPhone } from "../../profile-phone";
import { Button, ConfirmDialog, Field } from "../../ui";
import { useWorkspace } from "../../workspace";
import { WriteError } from "../../write-error";
import type { PlayerMe } from "./api";
import { useProfileWrite } from "./shared";

/** My number: what is typed, who put it there, who sees it, and how it is taken away. */
export function usePhone(data: PlayerMe) {
  const { guild } = useWorkspace();
  const { isBusy, write } = useProfileWrite();
  const who = useId();
  const wrong = useId();
  const input = useRef<HTMLInputElement>(null);
  const saved = showPhone(data.phone ?? null);
  const [value, setValue] = useState(saved);
  const [error, setError] = useState<Error>();
  const [clearing, setClearing] = useState(false);
  // What a Save goes on to do once the person has agreed to clear the number.
  const carryOn = useRef<() => void>(undefined);
  const busy = isBusy("phone");
  useEffect(() => setValue(saved), [saved]);

  const by = data.phoneSource?.by;
  const source = !data.phone
    ? data.phoneSource?.refused && `${PHONE_CLEARED_LINE}.`
    : by === "self"
      ? "Saved by you."
      : by && `${PHONE_SAVED_BY[by]}.`;
  const refused =
    error instanceof ApiError && (error.status === 401 || error.status === 403);

  /** Sends it. What says so, when it took. */
  const send = async (phone: string) => {
    setError(undefined);
    const outcome = await write(
      "phone",
      "phone-save",
      { phone },
      { waitForRead: true, inlineFailure: true },
    );
    setClearing(false);
    if (outcome.ok) {
      setValue(phone);
      return () => outcome.notify(phone ? PHONE_SAVED : PHONE_CLEARED);
    }
    setError(
      new ApiError(
        outcome.message,
        outcome.kind === "failed" ? (outcome.status ?? 400) : 400,
      ),
    );
  };
  /** Whether what is typed can be sent. Taking a number away is asked about first. */
  const check = (confirmed?: () => void) => {
    if (value === saved) return true;
    if (!value.trim()) {
      carryOn.current = confirmed;
      setClearing(true);
      return false;
    }
    if (phoneValid(value)) return true;
    setError(new Error("Enter 10 digits or include + and the country code."));
    input.current?.focus();
    return false;
  };

  return {
    busy,
    unsaved: value !== saved,
    value,
    check,
    send,
    /** After a refusal, once the field takes the focus again. */
    focus: () => requestAnimationFrame(() => input.current?.focus()),
    field: (
      <>
        <Field label={PHONE_MODAL_TITLE}>
          <input
            ref={input}
            type="tel"
            name="phone"
            inputMode="tel"
            autoComplete="tel"
            aria-describedby={error && !refused ? `${wrong} ${who}` : who}
            aria-invalid={(error && !refused) || undefined}
            value={value}
            disabled={busy}
            onChange={(event) => {
              setError(undefined);
              setValue(formatPhone(event.target.value));
            }}
          />
        </Field>
      </>
    ),
    problem: error && !refused && (
      <p className="field-error stride-settings__error" id={wrong} role="alert">
        <CircleAlert size={16} aria-hidden />
        {error.message}
      </p>
    ),
    foot: (
      <>
        {refused && (
          <WriteError
            error={error}
            guild={guild}
            reset={() => setError(undefined)}
          />
        )}
        <div className="stride-settings__foot">
          <p className="stride-settings__says" id={who}>
            {source ? `${source} ${PHONE_WHO}.` : `${PHONE_WHO}.`}
          </p>
          {saved && (
            <Button
              disabled={busy}
              onClick={() => {
                carryOn.current = undefined;
                setClearing(true);
              }}
            >
              {PHONE_CLEAR}
            </Button>
          )}
        </div>
      </>
    ),
    dialog: clearing && (
      <ConfirmDialog
        title="Clear phone number?"
        confirm={PHONE_CLEAR}
        cancel="Keep number"
        paint="snow"
        busy={busy}
        onClose={() => {
          setClearing(false);
          setValue(saved);
        }}
        onConfirm={() => {
          const goOn = carryOn.current;
          carryOn.current = undefined;
          if (goOn) {
            setClearing(false);
            return goOn();
          }
          void send("").then((said) => {
            said?.();
            input.current?.focus({ preventScroll: true });
          });
        }}
      >
        <p className="stride-settings__clear">
          <CircleMinus size={18} aria-hidden />
          Only you can add a number again.
        </p>
      </ConfirmDialog>
    ),
  };
}

export function PhoneNumber({
  data,
  onUnsaved,
}: {
  data: PlayerMe;
  onUnsaved: (unsaved: boolean) => void;
}) {
  const phone = usePhone(data);
  useEffect(() => onUnsaved(phone.unsaved), [phone.unsaved, onUnsaved]);
  return (
    <>
      <form
        className="stride-settings__phone"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (phone.busy || !phone.check()) return;
          if (phone.value.trim())
            void phone.send(phone.value).then((said) => said?.());
        }}
      >
        {phone.field}
        <Button type="submit" disabled={phone.busy}>
          Save
        </Button>
        {phone.problem}
      </form>
      {phone.foot}
      {phone.dialog}
    </>
  );
}
