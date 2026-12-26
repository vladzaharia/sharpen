import {
  type QueryKey,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import type { MethodRow, PublicAccount } from "../src/accounts/directory";
import {
  methodRemoved,
  REMOVE,
  REMOVE_METHOD_BODY,
  removeMethodTitle,
  SIGN_IN_METHODS_HEADING,
  SIGN_OUT_EVERYWHERE,
  SIGN_OUT_EVERYWHERE_BODY,
  signedOutEverywhere,
  signOutEverywhereTitle,
} from "../src/copy";
import { ProfileFormStyles } from "./profile-form";
import staffStyles from "./staff-profile.css?url";
import { Button, ConfirmDialog, toast } from "./ui";
import { useMutationPost } from "./use-write";

/** One row per sign-in method, in the order the server sends them. A row shows its identity only when the server sent one, and `action` adds a control to the row. */
function MethodList<Method extends MethodRow>({
  methods,
  action,
}: {
  methods: Method[];
  action?: (method: Method) => ReactNode;
}) {
  if (!methods.length) return null;
  return (
    <dl className="staff-records staff-facts">
      {methods.map((method) => (
        <div key={`${method.id}:${method.identity}`}>
          <dt>{method.label}</dt>
          {method.identity !== undefined && (
            <dd className="method-value" title={method.identity}>
              {method.identity}
            </dd>
          )}
          {action?.(method)}
        </div>
      ))}
    </dl>
  );
}

/** Remove on one method row, with its confirmation. */
function RemoveMethod({
  method,
  name,
  path,
  csrf,
  invalidate,
}: {
  method: MethodRow;
  name: string;
  path: string;
  csrf: string;
  invalidate: QueryKey;
}) {
  const [confirming, setConfirming] = useState(false);
  // "email" is a common noun; Apple and Google keep their capital.
  const noun = method.id === "email" ? "email" : method.label;
  const client = useQueryClient();
  const send = useMutationPost(path, "", csrf);
  const remove = useMutation({
    mutationFn: () => send({ method: method.id }, `remove-${method.id}`),
    onSuccess: async () => {
      setConfirming(false);
      toast(methodRemoved(method.label, name));
      await client.invalidateQueries({ queryKey: invalidate });
    },
  });
  const close = () => {
    setConfirming(false);
    remove.reset();
  };
  return (
    <dd>
      <Button onClick={() => setConfirming(true)}>{REMOVE}</Button>
      {confirming && (
        <ConfirmDialog
          title={removeMethodTitle(noun, name)}
          confirm={`Remove ${noun}`}
          tone="danger"
          busy={remove.isPending}
          error={remove.error}
          onConfirm={() => remove.mutate()}
          onClose={close}
        >
          <p>{REMOVE_METHOD_BODY}</p>
        </ConfirmDialog>
      )}
    </dd>
  );
}

/** How someone signs in, with signing them out everywhere. The platform account screen renders this. */
export function SignInMethodsSection({
  name,
  account,
  path,
  guild,
  csrf,
  body,
  invalidate,
  removePath,
}: {
  name: string;
  account: PublicAccount;
  /** The sign-out endpoint. */
  path: string;
  guild: string;
  csrf: string;
  body: object;
  /** Queries to refresh once the person is signed out. */
  invalidate: QueryKey;
  /** The remove-method endpoint. Given only where the viewer may remove a method (operators). */
  removePath?: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const client = useQueryClient();
  const send = useMutationPost(path, guild, csrf);
  const signOut = useMutation({
    mutationFn: () => send(body, "sign-out"),
    onSuccess: async () => {
      setConfirming(false);
      toast(signedOutEverywhere(name));
      await client.invalidateQueries({ queryKey: invalidate });
    },
  });
  const close = () => {
    setConfirming(false);
    signOut.reset();
  };
  return (
    <section className="staff-section">
      <link rel="stylesheet" href={staffStyles} precedence="staff-profile" />
      <ProfileFormStyles />
      <div className="preference-heading">
        <h2>{SIGN_IN_METHODS_HEADING}</h2>
        <Button
          disabled={!account.signedIn}
          onClick={() => setConfirming(true)}
        >
          {SIGN_OUT_EVERYWHERE}
        </Button>
      </div>
      <MethodList
        methods={account.methods}
        action={
          removePath
            ? (method) =>
                method.removable && (
                  <RemoveMethod
                    method={method}
                    name={name}
                    path={removePath}
                    csrf={csrf}
                    invalidate={invalidate}
                  />
                )
            : undefined
        }
      />
      {confirming && (
        <ConfirmDialog
          title={signOutEverywhereTitle(name)}
          confirm={SIGN_OUT_EVERYWHERE}
          tone="primary"
          busy={signOut.isPending}
          error={signOut.error}
          onConfirm={() => signOut.mutate()}
          onClose={close}
        >
          <p>{SIGN_OUT_EVERYWHERE_BODY}</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
