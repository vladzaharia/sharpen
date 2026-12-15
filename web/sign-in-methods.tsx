import type { MethodRow } from "../src/accounts/directory";

/** One row per sign-in method, in the order the server sends them. */
export function MethodList({ methods }: { methods: MethodRow[] }) {
  if (!methods.length) return null;
  return (
    <dl className="staff-records staff-facts">
      {methods.map((method) => (
        <div key={`${method.id}:${method.identity}`}>
          <dt>{method.label}</dt>
          <dd>{method.identity}</dd>
        </div>
      ))}
    </dl>
  );
}
