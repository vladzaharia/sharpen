import type { ReactNode } from "react";
import type { AppId } from "../src/core/app-names";
import type { TeamPalette } from "../src/core/theme";
import { ThemeButton } from "./apps/theme-picker";
import { ProductIcon } from "./product-icon";
import { useProductTheme } from "./theme";

/** The same lockup, server slot and theme control as the script-free Auth header. */
export function EntryHeader({
  app = "launcher",
  team,
  children,
}: {
  app?: AppId | "launcher";
  team?: TeamPalette;
  children?: ReactNode;
}) {
  const theme = useProductTheme(app, team ?? null);
  return (
    <header className="site-top">
      <span className="site-lockup">
        <ProductIcon app={"launcher"} width={30} height={30} alt="" />
        <span>Sharpen</span>
      </span>
      {children && <div className="app-context entry-server">{children}</div>}
      <ThemeButton theme={theme} />
    </header>
  );
}
