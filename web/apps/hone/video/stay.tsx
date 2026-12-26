import { useBlocker } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { ConfirmDialog } from "../../../../packages/ui/src";

type Address = { pathname: string; search: object };
/** A layer or a side over this page keeps the upload going. The order of the fields says nothing. */
const address = ({ pathname, search }: Address) =>
  JSON.stringify([
    pathname,
    Object.entries({ ...search, side: undefined }).sort(([a], [b]) =>
      a < b ? -1 : 1,
    ),
  ]);

/** Stands where bytes go up. Leaving the page then would stop them, so the browser asks before
 * it closes or reloads, and a step inside the app asks first. */
export function StayUntilUp() {
  const question = useBlocker({
    shouldBlockFn: ({ current, next }) => address(current) !== address(next),
    enableBeforeUnload: true,
    withResolver: true,
  });
  // An upload that ends while the question stands takes it along, and the person stays.
  const stay = useRef(question.reset);
  stay.current = question.reset;
  useEffect(() => () => stay.current?.(), []);
  return (
    <>
      <p className="hv-stay">Stay on this page until it’s up.</p>
      {question.status === "blocked" && (
        <ConfirmDialog
          title="Stop the upload?"
          confirm="Leave page"
          cancel="Stay"
          tone="danger"
          onConfirm={question.proceed}
          onClose={question.reset}
        />
      )}
    </>
  );
}
