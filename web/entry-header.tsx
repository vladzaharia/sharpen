import type { ReactNode } from "react";
import { type AppId, interfaceMarkPath } from "../src/core/app-names";
import { ThemeButton } from "./apps/theme-picker";
import { useProductTheme } from "./theme";

/** The same lockup, server slot and theme control as the script-free Auth header. */
export function EntryHeader({
  app = "launcher",
  children,
}: {
  app?: AppId | "launcher";
  children?: ReactNode;
}) {
  const theme = useProductTheme(app);
  return (
    <header className="site-top">
      <span className="site-lockup">
        <img
          src={interfaceMarkPath("launcher", "snow")}
          width={30}
          height={30}
          alt=""
        />
        <span>Sharpen</span>
      </span>
      {children && <div className="app-context entry-server">{children}</div>}
      <ThemeButton theme={theme} />
    </header>
  );
}
