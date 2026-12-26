import { YOUR_CREDITS } from "../../copy";
import { playerPaths } from "../../core/player-paths";
import {
  creditMonthName,
  creditWords,
  entryAmount,
  entryName,
  monthlyActivity,
  plans,
} from "../../credits/catalog";
import { creditStatement } from "../../credits/ledger";
import { webUrl } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import type { MessageRows } from "../../protocol";
import { check, link, row, type Training } from "./discord-controls";

// Players use personal training. Captains and alternates use Group ice
// for the team. Never carry an account or a balance in a component id.
export function usagePage(c: Training, monthPicker: boolean) {
  const { teamId, guildId, userId, now, review } = c.actor;
  check(!review);
  const match = /^(\d{4}-\d{2})(?:\.(\d+))?$/.exec(
    (monthPicker ? c.value : c.arg) ?? "",
  );
  check((!monthPicker && !c.arg) || match);
  const before = match?.[2] ? Number(match[2]) : undefined;
  check(before === undefined || (Number.isSafeInteger(before) && before > 0));
  const {
    balance: b,
    entries,
    summary,
    months,
    month,
  } = creditStatement(c.sql, { teamId, userId: c.staff ? null : userId }, now, {
    month: match?.[1],
    before,
  });
  const lines = [
    `${textEmoji("stats")} **${c.staff ? "Team credits" : YOUR_CREDITS}** · ${plans[b.plan].name} · ${creditMonthName(b.month)}`,
    `**${creditWords(b.available)} available** · ${b.included} monthly · ${b.grantBalance} from grants`,
    `${b.used} used · ${b.reserved} reserved`,
    `${textEmoji("history")} **${creditMonthName(month)} activity**`,
  ];
  if (month !== b.month) lines.push(monthlyActivity(summary));
  const shown = entries.slice(0, 8);
  if (!shown.length) lines.push("No credit activity.");
  for (const entry of shown)
    lines.push(
      `${c.day(entry.at)} · ${entryName(entry)} · ${entryAmount(entry)}`,
    );
  const rows: MessageRows = [];
  if (months.length > 1) {
    const start = Math.max(0, months.indexOf(month) - 12);
    rows.push(
      c.select(
        "usage-month",
        "Usage month",
        months.slice(start, start + 25).map((value) => ({
          label: creditMonthName(value),
          value,
          default: month === value,
        })),
      ),
    );
  }
  const last = shown.at(-1);
  const url = new URL(
    webUrl(c.staff ? "/apps/gameday" : playerPaths.home, guildId),
  );
  url.searchParams.set("team", teamId);
  url.searchParams.set("side", `credits/${teamId}`);
  rows.push(
    row(
      c.home,
      ...(before || month !== b.month
        ? [c.button("usage", "Latest activity")]
        : []),
      ...(last && entries.length > shown.length
        ? [c.button("usage", "Older activity", `${month}.${last.id}`)]
        : []),
      link("Credits", url.href),
    ),
  );
  return c.page("Credits", lines, rows);
}
