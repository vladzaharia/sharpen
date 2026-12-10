import {
  HockeyStick,
  IceSkate,
  LayoutDashboard,
  type LucideIcon,
} from "lucide-react";
import type { AppId } from "./run";

/** What the launcher shows for an app; the server decides who gets it. */
export const APP_REGISTRY: Record<
  AppId,
  { icon: LucideIcon; preload?: () => Promise<unknown> }
> = {
  gameday: { icon: HockeyStick },
  dashboard: { icon: LayoutDashboard },
  sharpening: {
    icon: IceSkate,
    preload: () => import("./sharpening/scan-setup"),
  },
};
