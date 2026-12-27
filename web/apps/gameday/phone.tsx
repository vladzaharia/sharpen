import {
  MessageCircle,
  MessageSquare,
  Phone,
  Plus,
  Smartphone,
  TriangleAlert,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { PHONE, PHONE_WHO_THEIRS } from "../../../src/copy";
import { ApiError, embedded, get, openOutside, post } from "../../client";
import { showPhone } from "../../profile-phone";
import { BlockButton, Blocked, useBlocked } from "../../shell/account/block";
import { Styles } from "../../shell/styles";
import { Button, Form, TextField, toast } from "../../ui";
import styles from "./contact.css?url";

/**
 * How to reach a player, in a player sheet: Call, Text and Discord, then one dim line with the number and the @name.
 * The contact is read when the sheet opens and lives only in this component's state: it is never put in the query
 * cache, the offline queue, IndexedDB, a log or a snapshot. A Captain may fill in or correct the number here; that
 * write is online only and is not queued, so a number never waits on the device.
 */

type Contact = {
  phone: string | null;
  discordId: string | null;
  discordName: string | null;
};
const NONE: Contact = { phone: null, discordId: null, discordName: null };

export function useContact(guild: string, team: string, person: string) {
  const [contact, setContact] = useState<Contact | null>(null);
  /** A read that failed says nothing about whether there is a number. */
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  const again = () => setTurn((n) => n + 1);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a turn asks again.
  useEffect(() => {
    const controller = new AbortController();
    setContact(null);
    setFailed(false);
    get<Contact>("/api/gameday/bench/phone", {
      guild,
      values: { team, person },
      signal: controller.signal,
    })
      .then((read) => setContact({ ...NONE, ...read }))
      .catch(() => {
        if (controller.signal.aborted) return;
        setFailed(true);
        window.addEventListener("online", () => setTurn((n) => n + 1), {
          once: true,
          signal: controller.signal,
        });
      });
    return () => controller.abort();
  }, [guild, team, person, turn]);
  return { contact, setContact, failed, again };
}

function Action({
  href,
  label,
  icon,
  onPress,
}: {
  href: string;
  label: string;
  icon: ReactNode;
  onPress?: () => void;
}) {
  return (
    <a
      className="rally-contact__action"
      href={href}
      onClick={
        onPress
          ? (event) => {
              event.preventDefault();
              onPress();
            }
          : undefined
      }
      target={onPress ? "_blank" : undefined}
      rel={onPress ? "noreferrer" : undefined}
    >
      {icon}
      <span>{label}</span>
    </a>
  );
}

export function PhoneRow({
  guild,
  csrf,
  team,
  personId,
  mine,
}: {
  guild: string;
  csrf: string;
  team: string;
  personId: string;
  /** It is the reader's own: nobody blocks themselves. */
  mine?: boolean;
}) {
  const {
    contact,
    setContact,
    failed,
    again: readAgain,
  } = useContact(guild, team, personId);
  const [editing, setEditing] = useState(false);
  const read = contact ?? NONE;
  const blocked = useBlocked(
    guild,
    personId,
    !!contact && !contact.phone && !contact.discordId,
  );
  const discord =
    read.discordId && /^\d{17,20}$/.test(read.discordId)
      ? `https://discord.com/users/${read.discordId}`
      : null;
  // The number is the team's to keep, whoever the reader has blocked.
  const number = editing ? (
    <EditPhone
      guild={guild}
      csrf={csrf}
      team={team}
      personId={personId}
      current={read.phone}
      onDone={(phone) => {
        if (phone !== undefined) setContact({ ...read, phone });
        setEditing(false);
      }}
    />
  ) : (
    // The row keeps its height while the number is read.
    <p className="rally-contact__line">
      {contact && (
        <>
          <Smartphone aria-hidden />
          <span>
            {read.phone ? (
              <>
                <b>{showPhone(read.phone)}</b>
                {read.discordName && <small>@{read.discordName}</small>}
              </>
            ) : (
              read.discordName && <b>@{read.discordName}</b>
            )}
          </span>
          <Button
            className="rally-contact__edit"
            onClick={() => setEditing(true)}
          >
            {read.phone ? (
              "Edit"
            ) : (
              <>
                <Plus aria-hidden /> Add number
              </>
            )}
          </Button>
        </>
      )}
    </p>
  );
  if (failed)
    return (
      <div className="rally-contact" data-failed="">
        <Styles href={styles} />
        <div className="rally-contact__line" role="alert">
          <TriangleAlert aria-hidden />
          <span>Couldn’t load contact</span>
          <Button onClick={readAgain}>Try again</Button>
        </div>
      </div>
    );
  if (blocked)
    return (
      <div className="rally-contact" data-ready="">
        <Styles href={styles} />
        <Blocked guild={guild} entry={blocked} onUnblocked={readAgain} />
        {number}
      </div>
    );
  // Nothing to call, text or write to: the one thing left is to add a number.
  if (contact && !editing && !read.phone && !discord && !read.discordName)
    return (
      <div className="rally-contact" data-ready="" data-none="">
        <Styles href={styles} />
        <Button size="big" wide onClick={() => setEditing(true)}>
          <Plus aria-hidden /> Add number
        </Button>
      </div>
    );
  return (
    <div className="rally-contact" data-ready={contact ? "" : undefined}>
      <Styles href={styles} />
      <div className="rally-contact__actions">
        {read.phone && (
          <>
            <Action
              href={`tel:${read.phone}`}
              label="Call"
              icon={<Phone aria-hidden />}
            />
            <Action
              href={`sms:${read.phone}`}
              label="Text"
              icon={<MessageSquare aria-hidden />}
            />
          </>
        )}
        {discord && (
          <Action
            href={discord}
            label="Discord"
            icon={<MessageCircle aria-hidden />}
            onPress={embedded ? () => void openOutside(discord) : undefined}
          />
        )}
        {!editing && !mine && read.discordId && (
          <BlockButton
            guild={guild}
            account={read.discordId}
            name={read.discordName}
            target={{ source: "player", team, person: personId }}
            onBlocked={() => setContact(NONE)}
            onUndone={readAgain}
            more
          />
        )}
      </div>
      {number}
    </div>
  );
}

function EditPhone({
  guild,
  csrf,
  team,
  personId,
  current,
  onDone,
}: {
  guild: string;
  csrf: string;
  team: string;
  personId: string;
  current: string | null;
  /** The number as saved (null for none), or undefined when nothing changed. */
  onDone: (phone?: string | null) => void;
}) {
  const [value, setValue] = useState(current ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One request id per form: a second tap after a lost answer replays rather than applies twice.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  async function save() {
    // Nothing typed where nothing shows: a number hidden from the reader stays.
    if (current === null && !value.trim()) return onDone();
    setBusy(true);
    setError(null);
    try {
      await post("/api/gameday/bench/people", guild, csrf, {
        requestId,
        team,
        action: "phone-set",
        personId,
        phone: value.trim() || null,
      });
      toast("Number saved");
      // The next edit is a new request.
      setRequestId(crypto.randomUUID());
      // The number is read again: the server's normal form is what the sheet shows.
      const read = await get<Contact>("/api/gameday/bench/phone", {
        guild,
        values: { team, person: personId },
      });
      onDone(read.phone ?? null);
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status > 0
          ? failure.message
          : "No signal.",
      );
      setBusy(false);
    }
  }
  return (
    <Form
      className="rally-contact__form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <TextField
        label={PHONE}
        error={error}
        type="tel"
        inputMode="tel"
        autoComplete="off"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <p className="rally-contact__who">{PHONE_WHO_THEIRS}</p>
      <div className="rally-contact__buttons">
        <Button variant="quiet" disabled={busy} onClick={() => onDone()}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          Save
        </Button>
      </div>
    </Form>
  );
}
