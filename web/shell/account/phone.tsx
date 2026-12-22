import { useLocation } from "@tanstack/react-router";
import { ExternalLink, RefreshCw, Share2 } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { toast } from "../../../packages/ui/src";
import { nativeUpdateHref } from "../../../src/core/native-client";
import { SHARE_LINK, useHandoff, useSharePage } from "../../apps/page-actions";
import { useFrameApp } from "./use-app";

/** For a link to something the device cannot keep: without a signal the page stays and says so. */
export const needsSignal = (words: string) => (event: MouseEvent) => {
  if (navigator.onLine) return;
  event.preventDefault();
  toast(words, "neutral");
};

/** What the thing in the hand can do with this page and this app. */
export function usePhoneRows() {
  const app = useFrameApp();
  // The address of the page is part of what is shared and handed over.
  useLocation();
  const handoff = useHandoff();
  const page = useSharePage();
  const update = app
    ? nativeUpdateHref(app, window.location, navigator.userAgent)
    : undefined;
  return { handoff, page, update, some: !!(handoff || page || update) };
}

export function PhoneRows({ children }: { children?: ReactNode }) {
  const { handoff, page, update } = usePhoneRows();
  return (
    <div className="shell-account__rows">
      {children}
      {handoff && (
        <a href={handoff.href} referrerPolicy="no-referrer">
          <ExternalLink aria-hidden />
          {handoff.label}
        </a>
      )}
      {page && (
        <button type="button" onClick={page.share}>
          <Share2 aria-hidden />
          {SHARE_LINK}
        </button>
      )}
      {update && (
        <a href={update} onClick={needsSignal("Updates need a signal")}>
          <RefreshCw aria-hidden />
          Check for updates
        </a>
      )}
      {page?.dialog}
    </div>
  );
}
