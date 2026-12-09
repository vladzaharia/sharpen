import { apiFetch, isActivity, prepareDiscord } from "/discord.js";

const $ = (s) => document.querySelector(s);
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};
let guildId = new URLSearchParams(location.search).get("guild") || "";
if (!guildId)
  try {
    guildId = localStorage.getItem("sharpen-server") || "";
  } catch {}
let context;
let signingIn = false;
let currentProfile;
let teamData;
let peopleOffset = 0;
let camera;
let cameraFrame;
let cameraGeneration = 0;
let currentLabel;
let currentBatch = "";
let inventoryOffset = 0;
let batchLabels = [];
let labelIconData = "";
const hollow = (id) =>
  context?.hollows?.find((h) => h.id === id)?.label || id || "Not set";
const when = (seconds) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(seconds * 1000));
const notify = (message, error = false) => {
  $("#status").textContent = message;
  $("#status").classList.toggle("error", error);
};
const endpoint = (path, values = {}) => {
  const url = new URL(path, location.origin);
  if (guildId) url.searchParams.set("guild", guildId);
  for (const [key, value] of Object.entries(values))
    if (value !== undefined && value !== null && value !== "")
      url.searchParams.set(key, value);
  return url;
};
async function api(path, values, payload) {
  const response = await apiFetch(endpoint(path, values), {
    cache: "no-store",
    ...(payload
      ? {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": context?.csrf || teamData?.csrf || "",
          },
          body: JSON.stringify(payload),
        }
      : {}),
  });
  const body = await response.json();
  if (!response.ok) {
    if (response.status === 401) {
      $("#sign-in").hidden = false;
      if (!isActivity && location.pathname === "/profile") {
        signingIn = true;
        location.replace($("#sign-in").href);
      }
    }
    throw new Error(body.error || "Request failed.");
  }
  return body;
}
const mutate = (payload) =>
  api(
    "/api/profile-action",
    {},
    {
      requestId: crypto.randomUUID(),
      equipmentEpoch: context?.equipment?.epoch,
      ...payload,
    },
  );
async function busy(button, action) {
  button.disabled = true;
  try {
    await action();
  } catch (error) {
    notify(error.message, true);
  } finally {
    button.disabled = false;
  }
}
function bindForm(id, action) {
  $(id).addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    busy(form.querySelector('button[type="submit"]'), () =>
      action(new FormData(form)),
    );
  });
}
function button(text, action) {
  const n = el("button", text);
  n.type = "button";
  n.addEventListener("click", (e) => busy(e.currentTarget, action));
  return n;
}
function link(text, path, values, cls = "button") {
  const n = el("a", text, cls);
  n.href = endpoint(path, values);
  return n;
}
function image(id, size = 48) {
  const n = el("img");
  n.src = `https://cdn.discordapp.com/emojis/${id}.png`;
  n.alt = "";
  n.width = size;
  n.height = size;
  return n;
}
function card(profile, includeDiscordName = true) {
  const n = el("div", undefined, "person-card");
  n.append(el("span", profile.person.number || "—", "jersey"));
  if (profile.team?.logo_emoji_id) n.append(image(profile.team.logo_emoji_id));
  const info = el("div", undefined, "person-info");
  const name =
    profile.person.name || (includeDiscordName ? profile.discord_name : "");
  if (name) info.append(el("strong", name));
  info.append(
    el("span", profile.team_name || "Unregistered"),
    el(
      "span",
      profile.preferred_hollow
        ? hollow(profile.preferred_hollow)
        : "No preferred hollow",
    ),
  );
  n.append(info);
  return n;
}
function show(view) {
  $("#portal").hidden = false;
  $("#sign-in").hidden = true;
  for (const n of document.querySelectorAll("main>section"))
    n.hidden = n.id !== view;
  for (const n of document.querySelectorAll("[data-operator]"))
    n.hidden = !context?.operator;
  for (const n of document.querySelectorAll("a[data-portal]")) {
    n.href = endpoint(new URL(n.href).pathname);
    if (new URL(n.href).pathname === location.pathname)
      n.setAttribute("aria-current", "page");
  }
}
function records(host, rows) {
  $(host).replaceChildren(
    ...(rows.length ? rows : [el("div", "None yet.", "empty")]),
  );
}
function record(left, right) {
  const n = el("div", undefined, "record");
  n.append(
    el("span", left),
    typeof right === "string" ? el("strong", right) : right,
  );
  return n;
}
async function loadProfile(id, code) {
  context = await api("/api/profile", { id, code });
  currentProfile = context.profile;
  guildId = context.guildId;
  show("profile-view");
  $("#profile-title").textContent = currentProfile.person.name || "My Profile";
  $("#person-card").replaceChildren(...card(currentProfile, false).childNodes);
  $("#profile-labels").href = endpoint("/labels", {
    id: currentProfile.discord_id,
  });
  const form = $("#profile-form");
  form.elements.name.value = currentProfile.person.name;
  form.elements.number.value = currentProfile.person.number;
  form.elements.teamOverride.value = currentProfile.person.team_override;
  $("#person-team").replaceChildren(
    new Option("Independent / custom", ""),
    ...context.teams.map((t) => new Option(t.name, t.id)),
  );
  form.elements.teamId.value = currentProfile.team?.id || "";
  $("#person-hollow").replaceChildren(
    new Option("Not set", ""),
    ...context.hollows.map((h) => new Option(h.label, h.id)),
  );
  form.elements.preferredHollow.value = currentProfile.preferred_hollow || "";
  $("#person-current-hollow").replaceChildren(
    new Option("Not confirmed", ""),
    ...context.hollows.map((h) => new Option(h.label, h.id)),
  );
  form.elements.currentHollow.value = currentProfile.current_hollow || "";
  $("#person-usage-hollow").replaceChildren(
    ...context.hollows.map((h) => new Option(h.label, h.id)),
  );
  if (currentProfile.preferred_hollow)
    $("#person-usage-hollow").value = currentProfile.preferred_hollow;
  $("#person-current-hollow").disabled = Boolean(
    currentProfile.current_hollow && !context.operator,
  );
  $("#preference-warning").hidden = !(
    currentProfile.preferred_hollow &&
    currentProfile.current_hollow &&
    currentProfile.preferred_hollow !== currentProfile.current_hollow
  );
  $("#edit-profile").open = !currentProfile.registered_at;
  records(
    "#profile-reservations",
    currentProfile.reservations.map((r) =>
      record(
        `${when(r.starts_at)} · ${r.description}`,
        `${hollow(r.hollow_id)}${r.actual_hollow_id && r.actual_hollow_id !== r.hollow_id ? ` → ${hollow(r.actual_hollow_id)}` : ""}${r.hollow_change && !r.completed_at ? " · Hollow change · 10 passes" : ""} · ${r.outcome === "not-sharpened" ? "Not sharpened" : r.completed_at ? "Complete" : r.cancelled ? "Cancelled" : r.starts_at < Date.now() / 1000 ? "Past" : "Reserved"}`,
      ),
    ),
  );
  $("#past-hollows").replaceChildren(
    ...currentProfile.used_hollows.map((h) =>
      el("span", `${hollow(h.hollow_id)} · ${h.completed}`, "badge"),
    ),
  );
  records(
    "#profile-history",
    currentProfile.history.map((h) =>
      record(
        `${when(h.created_at / 1000)} · ${h.description}`,
        `${hollow(h.hollow_id)}${h.cycles ? ` · ${h.cycles} cycles` : ""}`,
      ),
    ),
  );
}
async function loadPeople() {
  const result = await api("/api/profiles", {
    q: $("#people-search").elements.q.value,
    offset: peopleOffset,
  });
  if (!context) context = { operator: true, csrf: result.csrf, hollows: [] };
  context.csrf = result.csrf;
  context.hollows = result.hollows || context.hollows;
  guildId = result.guildId;
  show("people-view");
  $("#people-grid").replaceChildren(
    ...result.profiles.map((p) => {
      const n = card(p);
      n.append(link("Open", "/profile", { id: p.discord_id }));
      return n;
    }),
  );
  if (!result.profiles.length)
    $("#people-grid").append(el("div", "No people found.", "empty"));
  $("#previous-people").disabled = peopleOffset === 0;
  $("#next-people").disabled = result.profiles.length < 100;
  $("#sync-state").textContent =
    result.sync?.error ||
    (result.sync?.completedAt
      ? `${result.total} profiles · Synced ${when(result.sync.completedAt / 1000)}`
      : "Member sync queued");
}
async function loadTeams() {
  teamData = await api("/api/teams");
  context = { ...context, operator: true, csrf: teamData.csrf };
  guildId = teamData.guildId;
  show("teams-view");
  $("#teams-grid").replaceChildren(
    ...teamData.teams.map((t) => {
      const n = el("article", undefined, "team-card");
      if (t.logo_emoji_id) n.append(image(t.logo_emoji_id));
      const info = el("div", undefined, "person-info");
      info.append(
        el("strong", t.name),
        el(
          "span",
          teamData.roles.find((r) => r.id === t.role_id)?.name || "No role",
        ),
      );
      n.append(
        info,
        button("Edit", () => editTeam(t)),
      );
      return n;
    }),
  );
  if (!teamData.teams.length)
    $("#teams-grid").append(el("div", "No teams configured.", "empty"));
}
function logoPreview(id) {
  const n = $("#team-logo-preview");
  n.hidden = !id;
  if (id) n.src = `https://cdn.discordapp.com/emojis/${id}.png`;
}
function editTeam(team) {
  const form = $("#team-form");
  form.reset();
  form.elements.id.value = team?.id || "";
  form.elements.name.value = team?.name || "";
  $("#team-role").replaceChildren(
    new Option("No role", ""),
    ...teamData.roles.map((r) => new Option(r.name, r.id)),
  );
  form.elements.roleId.value = team?.role_id || "";
  $("#team-logo").replaceChildren(
    new Option("No logo", ""),
    ...teamData.emojis.map((e) => new Option(`:${e.name}:`, e.id)),
  );
  form.elements.logoEmojiId.value = team?.logo_emoji_id || "";
  form.elements.labelColor.value = team?.label_color || "#c3e8de";
  logoPreview(form.elements.logoEmojiId.value);
  $("#delete-team").hidden = !team;
  $("#delete-team").dataset.confirm = "";
  $("#delete-team").textContent = "Delete team";
  $("#team-dialog-title").textContent = team ? "Edit team" : "Add team";
  $("#team-dialog").showModal();
}
async function complementaryColor(source) {
  const img = new Image();
  img.src = source;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, 32, 32);
  const pixels = ctx.getImageData(0, 0, 32, 32).data;
  let count = 0;
  const sums = [0, 0, 0];
  for (let i = 0; i < pixels.length; i += 4)
    if (
      pixels[i + 3] > 128 &&
      Math.max(...pixels.slice(i, i + 3)) -
        Math.min(...pixels.slice(i, i + 3)) >
        30
    ) {
      for (let c = 0; c < 3; c++) sums[c] += pixels[i + c];
      count++;
    }
  if (!count) return "#c3e8de";
  return `#${sums
    .map((v) =>
      Math.round(190 + (255 - v / count) * 0.24)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}
async function labelPlayers(query = "") {
  const directory = await api("/api/profiles", { q: query });
  $("#label-person").replaceChildren(
    new Option("Unassigned", ""),
    ...directory.profiles.map(
      (p) =>
        new Option(
          `${p.person.number ? `#${p.person.number} ` : ""}${p.person.name || p.discord_name} · ${p.team_name || "Unregistered"}`,
          p.discord_id,
        ),
    ),
  );
  if (
    currentProfile &&
    !directory.profiles.some((p) => p.discord_id === currentProfile.discord_id)
  )
    $("#label-person").append(
      new Option(
        currentProfile.person.name || currentProfile.discord_name,
        currentProfile.discord_id,
      ),
    );
  $("#label-person").value = currentLabel?.profile_id || "";
}
async function loadLabels(code) {
  const search = new FormData($("#label-search"));
  const inventory = await api("/api/labels", {
    q: search.get("q"),
    state: search.get("state"),
    batch: currentBatch,
    offset: inventoryOffset,
  });
  context = { ...context, operator: true, csrf: inventory.csrf };
  guildId = inventory.guildId;
  labelIconData = inventory.labelIcon || labelIconData;
  $("#label-batch").replaceChildren(
    new Option("All batches", ""),
    ...(inventory.batches || []).map(
      (b) =>
        new Option(`${when(b.created_at / 1000)} · ${b.count}`, b.batch_id),
    ),
  );
  $("#label-batch").value = currentBatch;
  show("labels-view");
  batchLabels = currentBatch
    ? inventory.labels.filter((l) => !l.revoked_at)
    : [];
  $("#print-batch").disabled = !batchLabels.length;
  $("#label-inventory").replaceChildren(
    ...inventory.labels.map((l) =>
      record(
        `${l.code} · ${l.label} · ${l.revoked_at ? "Revoked" : l.profile_id ? "Assigned" : "Unused"}`,
        l.revoked_at
          ? el("span", "Revoked")
          : button("Open", () => loadLabels(l.code)),
      ),
    ),
  );
  $("#previous-labels").disabled =
    inventoryOffset === 0 || Boolean(currentBatch);
  $("#next-labels").disabled =
    inventory.labels.length < 100 || Boolean(currentBatch);
  if (!code) return;
  const result = await api("/api/label-details", { code });
  currentLabel = result.label;
  currentProfile = result.profile;
  if (currentProfile)
    context = await api("/api/profile", { id: currentProfile.discord_id });
  $("#label-workspace").hidden = false;
  $("#label-person-card").replaceChildren(
    ...(currentProfile
      ? card(currentProfile).childNodes
      : [el("strong", "Unassigned label")]),
  );
  $("#label-code").value = currentLabel.code;
  await labelPlayers();
  $("#label-person-form").elements.label.value = currentLabel.label;
  renderLabels();
}
function labelAsset(variant, download = false) {
  return endpoint("/api/profile-label", {
    code: $("#label-code").value,
    variant,
    size: $("#label-size").value,
    ...(download ? { download: "1" } : {}),
  });
}
function renderLabels() {
  const selected =
    document.querySelector('[name="variant"]:checked')?.value || "compact";
  $("#label-variants .label-grid").replaceChildren(
    ...[
      ["compact", "QR"],
      ["player", "Name / number"],
      ["team", "Team / name / number"],
    ].map(([variant, title]) => {
      const n = el("article", undefined, "label-option");
      const label = el("label", title);
      const radio = el("input");
      radio.type = "radio";
      radio.name = "variant";
      radio.value = variant;
      radio.checked = variant === selected;
      const enabled =
        variant === "compact" ||
        (currentProfile?.registered_at &&
          (variant !== "team" || currentProfile?.team?.logo_emoji_id));
      radio.disabled = !enabled;
      label.prepend(radio);
      n.append(label);
      if (enabled) {
        const img = el("img");
        img.src = labelAsset(variant);
        img.alt = `${title} sticker`;
        img.width = variant === "compact" ? 300 : 600;
        img.height = 300;
        const download = el("a", "Download SVG", "button");
        download.href = labelAsset(variant, true);
        n.append(img, download);
      } else
        n.append(
          el(
            "span",
            variant === "team" ? "Team logo required" : "Registration required",
            "badge",
          ),
        );
      return n;
    }),
  );
  const checked = document.querySelector('[name="variant"]:checked');
  if (checked?.disabled)
    document.querySelector('[name="variant"][value="compact"]').checked = true;
  $("#revoke-code").disabled = false;
  $("#revoke-code").dataset.confirm = "";
  $("#revoke-code").textContent = "Revoke code";
}
function parseCode(value) {
  let code = value.trim().toUpperCase();
  if (/^HTTPS?:/.test(code)) {
    const u = new URL(value);
    if (
      u.origin.toLowerCase() !== "https://sharpen.vlad.gg" &&
      u.origin !== location.origin
    )
      throw new Error("Use a Sharpen QR label.");
    const match = /^\/s\/([0-9A-HJKMNP-TV-Z]{12})$/i.exec(u.pathname);
    if (!match) throw new Error("Use a Sharpen QR label.");
    code = match[1].toUpperCase();
  }
  if (!/^[0-9A-HJKMNP-TV-Z]{12}$/.test(code))
    throw new Error("Enter a valid 12-character label code.");
  return code;
}
async function lookup(value) {
  const code = parseCode(value);
  stopCamera();
  const route = await api("/api/label", { code });
  guildId = route.guildId;
  if (isActivity) {
    const target = new URL(location.href);
    target.pathname = `/s/${code}`;
    history.replaceState(null, "", target.href);
  } else history.replaceState(null, "", `/s/${code}`);
  const details = await api("/api/label-details", { code });
  if (!details.profile) {
    await loadLabels(code);
    notify("Assign this label to a player.");
  } else await loadSharpen(details.profile.discord_id);
  $("#main").focus();
}
async function loadSharpen(id) {
  context = await api("/api/profile", { id });
  currentProfile = context.profile;
  show("sharpen-view");
  $("#quick-sharpen-form").hidden = false;
  $("#sharpen-person").replaceChildren(...card(currentProfile).childNodes);
  $("#sharpen-preference").textContent =
    `Preferred hollow · ${hollow(currentProfile.preferred_hollow)}`;
  const active = currentProfile.reservations
    .filter((r) => !r.cancelled && !r.completed_at)
    .sort(
      (a, b) =>
        Math.abs(a.starts_at - Date.now() / 1000) -
        Math.abs(b.starts_at - Date.now() / 1000),
    );
  $("#quick-reservation").replaceChildren(
    ...(active.length
      ? active.map(
          (r) =>
            new Option(
              `${when(r.starts_at)} · ${r.description}`,
              `${r.session_id}:${r.slot}`,
            ),
        )
      : [new Option("No reservation", "")]),
  );
  $("#quick-hollow").replaceChildren(
    new Option("Choose hollow", ""),
    ...context.hollows.map((h) => new Option(h.label, h.id)),
  );
  updateQuickReservation();
}
function quickBooking() {
  const [session, slot] = $("#quick-reservation").value.split(":");
  return currentProfile.reservations.find(
    (r) => r.session_id === session && r.slot === Number(slot),
  );
}
function updateQuickReservation() {
  const booking = quickBooking();
  $("#quick-hollow").value =
    booking?.hollow_id || currentProfile.preferred_hollow || "";
  $("#quick-sharpen-form").elements.cyclesPerBlade.value =
    booking?.hollow_change ? 10 : 4;
  $("#quick-complete").textContent = booking
    ? "Complete reservation"
    : "Record sharpening";
  $("#quick-complete").disabled = false;
  $("#sharpen-reservation").textContent = booking
    ? `${when(booking.starts_at)} · ${booking.description} · ${hollow(booking.hollow_id)}${booking.hollow_change ? " · Hollow change · 10 passes per blade" : ""}`
    : "No reservation";
}
$("#quick-reservation").addEventListener("change", updateQuickReservation);
function confirmHollowChange(selector = "#hollow-warning") {
  const dialog = $(selector);
  dialog.returnValue = "cancel";
  return new Promise((resolve) => {
    dialog.addEventListener(
      "close",
      () => resolve(dialog.returnValue === "confirm"),
      { once: true },
    );
    dialog.showModal();
  });
}
bindForm("#quick-sharpen-form", async (f) => {
  const booking = quickBooking();
  const original = booking?.hollow_id || currentProfile.current_hollow;
  const changed = !original || original !== f.get("hollow");
  if (changed && !(await confirmHollowChange())) return;
  await mutate({
    action: booking ? "profile-complete" : "profile-sharpen",
    profileId: currentProfile.discord_id,
    sessionId: booking?.session_id,
    slot: booking?.slot,
    hollow: f.get("hollow"),
    cyclesPerBlade: changed ? 10 : Number(f.get("cyclesPerBlade")),
    hollowChangeConfirmed: changed,
  });
  notify(booking ? "Reservation completed." : "Sharpening recorded.");
  await loadSharpen(currentProfile.discord_id);
  $("#quick-sharpen-form").hidden = true;
});
function stopCamera() {
  cameraGeneration++;
  cancelAnimationFrame(cameraFrame);
  camera?.getTracks().forEach((t) => {
    t.stop();
  });
  camera = undefined;
  $("#scan-video").srcObject = null;
  $("#scan-video").hidden = true;
  $("#stop-camera").hidden = true;
  $("#start-camera").hidden = false;
}
let decoder;
async function getDecoder() {
  if (globalThis.jsQR) return globalThis.jsQR;
  if (!decoder)
    decoder = new Promise((resolve, reject) => {
      const s = el("script");
      s.src = "/qr-decoder.js";
      s.onload = () => resolve(globalThis.jsQR);
      s.onerror = () => {
        decoder = undefined;
        reject(new Error("Unable to load QR decoder."));
      };
      document.head.append(s);
    });
  return decoder;
}
async function decodeFrame(source, width, height) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 960 / Math.max(width, height));
  canvas.width = Math.max(1, Math.floor(width * scale));
  canvas.height = Math.max(1, Math.floor(height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return (await getDecoder())(pixels.data, pixels.width, pixels.height)?.data;
}
bindForm("#profile-form", async (f) => {
  const preferred = f.get("preferredHollow");
  const current = f.get("currentHollow") ?? currentProfile.current_hollow;
  if (
    preferred &&
    preferred !== currentProfile.preferred_hollow &&
    preferred !== current &&
    !(await confirmHollowChange("#preference-confirmation"))
  ) {
    $("#person-hollow").value = currentProfile.preferred_hollow || "";
    return;
  }
  const team = context.teams.find((t) => t.id === f.get("teamId"));
  await mutate({
    action: "profile-save",
    profileId: currentProfile.discord_id,
    name: f.get("name"),
    number: f.get("number"),
    team: f.get("teamOverride") || team?.name || "Independent",
    preferredHollow: f.get("preferredHollow"),
    currentHollow: current,
    currentHollowConfirmed: true,
  });
  await loadProfile(currentProfile.discord_id);
  notify("Profile saved.");
});
bindForm("#person-usage", async (f) => {
  const changed = Boolean(
    !currentProfile.current_hollow ||
      currentProfile.current_hollow !== f.get("hollow"),
  );
  if (changed && !(await confirmHollowChange())) return;
  await mutate({
    action: "profile-sharpen",
    profileId: currentProfile.discord_id,
    hollow: f.get("hollow"),
    cyclesPerBlade: changed ? 10 : Number(f.get("cyclesPerBlade")),
    hollowChangeConfirmed: changed,
  });
  await loadProfile(currentProfile.discord_id);
  notify("Sharpening recorded.");
});
bindForm("#people-search", async () => {
  peopleOffset = 0;
  await loadPeople();
});
$("#previous-people").addEventListener("click", (e) =>
  busy(e.currentTarget, async () => {
    peopleOffset = Math.max(0, peopleOffset - 100);
    await loadPeople();
  }),
);
$("#next-people").addEventListener("click", (e) =>
  busy(e.currentTarget, async () => {
    peopleOffset += 100;
    await loadPeople();
  }),
);
$("#sync-members").addEventListener("click", (e) =>
  busy(e.currentTarget, async () => {
    await mutate({ action: "sync-members" });
    await loadPeople();
    notify("Member sync queued.");
  }),
);
$("#add-team").addEventListener("click", () => editTeam());
$("#close-team").addEventListener("click", () => $("#team-dialog").close());
bindForm("#team-form", async (f) => {
  const logo = teamData.emojis.find((e) => e.id === f.get("logoEmojiId"));
  await mutate({
    action: "team-save",
    id: f.get("id") || undefined,
    name: f.get("name"),
    roleId: f.get("roleId"),
    logoEmojiId: logo?.id,
    logoEmojiName: logo?.name,
    labelColor: f.get("labelColor"),
  });
  $("#team-dialog").close();
  await loadTeams();
  notify("Team saved.");
});
$("#delete-team").addEventListener("click", (e) => {
  const b = e.currentTarget;
  if (b.dataset.confirm !== "yes") {
    b.dataset.confirm = "yes";
    b.textContent = "Confirm delete";
    return;
  }
  busy(b, async () => {
    await mutate({
      action: "team-delete",
      id: $("#team-form").elements.id.value,
    });
    $("#team-dialog").close();
    await loadTeams();
    notify("Team deleted.");
  });
});
$("#team-logo").addEventListener("change", async (e) => {
  const id = e.target.value;
  logoPreview(id);
  if (id)
    try {
      $("#team-form").elements.labelColor.value = await complementaryColor(
        endpoint("/api/emoji-image", { id }),
      );
    } catch {
      notify("Logo selected.");
    }
});
$("#logo-upload").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const save = $("#team-form button[type=submit]");
  await busy(save, async () => {
    if (
      file.size > 256 * 1024 ||
      !["image/png", "image/jpeg", "image/gif"].includes(file.type)
    )
      throw new Error("Choose a PNG, JPEG, or GIF under 256 KB.");
    const source = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const result = await api(
      "/api/team-logo",
      {},
      { image: source, teamName: $("#team-form").elements.name.value },
    );
    teamData.emojis.push(result.emoji);
    $("#team-logo").append(
      new Option(`:${result.emoji.name}:`, result.emoji.id),
    );
    $("#team-logo").value = result.emoji.id;
    logoPreview(result.emoji.id);
    $("#team-form").elements.labelColor.value =
      await complementaryColor(source);
    notify("Logo emoji created.");
  });
});
bindForm("#label-person-form", async (f) => {
  await mutate({
    action: "label-assign",
    code: currentLabel.code,
    profileId: f.get("id") || null,
    label: f.get("label"),
    expectedProfileId: currentLabel.profile_id,
  });
  await loadLabels(currentLabel.code);
  notify("Label assigned.");
});
bindForm("#label-player-search", async (f) => labelPlayers(String(f.get("q"))));
bindForm("#label-batch-form", async (f) => {
  const result = await mutate({
    action: "label-create",
    count: Number(f.get("count")),
  });
  currentBatch = result.batchId;
  inventoryOffset = 0;
  await loadLabels();
  notify("Label batch created.");
});
bindForm("#label-search", async (f) => {
  currentBatch = String(f.get("batch") || "");
  inventoryOffset = 0;
  await loadLabels();
});
$("#previous-labels").addEventListener("click", (e) =>
  busy(e.currentTarget, async () => {
    inventoryOffset = Math.max(0, inventoryOffset - 100);
    await loadLabels();
  }),
);
$("#next-labels").addEventListener("click", (e) =>
  busy(e.currentTarget, async () => {
    inventoryOffset += 100;
    await loadLabels();
  }),
);
$("#label-code").addEventListener("change", renderLabels);
$("#label-size").addEventListener("change", renderLabels);
$("#revoke-code").addEventListener("click", (e) => {
  const b = e.currentTarget;
  if (b.dataset.confirm !== "yes") {
    b.dataset.confirm = "yes";
    b.textContent = "Confirm revoke";
    return;
  }
  busy(b, async () => {
    await mutate({ action: "label-revoke", code: currentLabel.code });
    $("#label-workspace").hidden = true;
    await loadLabels();
    notify("QR code revoked.");
  });
});
$("#print-label").addEventListener("click", (e) =>
  busy(e.currentTarget, async () => {
    const variant =
      document.querySelector('[name="variant"]:checked')?.value || "compact";
    const copies = Number($("#label-copies").value);
    if (!Number.isInteger(copies) || copies < 1 || copies > 20)
      throw new Error("Choose 1–20 copies.");
    const images = Array.from({ length: copies }, () => {
      const img = el("img");
      img.src = labelAsset(variant);
      img.className = `${variant} size-${$("#label-size").value.replace(".", "")}`;
      img.alt = "Skate label";
      return img;
    });
    $("#print-sheet").replaceChildren(...images);
    await Promise.all(images.map((img) => img.decode()));
    window.print();
  }),
);
$("#print-batch").addEventListener("click", (e) =>
  busy(e.currentTarget, async () => {
    const { encode } = await import("/qr-encoder.js");
    const images = batchLabels.map((l) => {
      const img = el("img");
      img.src = `data:image/svg+xml;base64,${btoa(compactBatchSvg(l.code, encode, labelIconData))}`;
      img.alt = l.code;
      img.className = "compact size-125";
      return img;
    });
    $("#print-sheet").replaceChildren(...images);
    await Promise.all(images.map((i) => i.decode()));
    window.print();
  }),
);
function compactBatchSvg(code, encode, icon) {
  if (
    !/^[0-9A-HJKMNP-TV-Z]{12}$/.test(code) ||
    !/^[A-Za-z0-9+/]+=*$/.test(icon)
  )
    throw new Error("Invalid label data.");
  const qr = encode(`HTTPS://SHARPEN.VLAD.GG/S/${code}`, {
    ecc: "H",
    border: 4,
    boostEcc: false,
  });
  const modules = [];
  for (let y = 0; y < qr.size; y++)
    for (let x = 0; x < qr.size; x++)
      if (qr.data[y][x])
        modules.push(
          `<rect x="${x}" y="${y}" width="1" height="1"${qr.types[y][x] === 0 ? ' rx="0.12"' : ""}/>`,
        );
  const center = qr.size / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="31.75mm" height="31.75mm" viewBox="0 0 317.5 317.5"><rect width="317.5" height="317.5" rx="15" fill="#0b1118"/><svg x="17" y="4" width="283.5" height="283.5" viewBox="0 0 ${qr.size} ${qr.size}"><rect width="${qr.size}" height="${qr.size}" fill="#0b1118"/><g fill="#28a07c">${modules.join("")}</g><rect x="${center - 3.5}" y="${center - 3.5}" width="7" height="7" rx="1" fill="#0b1118"/><image x="${center - 2.5}" y="${center - 2.5}" width="5" height="5" href="data:image/png;base64,${icon}"/></svg><text x="158.75" y="305.5" font-size="11" font-family="Arial,sans-serif" letter-spacing="1.5" text-anchor="middle" fill="#28a07c">${code}</text></svg>`;
}
bindForm("#scan-form", async (f) => lookup(String(f.get("code"))));
$("#start-camera").addEventListener("click", (e) =>
  busy(e.currentTarget, async () => {
    if (!navigator.mediaDevices?.getUserMedia)
      throw new Error("Camera unavailable. Scan an image or enter the code.");
    stopCamera();
    const generation = cameraGeneration;
    await getDecoder();
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    if (generation !== cameraGeneration) {
      stream.getTracks().forEach((t) => {
        t.stop();
      });
      return;
    }
    camera = stream;
    const video = $("#scan-video");
    video.srcObject = stream;
    video.hidden = false;
    $("#stop-camera").hidden = false;
    $("#start-camera").hidden = true;
    await video.play();
    let last = 0;
    const frame = async (now) => {
      if (!camera || generation !== cameraGeneration) return;
      if (now - last > 160 && video.readyState >= 2) {
        last = now;
        try {
          const code = await decodeFrame(
            video,
            video.videoWidth,
            video.videoHeight,
          );
          if (code) {
            await lookup(code);
            return;
          }
        } catch (error) {
          stopCamera();
          notify(error.message, true);
          return;
        }
      }
      cameraFrame = requestAnimationFrame(frame);
    };
    cameraFrame = requestAnimationFrame(frame);
  }),
);
$("#stop-camera").addEventListener("click", stopCamera);
$("#scan-image").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  busy($("#start-camera"), async () => {
    if (file.size > 12 * 1024 * 1024)
      throw new Error("Choose an image under 12 MB.");
    const bitmap = await createImageBitmap(file);
    try {
      const code = await decodeFrame(bitmap, bitmap.width, bitmap.height);
      if (!code) throw new Error("No QR code found.");
      await lookup(code);
    } finally {
      bitmap.close();
      e.target.value = "";
    }
  });
});
window.addEventListener("pagehide", stopCamera);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopCamera();
});
async function init() {
  const activityGuild = await prepareDiscord();
  if (activityGuild) guildId = activityGuild;
  $("#sign-in").href =
    `/auth/discord?next=${encodeURIComponent(location.pathname + location.search)}`;
  const scanned = /^\/s\/([0-9A-HJKMNP-TV-Z]{12})$/i.exec(location.pathname);
  if (scanned) return lookup(scanned[1]);
  if (!guildId) {
    const result = await api("/api/profile-servers");
    guildId = result.servers[0]?.id || "";
    if (!guildId) throw new Error("Open your profile from Discord.");
  }
  try {
    localStorage.setItem("sharpen-server", guildId);
  } catch {}
  const id = new URLSearchParams(location.search).get("id");
  if (location.pathname === "/profiles") return loadPeople();
  if (location.pathname === "/teams") return loadTeams();
  if (location.pathname === "/labels") {
    if (id) {
      context = await api("/api/profile", { id });
      currentProfile = context.profile;
    }
    return loadLabels(
      new URLSearchParams(location.search).get("code") ||
        currentProfile?.codes[0]?.code,
    );
  }
  if (location.pathname === "/scan") {
    context = await api("/api/profile");
    if (!context.operator) throw new Error("Operator access required.");
    show("scan-view");
    return;
  }
  return loadProfile(id);
}
init().catch((error) => {
  if (!signingIn) notify(error.message, true);
});
