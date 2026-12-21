import { useLocation } from "@tanstack/react-router";
import { Share2, Smartphone } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { APP_NAMES } from "../../src/core/app-names";
import { devicePage, openInApp } from "../../src/core/page-link";
import { embedded } from "../client";
import { appWindow } from "../hosts";
import { IconButton, Modal, Sheet, toast } from "../ui";
import { useCurrentPage } from "../use-current-page";

/** A browser on the app's own domain may keep a universal link in the tab. */
export function OpenInApp() {
  const here = new URL(location.href);
  const page = devicePage(here);
  const href = openInApp(here, navigator.userAgent);
  if (!page || !href) return null;
  return (
    <a className="open-in-app" href={href} referrerPolicy="no-referrer">
      <Smartphone size={16} aria-hidden /> Open in {APP_NAMES[page.app]}
    </a>
  );
}

/** Installed windows have no address bar. Share only the public destination,
 * even when this install is still using an old app origin. */
export function SharePage() {
  const { pathname, searchStr } = useLocation();
  const page = devicePage(new URL(pathname + searchStr, location.origin));
  const current = useCurrentPage();
  const [manual, setManual] = useState(false);
  if (!page) return null;
  const url = page.href;
  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError")
          return;
      }
    }
    if (!current()) return;
    try {
      await navigator.clipboard.writeText(url);
      if (current()) toast("Link copied");
    } catch {
      if (current()) setManual(true);
    }
  }
  return (
    <>
      <IconButton
        variant="quiet"
        label="Share link"
        onClick={() => void share()}
      >
        <Share2 size={18} aria-hidden />
      </IconButton>
      {manual && (
        <Modal title="Copy link" onClose={() => setManual(false)}>
          <input
            aria-label="Page link"
            readOnly
            value={url}
            onFocus={(e) => e.currentTarget.select()}
          />
        </Modal>
      )}
    </>
  );
}

/** A page opened as a sheet covers the app's normal Share button. */
export function PageSheet({
  as: Layer = Sheet,
  titleContent,
  ...props
}: ComponentProps<typeof Sheet> & { as?: typeof Sheet }) {
  const installed = typeof window !== "undefined" && !embedded && appWindow();
  return (
    <Layer
      {...props}
      titleContent={
        installed ? (
          <div className="page-sheet-title">
            {titleContent || (
              <span className="display" aria-hidden>
                {props.title}
              </span>
            )}
            <SharePage />
          </div>
        ) : (
          titleContent
        )
      }
    />
  );
}
