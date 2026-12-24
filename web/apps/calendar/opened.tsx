import type { ComponentProps, ReactNode } from "react";
import { Actions, Facts, Foot, Poster } from "../../../packages/ui/src";

type Items = ComponentProps<typeof Facts>["items"];

/**
 * A plan of any kind, opened under its row, in Stride and in Rally: the time
 * large, the place, who is going, the line about me, the answer, then the quiet
 * actions. What a kind lacks is left out.
 */
export function Opened({
  place = [],
  who = [],
  facts = [],
  mine,
  answer,
  actions,
  children,
  board,
  lines = [],
  ...time
}: Partial<ComponentProps<typeof Poster>> & {
  /** A final score, where the time stands. */
  board?: ReactNode;
  place?: Items;
  who?: Items;
  facts?: Items;
  mine?: ReactNode;
  answer?: ReactNode;
  actions?: ReactNode;
  /** What stands beside the plan. */
  children?: ReactNode;
}) {
  return (
    <>
      {board || <Poster width={0.6} {...time} lines={lines} />}
      <Facts items={[...place, ...who, ...facts]} />
      {mine}
      {(answer || actions !== undefined) && (
        <Foot className="cal-foot">
          {answer}
          {actions !== undefined && <Actions>{actions}</Actions>}
        </Foot>
      )}
      {children}
    </>
  );
}
