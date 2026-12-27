import {
  type QueryKey,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Mail } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { ListRow, RowList } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import type { MethodRow } from "../../../src/accounts/directory";
import { LINK_TICKET_SECONDS } from "../../../src/accounts/lifetimes";
import {
  ADD,
  ADD_EMAIL,
  CHANGE_NEEDS_DISCORD,
  CODE_LABEL,
  CODE_SENT_AFTER,
  CODE_SENT_BEFORE,
  CONTINUE,
  EMAIL_ADDED,
  EMAIL_INVALID,
  EMAIL_LABEL,
  EMAIL_REMOVED,
  LINK_CANCEL,
  LINK_EXPIRED,
  linkPhoneTitle,
  METHODS_WHO_SEES,
  providerRemoved,
  REMOVE,
  REMOVE_EMAIL_BODY,
  REMOVE_EMAIL_TITLE,
  removeProviderBody,
  removeProviderTitle,
  SEND_AGAIN,
  SEND_CODE,
  SIGN_IN_METHODS_HEADING,
} from "../../../src/copy";
import { nativeClient } from "../../../src/core/native-client";
import { internalPath, publicUrl } from "../../../src/hosts";
import { embedded, framed, get, post } from "../../client";
import placesCss from "../../code-places.css?url";
import { accountHref } from "../../hosts";
import { ProfileFormStyles } from "../../profile-form";
import { playerPaths } from "../../routes";
import { needsSignal } from "../../shell/account/phone";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import staffStyles from "../../staff-profile.css?url";
import {
  Button,
  ConfirmDialog,
  Failure,
  Field,
  Form,
  Modal,
  Pending,
  toast,
} from "../../ui";
import { signInUrl, useSignOut } from "../../workspace";
import { CODE_DIGITS, CodePlaces } from "./code-places";
import { MethodMark } from "./method-mark";
import styles from "./sign-in.css?url";

type OwnMethod = MethodRow & { action: "add" | "remove" | null };
export type OwnMethods = {
  csrf: string;
  methods: OwnMethod[];
  canChange: boolean;
};

export const ACCOUNT_METHODS_KEY: QueryKey = ["account-methods"];

export const accountMethods = {
  queryKey: ACCOUNT_METHODS_KEY,
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<OwnMethods>("/api/account/methods", { signal }),
};

/** The words of a read that did not arrive. */
const METHODS_LOST = "Couldn’t load sign-in methods";

const HELD = [
  ["discord", "Discord"],
  ["apple", "Apple"],
  ["google", "Google"],
  ["email", "Email"],
] as const;

/** The ways to sign in before they are read: what they are is known, only what each holds comes. */
export function HeldMethods() {
  return (
    <section className="staff-section" aria-busy="true">
      <link rel="stylesheet" href={staffStyles} precedence="staff-profile" />
      <link rel="stylesheet" href={styles} precedence="my-sign-in" />
      <ProfileFormStyles />
      <h2>{SIGN_IN_METHODS_HEADING}</h2>
      <span className="sr-only" role="status">
        Loading
      </span>
      <div aria-hidden="true">
        <RowList className="my-methods" label="" cells={ROW}>
          {HELD.map(([id, label]) => (
            <ListRow
              key={id}
              name={label}
              lead={<MethodMark id={id} />}
              meta={
                id === "discord" && <span className="method-value">&nbsp;</span>
              }
            />
          ))}
        </RowList>
      </div>
      <p className="staff-audience">{METHODS_WHO_SEES}</p>
    </section>
  );
}

const ROW = { lead: true, action: true };

/** The signed-in person's own methods, with the email actions only a session that started with Discord may use. Renders nothing for a demo session, nor in another site's frame. */
export function MySignInMethods() {
  const read = useQuery({ ...accountMethods, enabled: !framed });
  if (framed) return null;
  if (read.isError)
    return (
      <section className="staff-section">
        <h2>{SIGN_IN_METHODS_HEADING}</h2>
        <Failure
          error={read.error instanceof TypeError ? "No signal" : METHODS_LOST}
          retry={() => void read.refetch()}
        />
      </section>
    );
  if (read.isPending) return <HeldMethods />;
  if (!read.data.methods.length) return null;
  return <Panel data={read.data} />;
}

export function Panel({ data }: { data: OwnMethods }) {
  const [dialog, setDialog] = useState<"add" | "remove" | null>(null);
  const [removing, setRemoving] = useState<OwnMethod | null>(null);
  const email = data.methods.find((method) => method.id === "email");
  const locked = !data.canChange;
  const client = nativeClient(navigator.userAgent);
  // An old shell can still manage a linked account, but a bare provider
  // label without an Add action would look like an existing sign-in.
  const methods =
    client && !client.multipleMethods
      ? data.methods.filter(
          (method) => method.action !== "add" || !isProvider(method),
        )
      : data.methods;
  return (
    <section className="staff-section">
      <link rel="stylesheet" href={staffStyles} precedence="staff-profile" />
      <link rel="stylesheet" href={styles} precedence="my-sign-in" />
      <ProfileFormStyles />
      <h2>{SIGN_IN_METHODS_HEADING}</h2>
      <RowList
        className="my-methods"
        label={SIGN_IN_METHODS_HEADING}
        cells={ROW}
      >
        {methods.map((method) => (
          <ListRow
            key={`${method.id}:${method.identity}`}
            item={`${method.id}:${method.identity}`}
            name={method.label}
            lead={<MethodMark id={method.id} />}
            meta={
              method.identity && (
                <span className="method-value">
                  <Address of={method.identity} />
                </span>
              )
            }
            action={
              method.action &&
              (method.action === "add" && isProvider(method) ? (
                <LinkProvider
                  app={client?.product}
                  method={method}
                  csrf={data.csrf}
                  disabled={locked}
                />
              ) : (
                <Button
                  disabled={locked}
                  aria-label={
                    method.action === "remove"
                      ? `${REMOVE} ${method.id === "email" ? "email" : method.label}`
                      : ADD_EMAIL
                  }
                  onClick={() =>
                    isProvider(method)
                      ? setRemoving(method)
                      : setDialog(method.action === "add" ? "add" : "remove")
                  }
                >
                  {method.action === "add" ? ADD : REMOVE}
                </Button>
              ))
            }
          />
        ))}
      </RowList>
      <p className="staff-audience">
        {locked ? CHANGE_NEEDS_DISCORD : METHODS_WHO_SEES}
      </p>
      {locked && !embedded && <WithDiscord />}
      {removing && (
        <RemoveProvider
          method={removing}
          csrf={data.csrf}
          onClose={() => setRemoving(null)}
        />
      )}
      {dialog === "add" && email && (
        <AddEmail csrf={data.csrf} onClose={() => setDialog(null)} />
      )}
      {dialog === "remove" && email && (
        <RemoveEmail
          csrf={data.csrf}
          address={email.identity ?? ""}
          onClose={() => setDialog(null)}
        />
      )}
    </section>
  );
}

/** The sign-in is changed by signing in again, and the person comes back to where they were. */
function WithDiscord() {
  const { pending, signOutTo } = useSignOut();
  return (
    <Button
      disabled={pending}
      onClick={() =>
        signOutTo(
          signInUrl(internalPath(new URL(location.href)) + location.search),
        )
      }
    >
      <MethodMark id="discord" />
      Sign in with Discord
    </Button>
  );
}

const isProvider = (method: OwnMethod) =>
  method.id === "apple" || method.id === "google";

const providerAction = (path: string, origin: string) =>
  new URL(path, new URL(publicUrl("/signin", origin), origin)).href;

/** What each phone app lets the account-link address name. */
const APP_NAMES: Record<string, string[]> = {
  "/apps/player/settings": ["guild", "sig"],
  "/apps/gameday/team/settings": ["guild", "sig", "team"],
};

/** Where an installed app comes back to after linking. Installed versions compare a
 * trusted provider tap with the exact Settings origin, server and (in Rally) team,
 * so a side, a section or what the page under the account names is left out. */
export function appReturn(address: URL) {
  const here = new URL(address);
  let path = internalPath(here);
  // The account stands beside any page of Stride, at Settings' old address.
  if (
    path.startsWith("/apps/player") &&
    here.searchParams.get("side") === "account"
  )
    path = "/apps/player/settings";
  const names = APP_NAMES[path];
  if (names)
    for (const key of [...here.searchParams.keys()])
      if (!names.includes(key)) here.searchParams.delete(key);
  return path + here.search;
}

/** Where each phone app itself links a sign-in. */
const APP_SETTINGS: Record<string, string> = {
  Stride: "/apps/player/settings",
  Rally: "/apps/gameday/team/settings",
};

/** The web form stays on Auth. An installed app opens an ordinary link
 * with a real tap, after its one-use ticket is available. */
function LinkProvider({
  app,
  method,
  csrf,
  disabled,
}: {
  app: string | undefined;
  method: OwnMethod;
  csrf: string;
  disabled: boolean;
}) {
  const label = `${ADD} ${method.label}`;
  if (app) {
    const here = new URL(location.href);
    // A phone app has no way back to Home, so from there its Settings link.
    if (internalPath(here) === "/apps" && !disabled) {
      const query = new URLSearchParams({ tab: "account" });
      const guild = here.searchParams.get("guild");
      if (guild) query.set("guild", guild);
      return (
        <a
          className={buttonClass({})}
          href={publicUrl(`${APP_SETTINGS[app]}?${query}`, here.origin)}
          aria-label={label}
          onClick={needsSignal("Adding needs a signal")}
        >
          {ADD}
        </a>
      );
    }
    const next = appReturn(here);
    return (
      <PhoneLink
        key={next}
        method={method}
        csrf={csrf}
        disabled={disabled}
        next={next}
      />
    );
  }
  const here = new URL(location.href);
  const action = providerAction(`/auth/link/${method.id}`, here.origin);
  // A page's policy lets a form go only to its own origin. From anywhere but
  // Auth's, the way to link is Auth's account page.
  if (new URL(action).origin !== here.origin && !disabled)
    return (
      <a
        className={buttonClass({})}
        href={`${accountHref(here.searchParams.get("guild") ?? "")}#method-${method.id}`}
        aria-label={label}
        onClick={needsSignal("Adding needs a signal")}
      >
        {ADD}
      </a>
    );
  const next = internalPath(here) + here.search;
  return (
    <form method="post" action={action}>
      <input type="hidden" name="csrf" value={csrf} />
      <input type="hidden" name="next" value={next} />
      <Button type="submit" aria-label={label} disabled={disabled}>
        {ADD}
      </Button>
    </form>
  );
}

function PhoneLink({
  method,
  csrf,
  disabled,
  next,
}: {
  method: OwnMethod;
  csrf: string;
  disabled: boolean;
  next: string;
}) {
  const navigate = useNavigate();
  const [expired, setExpired] = useState(false);
  const start = useMutation({
    gcTime: 0,
    retry: false,
    mutationFn: async () => {
      const expires = Date.now() + LINK_TICKET_SECONDS * 1000;
      const { ticket } = await post<{ ticket: string }>(
        "/api/account/link-ticket",
        "",
        csrf,
        { method: method.id },
      );
      if (!/^[a-zA-Z0-9_-]{43}$/.test(ticket) || Date.now() >= expires)
        throw new Error(LINK_EXPIRED);
      const path = `/auth/link/${method.id}/${ticket}?${new URLSearchParams({ next })}`;
      return { href: providerAction(path, location.origin), expires };
    },
  });
  const ask = () => {
    const here = new URL(location.href);
    if (internalPath(here) + here.search !== next) {
      const there = new URL(next, here);
      void navigate({
        to: there.pathname,
        search: {
          ...Object.fromEntries(there.searchParams),
          side: undefined,
        },
        replace: true,
        resetScroll: false,
        // A view the address named stays open: in Stride the account then
        // stands in the entry, as the phone apps know the address without it.
        state: {
          linking: true,
          ...(there.pathname === playerPaths.settings && { side: "account" }),
        },
      });
    }
    setExpired(false);
    start.mutate();
  };
  const ready = start.data;
  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.max(0, ready.expires - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [ready]);
  return (
    <>
      <Button
        aria-label={`${ADD} ${method.label}`}
        disabled={disabled || start.isPending}
        onClick={ask}
      >
        {ADD}
      </Button>
      {!disabled && !start.isIdle && (
        <Modal title={linkPhoneTitle(method.label)} onClose={start.reset}>
          {start.isPending ? (
            <Pending />
          ) : start.error || expired || !ready ? (
            <>
              <Failure error={start.error ?? new Error(LINK_EXPIRED)} />
              <div className="actions">
                <Button onClick={start.reset}>{LINK_CANCEL}</Button>
                <Button variant="primary" onClick={ask}>
                  Try again
                </Button>
              </div>
            </>
          ) : (
            <div className="actions">
              <Button onClick={start.reset}>{LINK_CANCEL}</Button>
              <a
                className="button button--primary"
                href={ready.href}
                referrerPolicy="no-referrer"
                onClick={(event) => {
                  // A suspended app may wake after its timer was due.
                  if (Date.now() >= ready.expires) {
                    event.preventDefault();
                    setExpired(true);
                    return;
                  }
                  // Let the OS receive the trusted navigation before retiring the link.
                  window.setTimeout(start.reset, 0);
                }}
              >
                {CONTINUE}
              </a>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
function RemoveProvider({
  method,
  csrf,
  onClose,
}: {
  method: OwnMethod;
  csrf: string;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () =>
      post("/api/account/methods/remove", "", csrf, { method: method.id }),
    onSuccess: async () => {
      onClose();
      toast(providerRemoved(method.label));
      await client.invalidateQueries({ queryKey: ACCOUNT_METHODS_KEY });
    },
  });
  return (
    <ConfirmDialog
      title={removeProviderTitle(method.label)}
      confirm={`Remove ${method.label}`}
      tone="danger"
      busy={remove.isPending}
      error={remove.error}
      onConfirm={() => remove.mutate()}
      onClose={onClose}
    >
      <p>{removeProviderBody(method.label)}</p>
    </ConfirmDialog>
  );
}

export function RemoveEmail({
  csrf,
  address,
  onClose,
}: {
  csrf: string;
  address: string;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [before, after] = REMOVE_EMAIL_BODY;
  const remove = useMutation({
    mutationFn: () =>
      post("/api/account/methods/remove", "", csrf, { method: "email" }),
    onSuccess: async () => {
      onClose();
      toast(EMAIL_REMOVED);
      await client.invalidateQueries({ queryKey: ACCOUNT_METHODS_KEY });
    },
  });
  return (
    <ConfirmDialog
      title={REMOVE_EMAIL_TITLE}
      confirm="Remove email"
      tone="danger"
      busy={remove.isPending}
      error={remove.error}
      onConfirm={() => remove.mutate()}
      onClose={onClose}
    >
      <p className="my-address">
        {before}
        <Address of={address} />
        {after}
      </p>
    </ConfirmDialog>
  );
}

/** An address is read whole. It breaks before its "@", if it has to. */
function Address({ of }: { of: string }) {
  const at = of.lastIndexOf("@");
  return at < 1 ? (
    of
  ) : (
    <>
      {of.slice(0, at)}
      <wbr />
      {of.slice(at)}
    </>
  );
}

function AddEmail({ csrf, onClose }: { csrf: string; onClose: () => void }) {
  const form = useId();
  const client = useQueryClient();
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [request, setRequest] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: (to: string) =>
      post<{ request: string }>("/api/account/email", "", csrf, {
        address: to,
      }),
    onSuccess: (sent) => {
      setRequest(sent.request);
      setCode("");
    },
  });
  // The first place is chosen when the code is asked for. One that was wrong stays to be
  // compared with the letter, and the next digit typed takes its place.
  const place = useRef<HTMLInputElement>(null);
  const verify = useMutation({
    mutationFn: (id: string) =>
      post("/api/account/email/verify", "", csrf, { request: id, code }),
    onSuccess: async () => {
      onClose();
      toast(EMAIL_ADDED);
      await client.invalidateQueries({ queryKey: ACCOUNT_METHODS_KEY });
    },
  });
  const busy = send.isPending || verify.isPending;
  const codeStep = request !== null;
  useEffect(() => {
    if (!codeStep || busy) return;
    place.current?.focus();
    place.current?.select();
  }, [codeStep, busy]);
  const submit = () => {
    if (busy) return;
    if (codeStep) verify.mutate(request);
    else send.mutate(address.trim());
  };
  return (
    <Task
      title={ADD_EMAIL}
      className="my-email-side"
      onClose={onClose}
      busy={busy}
      footer={
        <Button
          variant="primary"
          wide
          type="submit"
          form={form}
          disabled={busy}
        >
          {codeStep ? ADD : SEND_CODE}
        </Button>
      }
    >
      <Styles href={placesCss} />
      <Form
        id={form}
        className="my-method-add"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {codeStep ? (
          <>
            <p className="my-code-to" role="status">
              <Mail size={20} strokeWidth={2.4} aria-hidden />
              <span className="address-line">
                <span>{CODE_SENT_BEFORE}</span>
                <bdi>
                  <Address of={address.trim()} />
                </bdi>
                <span>{CODE_SENT_AFTER}</span>
              </span>
            </p>
            <Field
              label={CODE_LABEL}
              className="code-field"
              error={(verify.error ?? send.error)?.message}
            >
              <CodePlaces
                ref={place}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{8}"
                data-invalid="Enter all 8 digits."
                maxLength={20}
                required
                value={code}
                disabled={busy}
                onChange={(event) => {
                  verify.reset();
                  setCode(
                    event.target.value.replace(/\D/g, "").slice(0, CODE_DIGITS),
                  );
                }}
              />
            </Field>
            <Button
              variant="quiet"
              className="my-code-again"
              disabled={busy}
              onClick={() => {
                verify.reset();
                send.mutate(address.trim());
              }}
            >
              {SEND_AGAIN}
            </Button>
          </>
        ) : (
          <Field label={EMAIL_LABEL} error={send.error?.message}>
            <input
              type="email"
              autoComplete="email"
              data-invalid={EMAIL_INVALID}
              required
              value={address}
              disabled={busy}
              onChange={(event) => {
                send.reset();
                setAddress(event.target.value);
              }}
            />
          </Field>
        )}
      </Form>
    </Task>
  );
}
