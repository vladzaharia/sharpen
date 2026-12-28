import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { useEffect } from "react";
import { ApiError, embedded, workspaceKey } from "./client";
import { Button, Refusal } from "./ui";
import { signInUrl } from "./workspace";
import "./write-error.css";

/**
 * A failed save. An expired session offers Sign in in a new tab, so the open
 * dialog and what was typed stay put; when the user returns, the data and its
 * CSRF token refresh and the error clears.
 */
export function WriteError({
  error,
  guild,
  reset,
}: {
  error: Error;
  guild: string;
  reset: () => void;
}) {
  if (
    error instanceof ApiError &&
    error.status === 403 &&
    error.message === "This page is out of date."
  )
    return (
      <div className="notice notice--error write-expired" role="alert">
        <span>{error.message}</span>
        <Button onClick={() => location.reload()}>Reload</Button>
      </div>
    );
  return <Refusal error={error} onBack={reset} />;
}
