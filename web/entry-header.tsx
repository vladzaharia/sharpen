import type { AppId } from "../src/core/app-names";
import type { TeamPalette } from "../src/core/theme";
import { ProductIcon } from "./product-icon";
import { ThemeButton } from "./shell/account/theme-button";
import { useProductTheme } from "./theme";

/** The same lockup and theme control as the script-free Auth header. */
export function EntryHeader({
  app = "launcher",
  team,
}: {
  app?: AppId | "launcher";
  team?: TeamPalette;
}) {
  const theme = useProductTheme(app, team ?? null);
  return (
    <header className="site-top">
      <span className="site-lockup">
        <ProductIcon app={"launcher"} width={30} height={30} alt="" />
        <span>Sharpen</span>
      </span>
      <ThemeButton theme={theme} />
    </header>
  );
}
