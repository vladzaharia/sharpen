import { useEffect } from "react";
import { appMoved } from "../src/copy";
import { embedded } from "./client";
import { installedWindow, legacyAppUrl } from "./hosts";
import { Notice } from "./ui";

const APP_NAMES: Record<string, string> = {
  gameday: "Game Day",
  sharpening: "Sharpening",
};

/** An app opened at its old apex path: a browser tab moves to the app's host, an installed window stays and shows the new address. */
export function LegacyHostNotice() {
  const target = embedded ? null : legacyAppUrl(new URL(location.href));
  const installed = target !== null && installedWindow();
  useEffect(() => {
    if (target && !installed) location.replace(target.href);
  }, [target, installed]);
  if (!target || !installed) return null;
  const name = APP_NAMES[target.hostname.split(".")[0] ?? ""] ?? "This app";
  return (
    <Notice>
      <a href={target.href}>{appMoved(name, target.host)}</a>
    </Notice>
  );
}
