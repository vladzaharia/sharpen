/**
 * Names and places read from another site are shown to teams, so they keep no address and, for free text, no markup.
 */

import { htmlText } from "../util";

/** A scheme, "www." or a bare host name with a common ending, with whatever path follows it. Each starts only at the
 * start of its own run and a scheme's length is bounded, so reading stays in proportion to the text. */
const ADDRESS =
  /(?:[a-z][a-z0-9+.-]{0,30}:\/\/|www\.)\S*|(?<![\p{L}\p{N}.-])(?:[a-z0-9-]{1,63}\.)+(?:com|net|org|gg|io|co|ca|us|me|ly|app|dev|xyz|info|biz|ru|tv|link|shop|site|online|top|club|ai|gift|live|store|uk|de|fr|eu)(?![\p{L}\p{N}-])(?:[/?#:]\S*)?/giu;

/** A host name with nothing else, which some teams are called. */
const BARE_HOST = /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u;

/** The text with its addresses taken out, repeated until none is left. A value that is only a host name keeps its
 * words, with the dots broken so nothing makes a link of it: a team so named must not lose its games. */
export function withoutAddresses(value: string): string {
  let text = value;
  for (let next = text.replace(ADDRESS, ""); next !== text; ) {
    text = next;
    next = text.replace(ADDRESS, "");
  }
  if (!text.trim() && BARE_HOST.test(value.trim()))
    return value.trim().replaceAll(".", " ");
  return text === value ? value : text.replace(/\s+/g, " ").trim();
}

/** `htmlText` of a league page: what it says, without addresses. */
export const pageText = (fragment: string): string =>
  withoutAddresses(htmlText(fragment));

/** Short free text, such as a calendar's: links unwrapped to their words, no tags, markup, hidden characters or
 * addresses. Markup goes first, so what it split cannot come together as an address afterwards. */
export function plainText(value: string): string {
  return withoutAddresses(
    value
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]*>/g, "")
      .replace(/[<>[\]`*_~|\\\p{Cc}\p{Cf}]/gu, ""),
  )
    .replace(/\s+/g, " ")
    .trim();
}
