import { MAIL_CODE_LABEL, mailCode } from "../copy";
import { APP_DEFAULT_ACCENTS, APP_SNOW } from "../core/app-names";

/** One piece of an email under its block. */
export type MailPart =
  | { is: "line"; text: string }
  | { is: "small"; text: string }
  | { is: "steps"; steps: readonly string[] }
  /** The one button. `before` leads to its address where there are no buttons: in plain text. */
  | { is: "button"; text: string; link: string; before: string }
  | { is: "link"; text: string; link: string };

export interface MailContent {
  subject: string;
  heading: string;
  block: MailBlock;
  code?: string;
  /** The line an inbox shows under the subject. */
  preview: string;
  parts: readonly MailPart[];
}

/** The colour an email opens with, and the letters on it. */
const BLOCKS = {
  sharpen: { fill: APP_DEFAULT_ACCENTS.auth, ink: "#000000" },
  player: { fill: APP_DEFAULT_ACCENTS.player, ink: "#000000" },
  gameday: { fill: APP_DEFAULT_ACCENTS.gameday, ink: "#000000" },
  removed: { fill: "#1c2226", ink: APP_SNOW },
} as const;
export type MailBlock = keyof typeof BLOCKS;

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif";
const TABLE =
  'role="presentation" cellpadding="0" cellspacing="0" border="0"' as const;

const row = (inner: string) =>
  `<tr><td style="padding:0 24px">${inner}</td></tr>`;
const gap = (height: number) =>
  `<tr><td height="${height}" style="height:${height}px;padding:0;font-size:0;line-height:0">&nbsp;</td></tr>`;

function partHtml(part: MailPart): string {
  switch (part.is) {
    case "line":
      return row(
        `<p class="t" style="margin:0 0 16px;font:400 17px/1.5 ${FONT};color:#111111">${escapeHtml(part.text)}</p>`,
      );
    case "small":
      return row(
        `<p class="m" style="margin:0 0 10px;font:400 15px/1.5 ${FONT};color:#4d565c">${escapeHtml(part.text)}</p>`,
      );
    case "steps":
      return row(
        `<table ${TABLE} style="margin:0 0 14px">${part.steps
          .map(
            (step, i) =>
              `<tr><td class="t" valign="top" style="padding:0 14px 12px 0;font:700 17px/1.5 ${FONT};color:#111111">${i + 1}</td><td class="t" style="padding:0 0 12px;font:400 17px/1.5 ${FONT};color:#111111">${escapeHtml(step)}</td></tr>`,
          )
          .join("")}</table>`,
      );
    case "button":
      return row(
        `<table ${TABLE} style="margin:0 0 22px"><tr><td class="b" bgcolor="#000000" style="border-radius:8px;background-color:#000000;mso-padding-alt:18px 28px"><a class="bt" style="display:block;padding:18px 28px;font:700 18px/1.2 ${FONT};color:#ffffff;text-decoration:none" href="${escapeHtml(part.link)}">${escapeHtml(part.text)}</a></td></tr></table>`,
      );
    case "link":
      return row(
        `<p style="margin:8px 0 0"><a class="t" style="display:inline-block;padding:12px 0;font:600 15px/1.4 ${FONT};color:#111111;text-decoration:underline" href="${escapeHtml(part.link)}">${escapeHtml(part.text)}</a></p>`,
      );
  }
}

/** Set in two halves to be read; the gap is padding, so it is copied and filled in as one number. */
function codeHtml(code: string, ink: string) {
  const half = Math.ceil(code.length / 2);
  return `<p style="margin:24px 0 0;font:600 17px/1.3 ${FONT};color:${ink}">${escapeHtml(MAIL_CODE_LABEL)}</p><p style="margin:2px 0 0;font:800 54px/1.1 ${FONT};letter-spacing:-0.01em;white-space:nowrap;color:${ink}">${escapeHtml(code.slice(0, half))}<span style="padding-left:14px">${escapeHtml(code.slice(half))}</span></p>`;
}

/** Keeps the words of the email itself out of the inbox line. */
const PREVIEW_END = "&#847;&zwnj;&nbsp;".repeat(60);

/** The email as it is sent: tables and inline styles, no picture, no font of ours, no link but the one it is about.
 * The slope under the block is a hard-edged background: a mail program that leaves it out ends the block level. Its lower
 * half is clear, so it holds on any ground a program puts under it. Without the style element the email is the light one. */
export function mailHtml(mail: MailContent): string {
  const { fill, ink } = BLOCKS[mail.block];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><meta name="format-detection" content="telephone=no, date=no, address=no, email=no"><title>${escapeHtml(mail.subject)}</title>
<style>:root { color-scheme: light dark; supported-color-schemes: light dark; } a:focus-visible { outline: 3px solid #1a73e8; outline-offset: 3px; }
@media (min-width: 600px) { .cut { height: 52px !important; } }
@media (prefers-color-scheme: dark) { .g { background-color: #000000 !important; } .t { color: ${APP_SNOW} !important; } .m { color: #b9c3c9 !important; } .b { background-color: ${fill} !important; } .bt { color: #000000 !important; } }</style>
<!--[if mso]><style>* { font-family: Arial, sans-serif !important; }</style><![endif]--></head>
<body class="g" style="margin:0;padding:0;background-color:#ffffff">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeHtml(mail.preview)}${PREVIEW_END}</div>
<table class="g" ${TABLE} width="100%" style="background-color:#ffffff"><tr><td align="center">
<!--[if mso]><table ${TABLE} width="600"><tr><td><![endif]-->
<table ${TABLE} width="100%" style="max-width:600px;text-align:left">
<tr><td bgcolor="${fill}" style="padding:20px 24px 4px;background-color:${fill};color:${ink}"><p style="margin:0 0 26px;font:700 17px/1.2 ${FONT};color:${ink}">Sharpen</p><h1 style="margin:0;font:800 ${mail.heading.length > 20 ? 34 : 42}px/1.04 ${FONT};letter-spacing:-0.03em;color:${ink}">${escapeHtml(mail.heading)}</h1>${mail.code === undefined ? "" : codeHtml(mail.code, ink)}</td></tr>
<tr><td class="cut" height="34" style="height:34px;padding:0;font-size:0;line-height:0;background-image:linear-gradient(to bottom right,${fill} 49.7%,transparent 50.3%)">&nbsp;</td></tr>
${gap(18)}
${mail.parts.map(partHtml).join("\n")}
${gap(24)}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}

function partText(part: MailPart): string {
  switch (part.is) {
    case "line":
    case "small":
      return part.text;
    case "steps":
      return part.steps.map((step, i) => `${i + 1}. ${step}`).join("\n");
    case "button":
      return `${part.before}\n${part.link}`;
    case "link":
      return `${part.text}\n${part.link}`;
  }
}

/** The same words for a program that shows no HTML. */
export const mailText = (mail: MailContent): string =>
  [
    mail.code === undefined ? `${mail.heading}.` : mailCode(mail.code),
    ...mail.parts.map(partText),
  ].join("\n\n");
