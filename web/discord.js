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
async function openLink(url) {
  try {
    const response = await fetch("/api/config");
    if (!response.ok) throw new Error("Discord setup required.");
    const { applicationId } = await response.json();
    activity ||= await import("/activity.js");
    await activity.connect(applicationId);
    await activity.openExternal(url);
  } catch {
    const notice = document.createElement("div");
    notice.setAttribute("role", "status");
    notice.style.cssText =
      "position:fixed;bottom:1rem;left:50%;transform:translateX(-50%);padding:.5rem 1rem;background:#222;color:#fff;border-radius:.5rem;z-index:9";
    notice.textContent = "Unable to open the link.";
    document.body.appendChild(notice);
    setTimeout(() => notice.remove(), 4000);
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
