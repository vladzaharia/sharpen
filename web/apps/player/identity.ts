import { createContext, useContext } from "react";
import type { PlayerMe, Read } from "./api";

// The header and the player’s spot belong to the same registration. A row
// mounting after a failed read must not start that read again.
export const PlayerIdentity = createContext<{
  data: Read<PlayerMe> | undefined;
  isLoading: boolean;
  preferredTeamId?: string;
  /** Why the person could not be read, and reading them again. */
  failed?: Error;
  retry(): void;
}>({ data: undefined, isLoading: false, retry: () => undefined });
export const usePlayerIdentity = () => useContext(PlayerIdentity);
