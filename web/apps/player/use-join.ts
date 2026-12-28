import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { refusalWords } from "../../../packages/ui/src/states";
import { JOIN_ENDED } from "../../../src/copy";
import { get, post } from "../../client";
import { toast } from "../../ui";
import { useWorkspace } from "../../workspace";
import { type JoinView, joinKey } from "../join-requests";

const PATH = "/api/player/join";

/** The teams that can be asked and my own request, as the server holds them. */
export function useJoin() {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  const key = joinKey(guild, "mine");
  const read = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => get<JoinView>(PATH, { guild, signal }),
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const [busy, setBusy] = useState(false);
  async function send(body: object) {
    if (!read.data) return;
    setBusy(true);
    try {
      const view = await post<JoinView>(PATH, guild, read.data.csrf, body);
      client.setQueryData(key, view);
      // It may have ended some other way before the press arrived.
      const state = view.request?.state;
      if ("id" in body && state && state !== "asked") toast(JOIN_ENDED[state]);
    } catch (error) {
      toast(refusalWords(error), "error");
      await client.invalidateQueries({ queryKey: key });
    }
    setBusy(false);
  }
  return { view: read.data, loading: read.isPending, busy, send };
}
