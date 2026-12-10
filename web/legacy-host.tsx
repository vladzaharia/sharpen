import { useEffect, useMemo } from "react";
import { appMoved } from "../src/copy";
import { embedded } from "./client";
import { installedWindow, legacyNotice } from "./hosts";
import { Notice } from "./ui";

/** An app opened at its old apex path: a browser tab moves to the app's host, an installed window stays and shows the new address. */
export function LegacyHostNotice() {
  const notice = useMemo(
    () => legacyNotice(location.href, embedded, installedWindow()),
    [],
  );
  useEffect(() => {
    if (notice.action === "redirect") location.replace(notice.target.href);
  }, [notice]);
  if (notice.action !== "notice") return null;
  return (
    <Notice>
      <a href={notice.target.href}>
        {appMoved(notice.name, notice.target.host)}
      </a>
    </Notice>
  );
}
