import { useLocation } from "@tanstack/react-router";
import type { Server } from "../client";
import { useWorkspace } from "../workspace";
import { type AppId, rememberRun, runKey, storedRun } from "./run";

export type AppContext = {
  guild: string;
  servers: Server[];
  app: AppId;
  teams?: { id: string; name: string; logo: string | null }[];
  run: {
    key: (person: string) => string;
    remember: typeof rememberRun;
    stored: typeof storedRun;
  };
  /** Sign-in through the existing OAuth path, returning to this app URL. */
  signInUrl: string;
};

/** The server and run scope shared by every app. */
export function useAppContext(app: AppId): AppContext {
  const { guild, servers = [] } = useWorkspace();
  const { pathname, searchStr } = useLocation();
  return {
    guild,
    servers,
    app,
    run: {
      key: (person) => runKey(app, person, guild),
      remember: rememberRun,
      stored: storedRun,
    },
    signInUrl: `/auth/discord?next=${encodeURIComponent(pathname + searchStr)}`,
  };
}
