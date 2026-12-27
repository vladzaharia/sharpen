import { createContext, type RefObject, useContext } from "react";
import type { useHeaderMenu } from "../../apps/header-menu";
import type { ProductTheme } from "../../theme";

export const ACCOUNT_TITLE = "My account";
export const AccountTheme = createContext<ProductTheme | null>(null);

/** The number in the header opens the account. */
export const AccountDoor = createContext<{
  anchor: RefObject<HTMLButtonElement | null>;
  menu: ReturnType<typeof useHeaderMenu>;
  /** Nothing but this app is open to the person, so the header has no app menu. */
  alone?: boolean;
} | null>(null);

export type View = "club" | "team" | "next-team" | "phone" | "theme" | "until";

/** One level inside the account is open at a time. */
export const Room = createContext<{
  /** The club the account stands for. */
  guild: string;
  view: View | undefined;
  open: (view: View) => void;
  back: () => void;
} | null>(null);

export function useRoom() {
  const room = useContext(Room);
  if (!room) throw new Error("Outside the account");
  return room;
}
