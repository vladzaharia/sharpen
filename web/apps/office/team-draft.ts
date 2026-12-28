import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { jerseySettings, storedJerseys } from "../../../src/core/jerseys";
import type { Team } from "../../../src/profiles";
import {
  sameTeam,
  TEAM_EDIT_CHANGED,
  TEAM_EDIT_REMOVED,
  teamSnapshot,
} from "../../../src/team-edit";
import {
  type Choice,
  endpoint,
  get,
  post,
  request,
  type Teams,
  workspaceKey,
} from "../../client";
import { useRosterDenial } from "../../office-roster";
import { accessRefused } from "../../query-client";
import { formData, TEAM_COLOR_FALLBACK, toast } from "../../ui";
import { useWrite } from "../../use-write";
import { useWorkspace } from "../../workspace";
import { accent, imageData } from "./team-logo";
import { readTeams } from "./teams-data";

export type TeamDraft = ReturnType<typeof useTeamDraft>;

/** The emojis a team can pick: what Discord lists, and the team's own logos even when it does not list them. */
export const emojiChoices = (
  listed: readonly Choice[],
  ...own: (Choice | undefined)[]
) => {
  const choices = new Map<string, Choice>();
  for (const emoji of [...listed, ...own])
    if (emoji && !choices.has(emoji.id)) choices.set(emoji.id, emoji);
  return [...choices.values()];
};

/** The fields of one team, its logo and what someone else saved meanwhile. */
export function useTeamDraft(
  team: Team | undefined,
  data: Teams,
  onSaved: (message: string, removed?: boolean) => void,
) {
  const { guild } = useWorkspace();
  const denied = useRosterDenial(guild, "teams");
  const queryClient = useQueryClient();
  const directory = team ? null : data.leagueOptions;
  const [picked, setPicked] = useState("");
  const [teamUrl, setTeamUrl] = useState("");
  const manual = !directory || picked === "manual" || !directory.teams.length;
  const [manualName, setName] = useState(team?.name ?? "");
  const name = manual
    ? manualName
    : (directory.teams.find((t) => t.key === picked)?.name ?? "");
  const [logo, setLogo] = useState<Choice | undefined>(
    team?.logo_emoji_id
      ? { id: team.logo_emoji_id, name: team.logo_emoji_name ?? "team" }
      : undefined,
  );
  const [color, setColor] = useState(
    () =>
      team?.label_color ??
      (getComputedStyle(document.documentElement)
        .getPropertyValue("--team-color")
        .trim() ||
        TEAM_COLOR_FALLBACK),
  );
  const [jerseys, setJerseys] = useState(() => jerseySettings(team));
  const [uploading, setUploading] = useState(false);
  const [fileError, setFileError] = useState("");
  // The server's answer to a picture stands in the foot; a file of the wrong kind, at the field.
  const [fileRefusal, setFileRefusal] = useState("");
  const [adopted, setAdopted] = useState<string>();
  const write = useWrite(guild, data.csrf, true);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<Error>();
  const [conflict, setConflict] = useState(false);
  const [emojiEdited, setEmojiEdited] = useState(false);
  const busy = uploading || write.isPending || reading;
  const tiles = data.teamModule;
  // A saved team's logo is the server's: every tile action commits at once.
  const stored = team ? data.logos[team.id] : undefined;
  const current = data.teams.find((candidate) => candidate.id === team?.id);
  const latest = current && stored ? teamSnapshot(current, stored) : undefined;
  const [baseline, setBaseline] = useState(latest);
  // Logo tiles commit independently. Without an emoji draft, saving the form
  // preserves the displayed source and never writes back a superseded logo.
  const expectedTeam =
    latest && baseline && !emojiEdited
      ? {
          ...latest,
          name: baseline.name,
          labelColor: baseline.labelColor,
          jerseys: baseline.jerseys,
        }
      : baseline;
  const activeLogo =
    !team || emojiEdited || !stored
      ? logo
      : stored.emojiId
        ? { id: stored.emojiId, name: stored.emojiName ?? "team" }
        : undefined;
  const emojis = emojiChoices(
    data.emojis,
    stored?.emojiId
      ? { id: stored.emojiId, name: stored.emojiName ?? "team" }
      : undefined,
    activeLogo,
  );
  const removed = !!team && !current;
  const stale =
    !!team && (!latest || conflict || !sameTeam(latest, expectedTeam));
  const blocked = busy || stale;
  const pendingRead = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pendingRead.current?.abort(), []);
  async function reload() {
    pendingRead.current?.abort();
    const controller = new AbortController();
    pendingRead.current = controller;
    setReading(true);
    setReadError(undefined);
    try {
      const next = await readTeams(guild, controller.signal);
      if (controller.signal.aborted) return;
      queryClient.setQueryData([...workspaceKey(guild), "teams"], next);
    } catch (error) {
      if (!controller.signal.aborted && !denied(error))
        setReadError(
          error instanceof Error ? error : new Error("Unable to load teams."),
        );
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }
  function resume(keep: boolean) {
    if (!latest) return;
    if (!keep || name === baseline?.name) setName(latest.name);
    if (!keep || color === baseline?.labelColor) setColor(latest.labelColor);
    if (!keep || (JSON.stringify(jerseys) ?? null) === baseline?.jerseys)
      setJerseys(storedJerseys(latest.jerseys));
    if (!keep) {
      setEmojiEdited(false);
      setAdopted(undefined);
    }
    setBaseline(latest);
    setConflict(false);
    write.reset();
  }
  const hasUpload = Boolean(
    stored
      ? stored.upload || (stored.source === "upload" && stored.emojiId)
      : adopted,
  );
  const source = stored?.source ?? "upload";
  const hasLeague = Boolean(stored?.league);
  const leagueState = (team && data.leagueLogos[team.id]) || "no-link";
  // The League tile is there when the team's source offers logos, or an image from one is stored.
  const showLeague = hasLeague || Boolean(team && team.id in data.leagueLogos);
  // Poll only the open editor. Keep unsaved fields while its logo becomes available.
  const polling = leagueState === "pending" || leagueState === "retrying";
  const teamId = team?.id;
  useEffect(() => {
    if (!polling || !teamId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const { logos, leagueLogos } = await get<
          Pick<Teams, "logos" | "leagueLogos">
        >("/api/teams", {
          guild,
          values: { logos: "1" },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (teamId && leagueLogos[teamId] !== leagueState) {
          queryClient.setQueryData<Teams>(
            [...workspaceKey(guild), "teams"],
            (current) =>
              current && current.leagueLogos[teamId] === leagueState
                ? { ...current, logos, leagueLogos }
                : current,
          );
          return;
        }
      } catch (error) {
        if (accessRefused(error) && !controller.signal.aborted) {
          await queryClient.resetQueries({
            queryKey: [...workspaceKey(guild), "teams"],
            exact: true,
          });
          return;
        }
        // A temporary connection failure leaves the form intact for the next read.
      }
      if (!controller.signal.aborted)
        timer = setTimeout(refresh, leagueState === "retrying" ? 30000 : 5000);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [guild, teamId, leagueState, polling, queryClient]);
  const shown = activeLogo?.id;
  const tileImage = (kind: "upload" | "league") =>
    team && stored && (source !== kind || !shown)
      ? endpoint("/api/logo-image", guild, {
          team: team.id,
          source: kind,
          v: stored[kind],
        }).toString()
      : undefined;
  async function choose(next: "upload" | "league") {
    if (!team || blocked || next === source) return;
    setFileError("");
    setFileRefusal("");
    try {
      await write.mutateAsync({
        action: "team-logo-source",
        teamId: team.id,
        source: next,
      });
      setEmojiEdited(false);
    } catch (error) {
      denied(error);
    }
  }

  async function changeLogo(value: string) {
    const emoji = emojis.find((item) => item.id === value);
    setLogo(emoji);
    setEmojiEdited(true);
    setAdopted(undefined);
    setFileError("");
    setFileRefusal("");
    if (!emoji) return;
    setUploading(true);
    try {
      const image = await request(
        endpoint("/api/emoji-image", guild, { id: value }),
      );
      const suggestion = await accent(await image.blob());
      if (suggestion)
        setColor((current) => (current === color ? suggestion : current));
    } catch {
      // A missing color suggestion leaves the existing editable value in place.
    } finally {
      setUploading(false);
    }
  }
  async function upload(file?: File) {
    if (!file) return;
    write.reset();
    setFileError("");
    setFileRefusal("");
    if (
      file.size > 256 * 1024 ||
      !["image/png", "image/jpeg", "image/gif"].includes(file.type)
    ) {
      setFileError("Choose a PNG, JPEG, or GIF under 256 KB.");
      return;
    }
    setUploading(true);
    try {
      const { emoji, hash } = await post<{ emoji: Choice; hash: string }>(
        "/api/team-logo",
        guild,
        data.csrf,
        { image: await imageData(file), teamName: name, teamId: team?.id },
      );
      setLogo(emoji);
      setEmojiEdited(!team || !tiles);
      setAdopted(hash);
      if (team)
        await queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
      toast("Logo uploaded.");
      const suggestion = await accent(file).catch(() => undefined);
      if (suggestion)
        setColor((current) => (current === color ? suggestion : current));
    } catch (error) {
      if (denied(error)) return;
      setFileRefusal(
        error instanceof Error ? error.message : "Unable to upload logo.",
      );
    } finally {
      setUploading(false);
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    formData(event);
    if (blocked || !name.trim() || (!manual && !picked)) return;
    try {
      await write.mutateAsync({
        action: "team-save",
        ...(manual
          ? teamUrl.trim()
            ? { teamUrl: teamUrl.trim() }
            : {}
          : { leagueTeam: picked }),
        id: team?.id,
        expectedTeam,
        name: name.trim(),
        logoEmojiId: activeLogo?.id,
        logoEmojiName: activeLogo?.name,
        logoImage: adopted && !team ? adopted : undefined,
        labelColor: color,
        ...(jerseys ?? { jerseyColors: null }),
      });
      onSaved("Team saved.");
    } catch (error) {
      if (denied(error)) return;
      if (
        error instanceof Error &&
        [TEAM_EDIT_CHANGED, TEAM_EDIT_REMOVED].includes(error.message)
      ) {
        setConflict(true);
        await reload();
      }
    }
  }
  const act = async (payload: object) => {
    try {
      await write.mutateAsync(payload);
      return true;
    } catch (error) {
      denied(error);
      return false;
    }
  };
  return {
    act,
    activeLogo,
    baseline,
    blocked,
    busy,
    changeLogo,
    choose,
    color,
    current,
    directory,
    emojiEdited,
    emojis,
    fileError,
    fileRefusal,
    hasLeague,
    hasUpload,
    jerseys,
    latest,
    leagueState,
    manual,
    name,
    picked,
    readError,
    reading,
    reload,
    removed,
    resume,
    save,
    setColor,
    setJerseys,
    setName,
    setPicked,
    setTeamUrl,
    showLeague,
    shown,
    source,
    stale,
    stored,
    teamUrl,
    tileImage,
    tiles,
    upload,
    uploading,
    write,
  };
}
