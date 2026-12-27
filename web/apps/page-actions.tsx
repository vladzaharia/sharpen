import { useLocation } from "@tanstack/react-router";
import { Share2, Smartphone } from "lucide-react";
import { type ComponentProps, useRef, useState } from "react";
import { APP_NAMES } from "../../src/core/app-names";
import { devicePage, openInApp } from "../../src/core/page-link";
import { embedded } from "../client";
import { appWindow } from "../hosts";
import { ConfirmDialog, IconButton, Sheet, toast } from "../ui";
import { useCurrentPage } from "../use-current-page";
import { sharePage } from "./device/bridge";

function usePagePath() {
  const { pathname, searchStr } = useLocation();
  return pathname + searchStr;
}

/** A browser on the app's own domain may keep a universal link in the tab. */
export function useHandoff() {
  const path = usePagePath();
  if (typeof window === "undefined" || embedded || appWindow()) return;
  const link = openInApp(new URL(path, location.origin), navigator.userAgent);
  if (link) return { href: link.href, label: `Open in ${APP_NAMES[link.app]}` };
}

export function OpenInApp() {
  const link = useHandoff();
  if (!link) return null;
  return (
    <a className="open-in-app" href={link.href} referrerPolicy="no-referrer">
      <Smartphone size={16} aria-hidden /> {link.label}
    </a>
  );
}

/** Installed windows have no address bar. Share only the public destination,
 * even when this install is still using an old app origin. */
export function useSharePage(of?: string) {
  const here = usePagePath();
  const page = devicePage(new URL(of ?? here, location.origin));
  const current = useCurrentPage();
  const [manual, setManual] = useState(false);
  const link = useRef<HTMLInputElement>(null);
  if (!page) return null;
  const url = page.href;
  async function send() {
    if (navigator.share) {
      try {
        await navigator.share({ title: document.title, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError")
          return;
      }
    } else if (await sharePage(url)) return;
    if (!current()) return;
    try {
      await navigator.clipboard.writeText(url);
      if (current()) toast("Link copied");
    } catch {
      if (current()) setManual(true);
    }
  }
  return {
    share: () => void send(),
    dialog: manual && (
      <ConfirmDialog
        title="Copy link"
        confirm="Done"
        cancel={null}
        paint="snow"
        initialFocus={link}
        onConfirm={() => setManual(false)}
        onClose={() => setManual(false)}
      >
        <input
          ref={link}
          className="input"
          aria-label="Page link"
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
        />
      </ConfirmDialog>
    ),
  };
}

export const SHARE_LINK = "Share link";

export function SharePage() {
  const page = useSharePage();
  if (!page) return null;
  return (
    <>
      <IconButton variant="quiet" label={SHARE_LINK} onClick={page.share}>
        <Share2 size={18} aria-hidden />
      </IconButton>
      {page.dialog}
    </>
  );
}

/** What the head of a page with its own address offers where the window has no
 * address bar, or the device has the app. */
export function PageTools() {
  const installed = typeof window !== "undefined" && !embedded && appWindow();
  const link = useHandoff();
  if (link)
    return (
      <a
        className="button button--quiet icon-button"
        href={link.href}
        aria-label={link.label}
        title={link.label}
        referrerPolicy="no-referrer"
      >
        <Smartphone size={18} aria-hidden />
      </a>
    );
  return installed ? <SharePage /> : null;
}

/** A sheet covers both the installed Share button and the browser app switcher. */
export function PageSheet({
  as: Layer = Sheet,
  titleContent,
  ...props
}: ComponentProps<typeof Sheet> & { as?: typeof Sheet }) {
  const installed = typeof window !== "undefined" && !embedded && appWindow();
  const link = useHandoff();
  return (
    <Layer
      {...props}
      titleContent={
        installed || link ? (
          <div className="page-sheet-title">
            {titleContent || (
              <span className="display" aria-hidden>
                {props.title}
              </span>
            )}
            <PageTools />
          </div>
        ) : (
          titleContent
        )
      }
    />
  );
}

/** For a task outside a side whose thing stands in the address: the same tools in its sheet's head
 * and in its pane. */
export const SHARED = { sheet: PageSheet, tools: <PageTools /> };
