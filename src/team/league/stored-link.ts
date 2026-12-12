import {
  LEGACY_LINK_KEY,
  type LinkKeyConfig,
  linkAad,
  linkKeys,
  openLink,
  sealLink,
} from "./link-secret";

/** Opens the current link and upgrades old ciphertext only while it still belongs to this team and source. */
export async function readStoredLink(
  sql: SqlStorage,
  env: LinkKeyConfig | undefined,
  teamId: string,
  source: string,
) {
  const ring = linkKeys(env);
  if (!ring) return null;
  const stored = sql
    .exec<{
      secret: ArrayBuffer | null;
      secret_iv: ArrayBuffer | null;
      key_id: string | null;
      url_hash: string | null;
    }>(
      "SELECT secret, secret_iv, json_extract(link_json, '$.keyId') AS key_id, json_extract(link_json, '$.urlHash') AS url_hash FROM team_league_sources WHERE team_id=? AND source=?",
      teamId,
      source,
    )
    .toArray()[0];
  if (!stored?.secret || !stored.secret_iv) return null;
  const id = stored.key_id ?? LEGACY_LINK_KEY;
  const aad = linkAad(teamId, source);
  const url = await openLink(
    ring.keys.get(id),
    { secret: stored.secret, iv: stored.secret_iv },
    aad,
  );
  if (!url) return null;
  const match = [teamId, source, stored.secret_iv, stored.secret] as const;
  const current = "WHERE team_id=? AND source=? AND secret_iv=? AND secret=?";
  let unchanged: boolean;
  if (id === ring.id) {
    unchanged =
      sql
        .exec(`SELECT 1 FROM team_league_sources ${current}`, ...match)
        .toArray().length > 0;
  } else {
    const next = await sealLink(ring.active, url, aad);
    if (!next) return null;
    unchanged =
      sql.exec(
        `UPDATE team_league_sources SET secret=?, secret_iv=?, link_json=json_set(coalesce(link_json, '{}'), '$.keyId', ?) ${current}`,
        next.secret,
        next.iv,
        ring.id,
        ...match,
      ).rowsWritten > 0;
  }
  // Another reader can re-seal the same link while the cryptography is pending.
  if (
    !unchanged &&
    (!stored.url_hash ||
      !sql
        .exec(
          "SELECT 1 FROM team_league_sources WHERE team_id=? AND source=? AND secret IS NOT NULL AND json_extract(link_json, '$.urlHash')=?",
          teamId,
          source,
          stored.url_hash,
        )
        .toArray().length)
  )
    return null;
  return { url, hash: stored.url_hash };
}
