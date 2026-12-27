import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink as OpensOutside } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { nativeClient } from "../../src/core/native-client";
import { isReviewGuild } from "../../src/core/review-scope";
import { teamTextError } from "../../src/core/team-text";
import { deviceKey } from "../../src/mobile/model";
import { appHref, profileQuery } from "../client";
import { Styles } from "../shell/styles";
import styles from "../shell/team-text.css?url";
import { ConfirmDialog, clearToasts, toast } from "../ui";
import { ExternalLink, useWorkspace } from "../workspace";

type Prompt = { key: string; finish: (accepted: boolean) => void };

/** Ask before saving to the offline queue, too. Store only a flag per app,
 * account and effective date. The sample club has a new identity each visit. */
export function useTeamText(accept = "Accept and share") {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  const [prompt, show] = useState<Prompt | null>(null);
  const receipt = useId();
  useEffect(() => () => clearToasts(receipt), [receipt]);
  function key() {
    const viewer = client.getQueryData(profileQuery(guild).queryKey);
    if (!viewer?.profile.discord_id || viewer.guildId !== guild) return null;
    const scope = deviceKey(
      "team-text",
      viewer.profile.discord_id,
      isReviewGuild(guild) ? guild : null,
    );
    return `terms.2026-12-26.${scope}`;
  }
  function allow(...fields: string[]) {
    clearToasts(receipt);
    for (const field of fields) {
      const issue = teamTextError(field);
      if (issue) {
        toast(issue, "error", receipt);
        return false;
      }
    }
    if (
      !fields.some((field) => field.trim()) ||
      !nativeClient(navigator.userAgent)
    )
      return true;
    const current = key();
    if (!current) {
      toast("Sign in again.", "error", receipt);
      return false;
    }
    try {
      if (localStorage.getItem(current) === "1") return true;
    } catch {
      // Ask again when this installation can't remember the choice.
    }
    return new Promise<boolean>((finish) => show({ key: current, finish }));
  }
  function close(yes: boolean) {
    if (!prompt) return;
    show(null);
    const accepted = yes && key() === prompt.key;
    if (accepted) {
      try {
        localStorage.setItem(prompt.key, "1");
      } catch {
        // The confirmation still applies to this submission.
      }
    }
    prompt.finish(accepted);
  }
  const dialog = prompt && (
    <ConfirmDialog
      title="Accept the terms?"
      confirm={accept}
      cancel="Not now"
      onConfirm={() => close(true)}
      onClose={() => close(false)}
    >
      <Styles href={styles} />
      <ExternalLink className="shell-team-text__terms" href={appHref("/terms")}>
        Read terms of use
        <OpensOutside aria-hidden />
      </ExternalLink>
    </ConfirmDialog>
  );
  return { allow, dialog };
}
