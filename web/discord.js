export const isActivity = new URLSearchParams(location.search).has("frame_id");
let auth;
let activity;
let pending;
let navigationReady = false;
async function authorize() {
  if (!isActivity) return null;
  if (auth && auth.expires > Date.now() + 30_000) return auth;
  if (!pending)
    pending = (async () => {
      const response = await fetch("/api/config");
      if (!response.ok) throw new Error("Discord setup required.");
      const { applicationId } = await response.json();
      activity ||= await import("/activity.js");
      auth = await activity.authorize(applicationId);
      return auth;
    })().finally(() => {
      pending = null;
    });
  return pending;
}
// The system's toast, complete in itself: the apps, the guides and the emoji
// page all load this file, and their style sheets differ. Constructed sheets
// are allowed by a policy that refuses inline styles.
const noticeStyle = `
.discord-notice { --rise: calc(100vw * var(--tan, .0875)); position: fixed; z-index: 60; inset: auto 0 var(--app-nav-clearance, var(--notice-foot, 0px)); box-sizing: border-box; width: auto; max-width: none; margin: 0; border: 0; padding: calc(var(--rise) + 5px) 0 0; overflow: hidden; background: #000; color: #000; clip-path: polygon(0 var(--rise), 100% 0, 100% 100%, 0 100%); }
.discord-notice::before { content: ""; position: absolute; inset: 0; background: #f3f7f8; clip-path: polygon(0 calc(var(--rise) + 5px), 100% 5px, 100% 100%, 0 100%); }
.discord-notice > div { position: relative; display: flex; align-items: center; min-height: 60px; padding: 0 16px max(0px, env(safe-area-inset-bottom)); font: 800 1.25rem/1.05 var(--font-display, var(--heading, sans-serif)); font-stretch: 82%; word-spacing: .06em; transform: skewY(-5deg); transform-origin: 0 0; }
.discord-notice svg { position: relative; flex: none; width: 24px; height: 24px; margin-inline: 4px 24px; color: #fff; }
.discord-notice > div::before { content: ""; position: absolute; inset: 0 auto -40px 0; width: 58px; background: #2d3438; clip-path: polygon(0 0, 100% 0, calc(100% - 16px) 100%, 0 100%); }
@media (min-width: 48em) {
  .discord-notice { inset: auto auto calc(20px + var(--app-nav-clearance, 0px)) 0; width: min(18.25rem, 100vw); padding: 0; background: #f3f7f8; clip-path: polygon(0 0, 100% 0, calc(100% - 14px) 100%, 0 100%); }
  .discord-notice::before, .discord-notice > div::before { content: none; }
  .discord-notice > div { min-height: 56px; padding: 4px 34px 4px 24px; font: 750 1rem/1.3 var(--font-body, var(--body, sans-serif)); font-stretch: normal; word-spacing: 0; transform: none; }
  .discord-notice svg { width: 20px; height: 20px; margin-inline: 0 10px; color: inherit; }
}
@media (prefers-reduced-motion: no-preference) {
  .discord-notice { transition: translate 180ms cubic-bezier(.2, .8, .2, 1); }
  @starting-style { .discord-notice:popover-open { translate: 0 100%; } }
}
@media (forced-colors: active) { .discord-notice > div { border: 1px solid; } }
`;
let notice;
let noticeTimer;
function showNotice(text) {
  if (!notice) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(noticeStyle);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    notice = document.createElement("div");
    notice.className = "discord-notice";
    notice.popover = "manual";
    notice.setAttribute("role", "status");
    notice.innerHTML =
      '<div><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg><span></span></div>';
    document.body.append(notice);
  }
  clearTimeout(noticeTimer);
  const line = notice.querySelector("span");
  line.textContent = "";
  if (notice.matches(":popover-open")) notice.hidePopover();
  notice.showPopover();
  // A live region is read only when its words change after it is on the page.
  requestAnimationFrame(() => {
    line.textContent = text;
  });
  noticeTimer = setTimeout(() => notice.hidePopover(), 4000);
}
async function openLink(url) {
  try {
    const response = await fetch("/api/config");
    if (!response.ok) throw new Error("Discord setup required.");
    const { applicationId } = await response.json();
    activity ||= await import("/activity.js");
    await activity.connect(applicationId);
    await activity.openExternal(url);
  } catch {
    showNotice("Unable to open the link.");
  }
}
export async function prepareDiscord() {
  if (isActivity && !navigationReady) {
    navigationReady = true;
    document.querySelector("#logout")?.setAttribute("hidden", "");
    document.addEventListener("click", (event) => {
      const anchor = event.target.closest?.("a[href]");
      if (!anchor || anchor.hasAttribute("download")) return;
      const target = new URL(anchor.href, location.href);
      if (
        target.origin === location.origin &&
        target.hash &&
        target.pathname === location.pathname
      )
        return;
      if (
        target.origin === location.origin &&
        [
          "/",
          "/dashboard",
          "/profile",
          "/profiles",
          "/people",
          "/teams",
          "/emojis",
        ].includes(target.pathname)
      ) {
        // Preserve Discord's frame context when navigating between app pages.
        for (const [name, value] of new URLSearchParams(location.search))
          if (!target.searchParams.has(name))
            target.searchParams.set(name, value);
        anchor.href = target.href;
      } else if (["https:", "http:"].includes(target.protocol)) {
        event.preventDefault();
        if (target.origin === location.origin)
          target.host = "__CANONICAL_HOST__";
        openLink(target.href);
      }
    });
  }
  return (await authorize())?.guildId;
}
export async function apiFetch(path, options = {}) {
  // Never attach the in-memory bearer to a third-party URL.
  const target = new URL(path, location.href);
  if (target.origin === "null" || target.origin !== location.origin)
    throw new Error("Invalid API origin.");
  const session = await authorize();
  const headers = new Headers(options.headers);
  if (session) {
    headers.set("Authorization", `Bearer ${session.session}`);
    if (options.method && options.method !== "GET")
      headers.set("X-CSRF-Token", session.csrf);
  }
  return fetch(target, { ...options, headers });
}
