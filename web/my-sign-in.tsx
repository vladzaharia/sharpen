import {
  type QueryKey,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useId, useState } from "react";
import type { MethodRow } from "../src/accounts/directory";
import {
  ADD,
  ADD_EMAIL,
  CHANGE_NEEDS_DISCORD,
  CODE_LABEL,
  CODE_SENT_AFTER,
  CODE_SENT_BEFORE,
  EMAIL_ADDED,
  EMAIL_LABEL,
  EMAIL_REMOVED,
  LINK_CHOICE,
  METHODS_WHO_SEES,
  providerRemoved,
  REMOVE,
  REMOVE_EMAIL_TITLE,
  removeEmailBody,
  removeProviderBody,
  removeProviderTitle,
  SEND_AGAIN,
  SEND_CODE,
  SIGN_IN_METHODS_HEADING,
} from "../src/copy";
import { nativeClient } from "../src/core/native-client";
import { internalPath, originOf } from "../src/hosts";
import { get, post } from "./client";
import styles from "./my-sign-in.css?url";
import { ProfileFormStyles } from "./profile-form";
import { MethodList } from "./sign-in-methods";
import staffStyles from "./staff-profile.css?url";
import {
  Button,
  ConfirmDialog,
  Failure,
  Field,
  Form,
  Modal,
  Notice,
  toast,
} from "./ui";

type OwnMethod = MethodRow & { action: "add" | "remove" | null };
export type OwnMethods = {
  csrf: string;
  methods: OwnMethod[];
  canChange: boolean;
};

export const ACCOUNT_METHODS_KEY: QueryKey = ["account-methods"];

/** The signed-in person's own methods, with the email actions only a session that started with Discord may use. Renders nothing for a demo session. */
export function MySignInMethods() {
  const read = useQuery({
    queryKey: ACCOUNT_METHODS_KEY,
    queryFn: ({ signal }) =>
      get<OwnMethods>("/api/account/methods", { signal }),
  });
  if (read.isError)
    return <Failure error={read.error} retry={() => void read.refetch()} />;
  if (read.isPending || !read.data.methods.length) return null;
  return <Panel data={read.data} />;
}

export function Panel({ data }: { data: OwnMethods }) {
  const [dialog, setDialog] = useState<"add" | "remove" | null>(null);
  const [removing, setRemoving] = useState<OwnMethod | null>(null);
  const email = data.methods.find((method) => method.id === "email");
  const locked = !data.canChange;
  return (
    <section className="staff-section">
      <link rel="stylesheet" href={staffStyles} precedence="staff-profile" />
      <link rel="stylesheet" href={styles} precedence="my-sign-in" />
      <ProfileFormStyles />
      <h2>{SIGN_IN_METHODS_HEADING}</h2>
      <MethodList
        className="my-methods"
        methods={data.methods}
        action={(method) =>
          method.action && (
            <dd className="method-action">
              {method.action === "add" && isProvider(method) ? (
                <LinkProvider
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
                      : undefined
                  }
                  onClick={() =>
                    isProvider(method)
                      ? setRemoving(method)
                      : setDialog(method.action === "add" ? "add" : "remove")
                  }
                >
                  {method.action === "add" ? ADD_EMAIL : REMOVE}
                </Button>
              )}
            </dd>
          )
        }
      />
      <p className="staff-audience">
        {locked ? CHANGE_NEEDS_DISCORD : METHODS_WHO_SEES}
      </p>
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

const isProvider = (method: OwnMethod) =>
  method.id === "apple" || method.id === "google";

/** On the web, Link is a plain form post to the auth host: the provider's page cannot open in a dialog. In Stride and Rally it first asks for a one-use ticket, then follows it as a link the app hands to the system browser. */
function LinkProvider({
  method,
  csrf,
  disabled,
}: {
  method: OwnMethod;
  csrf: string;
  disabled: boolean;
}) {
  const here = new URL(location.href);
  const next = internalPath(here) + here.search;
  const auth = originOf(location.origin, "auth");
  const inApp = nativeClient(navigator.userAgent) !== null;
  const label = `${LINK_CHOICE} ${method.label}`;
  const start = useMutation({
    mutationFn: async () => {
      const { ticket } = await post<{ ticket: string }>(
        "/api/account/link-ticket",
        "",
        csrf,
        { method: method.id },
      );
      const link = document.createElement("a");
      link.href = `${auth}/auth/link/${method.id}/${ticket}?${new URLSearchParams({ next })}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    },
    onError: () => toast(`Couldn’t link ${method.label}. Try again.`, "error"),
  });
  if (inApp)
    return (
      <Button
        aria-label={label}
        disabled={disabled || start.isPending}
        onClick={() => start.mutate()}
      >
        {LINK_CHOICE}
      </Button>
    );
  return (
    <form method="post" action={`${auth}/auth/link/${method.id}`}>
      <input type="hidden" name="csrf" value={csrf} />
      <input type="hidden" name="next" value={next} />
      <Button type="submit" aria-label={label} disabled={disabled}>
        {LINK_CHOICE}
      </Button>
    </form>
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
      confirm={REMOVE}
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
      confirm={REMOVE}
      tone="danger"
      busy={remove.isPending}
      error={remove.error}
      onConfirm={() => remove.mutate()}
      onClose={onClose}
    >
      <p>{removeEmailBody(address)}</p>
    </ConfirmDialog>
  );
}

export function AddEmail({
  csrf,
  onClose,
}: {
  csrf: string;
  onClose: () => void;
}) {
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
  const submit = () => {
    if (busy) return;
    if (codeStep) verify.mutate(request);
    else send.mutate(address.trim());
  };
  return (
    <Modal
      title={ADD_EMAIL}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={form} disabled={busy}>
            {codeStep ? ADD : SEND_CODE}
          </Button>
        </>
      }
    >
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
            <Notice>
              <span className="address-line">
                <span>{CODE_SENT_BEFORE}</span>
                <bdi title={address.trim()}>{address.trim()}</bdi>
                <span>{CODE_SENT_AFTER}</span>
              </span>
            </Notice>
            <Field
              label={CODE_LABEL}
              className="code-field"
              error={(verify.error ?? send.error)?.message}
            >
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={code}
                disabled={busy}
                onChange={(event) => {
                  verify.reset();
                  setCode(event.target.value.replace(/\D/g, ""));
                }}
              />
            </Field>
            <Button
              variant="quiet"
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
    </Modal>
  );
}
