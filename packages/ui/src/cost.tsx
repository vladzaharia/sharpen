import type { ReactNode } from "react";

/** What an action costs and what is left, above the button that spends. */
export function Cost({ price, left }: { price: ReactNode; left: ReactNode }) {
  return (
    <p className="ui-cost">
      <b className="ui-cost__price">{price}</b>
      <span className="ui-cost__left">{left}</span>
    </p>
  );
}
