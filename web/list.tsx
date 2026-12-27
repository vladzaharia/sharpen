import { Children, type ReactNode } from "react";
import { RowMenu } from "./row-menu";
import "./list.css";

export { ListRow, type RowCells, RowList } from "../packages/ui/src";

/** A row menu that is present but has nothing to offer on this row. */
export function EmptyRowMenu({ label }: { label: string }) {
  return (
    <RowMenu label={label} disabled>
      {null}
    </RowMenu>
  );
}

/* Filters */

/* Page header */

/**
 * The page's buttons: the one filled primary, then every other page action in one menu.
 * Put it inside `PageHeading`. `primary` is a `<Button variant="primary">`; the children are `RowMenuItem`s. Without children there is no menu.
 */
export function PageActions({
  primary,
  menuLabel = "More actions",
  children,
}: {
  primary?: ReactNode;
  menuLabel?: string;
  children?: ReactNode;
}) {
  const hasMenu = Children.toArray(children).length > 0;
  return (
    <>
      {primary}
      {hasMenu && <RowMenu label={menuLabel}>{children}</RowMenu>}
    </>
  );
}
