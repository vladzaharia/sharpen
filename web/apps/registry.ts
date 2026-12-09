import { HockeyStick, IceSkate, type LucideIcon } from "lucide-react";
import type { AppId } from "./run";

/** What the launcher shows for an app; the server decides who gets it. */
export const APP_REGISTRY: Record<
  AppId,
  { icon: LucideIcon; preload?: () => Promise<unknown> }
> = {
  gameday: { icon: HockeyStick },
  sharpening: {
    icon: IceSkate,
    preload: () => import("./sharpening/scan-setup"),
  },
};
