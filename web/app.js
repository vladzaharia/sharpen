import { apiFetch, isActivity, prepareDiscord } from "/discord.js";

let activityGuild;
let memberChecked = false;
let data;
let page = "overview";
let guildId = "";
let serversLoaded = false;
let servers = [];
let completing;
const $ = (selector) => document.querySelector(selector);
const el = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = String(text);
  if (className) element.className = className;
  return element;
};
const when = (seconds) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(seconds * 1000));
function status(message, error = false) {
  $("#status").textContent = message;
  $("#status").classList.toggle("error", error);
}
function ring(hollow) {
  const wrapper = el("span", undefined, "ring");
  const image = el("img");
  image.src = isActivity ? `/hollow-images/${hollow.id}` : hollow.image;
  image.alt = "";
  image.width = 48;
  image.height = 48;
  image.loading = "lazy";
  wrapper.append(image, el("span", hollow.label));
  return wrapper;
}
function hollowGuide(hollow) {
  if (!hollow.guide) return el("span");
  const guide = el("div", undefined, "hollow-guide");
  if (hollow.kind === "FIRE")
    guide.append(
      el("div", `Bite ≈ ${hollow.guide.bite}`),
      el("div", `Glide ≈ ${hollow.guide.glide}`),
    );
  else {
    const scale = el("div", undefined, "hollow-scale");
    scale.append(
      el("span", "Bite"),
      el(
        "code",
        `${"━".repeat(hollow.guide.position)}●${"─".repeat(16 - hollow.guide.position)}`,
      ),
      el("span", "Glide"),
    );
    guide.append(scale);
  }
  const source = el("a", hollow.guide.summary);
  source.href = hollow.guide.source;
  source.target = "_blank";
  source.rel = "noreferrer";
  guide.append(source);
  return guide;
}
function button(label, handler) {
  const b = el("button", label);
  b.type = "button";
  b.addEventListener("click", handler);
  return b;
}
function serverAvatar(server) {
  const avatar = el("span", undefined, "server-avatar");
  avatar.dataset.initials = server.name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  avatar.setAttribute("aria-hidden", "true");
  if (server.icon) {
    const image = el("img");
    image.src = server.icon;
    image.alt = "";
    image.width = 32;
    image.height = 32;
    image.addEventListener("error", () => image.remove(), { once: true });
    avatar.append(image);
  }
  return avatar;
}
function renderServerPicker() {
  const selected = el("button");
  selected.type = "button";
  selected.append(el("selectedcontent"));
  $("#server").replaceChildren(
    selected,
    ...servers.map((server) => {
      const option = new Option("", server.id);
      option.append(
        serverAvatar(server),
        el("span", server.name, "server-name"),
      );
      return option;
    }),
  );
  $("#server").value = guildId;
  const server = servers.find((entry) => entry.id === guildId);
  if (server) $("#server-fallback").replaceChildren(serverAvatar(server));
}
function openCompletion(session, booking) {
  completing = {
    sessionId: session.id,
    slot: booking.slot,
    requestedHollow: booking.hollow_id,
    equipmentEpoch: data.equipment?.epoch ?? 0,
  };
  const form = $("#completion-form");
  form.reset();
  $("#completion-error").textContent = "";
  $("#completion-person").textContent =
    `${booking.name} · Requested ${data.hollows.find((hollow) => hollow.id === booking.hollow_id)?.label ?? ""}${booking.hollow_change ? " · Hollow change · 10 passes per blade" : ""}`;
  $("#completion-hollow").replaceChildren(
    ...data.hollows.map((hollow) => new Option(hollow.label, hollow.id)),
  );
  form.elements.actualHollow.value = booking.hollow_id;
  form.elements.cyclesPerBlade.value = booking.hollow_change
    ? 10
    : data.settings.cyclesPerBlade;
  $("#completion-dialog").showModal();
}
function table(target, caption, headers, rows) {
  const host = $(target);
  host.replaceChildren();
  if (!rows.length) {
    host.append(el("div", "None yet.", "empty"));
    return;
  }
  const wrapper = el("div", undefined, "table-wrapper");
  wrapper.tabIndex = 0;
  wrapper.setAttribute("role", "region");
  wrapper.setAttribute("aria-label", caption);
  const t = el("table");
  const c = el("caption", caption);
  const head = el("thead");
  const tr = el("tr");
  for (const title of headers) {
    const th = el("th", title);
    th.scope = "col";
    tr.append(th);
  }
  head.append(tr);
  const body = el("tbody");
  for (const row of rows) {
    const r = el("tr");
    row.forEach((value, i) => {
      const cell = el(i === 0 ? "th" : "td");
      if (i === 0) cell.scope = "row";
      else cell.dataset.label = headers[i];
      if (value instanceof Node) cell.append(value);
      else cell.textContent = String(value);
      r.append(cell);
    });
    body.append(r);
  }
  t.append(c, head, body);
  wrapper.append(t);
  host.append(wrapper);
}
function renderRings() {
  const host = $("#current-rings");
  host.replaceChildren();
  const available = data.hollows.filter((h) => h.enabled);
  if (!available.length) {
    host.append(el("div", "No rings enabled.", "empty"));
    return;
  }
  for (const hollow of available) {
    const card = el("article", undefined, "ring-card");
    const remaining = Math.max(0, hollow.cycle_capacity - hollow.cycles_used);
    const pairs = Math.floor(remaining / (data.settings.cyclesPerBlade * 2));
    const heading = el("div", undefined, "ring-heading");
    heading.append(ring(hollow));
    if (
      (remaining / hollow.cycle_capacity) * 100 <=
      data.settings.lowRingPercent
    )
      heading.append(el("span", remaining ? "Low" : "Empty", "life-warning"));
    const meter = el("meter");
    meter.min = 0;
    meter.max = hollow.cycle_capacity;
    meter.low = (hollow.cycle_capacity * data.settings.lowRingPercent) / 100;
    meter.high = hollow.cycle_capacity;
    meter.optimum = hollow.cycle_capacity;
    meter.value = remaining;
    meter.setAttribute("aria-label", `${hollow.label} remaining cycles`);
    card.append(
      heading,
      el("strong", `~${pairs} pairs left`, "pairs-left"),
      meter,
      el(
        "div",
        `${remaining} / ${hollow.cycle_capacity} cycles left`,
        "life-count",
      ),
    );
    card.append(hollowGuide(hollow));
    const controls = el("div", undefined, "ring-controls");
    controls.append(
      button("Replace ring", (event) => {
        const b = event.currentTarget;
        if (b.dataset.confirm !== "yes") {
          b.dataset.confirm = "yes";
          b.textContent = "Confirm new ring";
          return;
        }
        runButton(
          b,
          () =>
            mutate({
              action: "replace-ring",
              hollow: hollow.id,
              generation: hollow.generation,
            }),
          "New ring installed. Life reset; history retained.",
        );
      }),
    );
    const details = el("details");
    details.append(el("summary", "Set remaining"));
    const form = el("form");
    form.action = "/api/action";
    form.method = "post";
    form.setAttribute("aria-label", `${hollow.label} remaining life`);
    const label = el("label", "Remaining cycles");
    const input = el("input");
    input.name = "remaining";
    input.type = "number";
    input.min = "0";
    input.max = String(hollow.cycle_capacity);
    input.value = String(remaining);
    input.required = true;
    label.append(input);
    const save = el("button", "Save");
    save.type = "submit";
    form.append(label, save);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      runButton(
        save,
        () =>
          mutate({
            action: "ring-remaining",
            hollow: hollow.id,
            generation: hollow.generation,
            remaining: Number(input.value),
          }),
        "Ring life updated.",
      );
    });
    details.append(form);
    controls.append(details);
    card.append(controls);
    host.append(card);
  }
}
function populateSelect(select, choices, emptyLabel, selected) {
  select.replaceChildren(
    new Option(emptyLabel, ""),
    ...choices.map((c) => new Option(c.name, c.id)),
  );
  select.value = selected ?? "";
}
function render() {
  $("#login").hidden = true;
  $("#dashboard").hidden = false;
  $("#account-name").textContent = data.actor.name;
  for (const link of document.querySelectorAll("[data-portal-link]")) {
    const target = new URL(link.getAttribute("href"), location.origin);
    target.searchParams.set("guild", guildId);
    link.href = target;
  }
  $("#metrics").replaceChildren(
    ...[
      [data.stats.reservations, "Reservations"],
      [data.stats.completed, "Completed"],
      [data.stats.lowRings, "Rings running low"],
      [data.requests.length, "Hollow requests"],
    ].map(([number, label]) => {
      const card = el("div", undefined, "metric");
      card.append(el("strong", number), el("span", label));
      return card;
    }),
  );
  table(
    "#people-table",
    "Reservations by person",
    ["Person", "Reservations", "Cancellations", "Completed"],
    data.people.map((p) => [
      p.name,
      p.reservations,
      p.cancellations,
      p.completed,
    ]),
  );
  table(
    "#hollow-stats",
    "Usage by hollow",
    ["Hollow", "Reservations", "Completed", "Ring life"],
    data.hollows
      .filter((h) => h.enabled || h.uses || h.reserved)
      .map((h) => [
        ring(h),
        h.reserved,
        h.completed,
        `${Math.max(0, h.cycle_capacity - h.cycles_used)} / ${h.cycle_capacity} cycles`,
      ]),
  );
  table(
    "#sessions-table",
    "Sharpening schedule",
    ["Session", "Sharpening", "Reservations", "Announcement", "Actions"],
    data.sessions.map((session) => {
      const content = el("div");
      content.append(el("span", session.description));
      if (session.reservations.length) {
        const detail = el("details");
        detail.append(el("summary", "Reservations"));
        for (const booking of session.reservations) {
          const row = el("div", undefined, "booking");
          const hollow = data.hollows.find((h) => h.id === booking.hollow_id);
          row.append(
            el(
              "span",
              `${booking.slot + 1}. ${booking.name} · Requested ${hollow?.label ?? ""}${booking.completed_at ? (booking.outcome === "not-sharpened" ? " · Not sharpened" : ` · Actual ${data.hollows.find((h) => h.id === booking.actual_hollow_id)?.label ?? hollow?.label} · ${booking.actual_pairs ?? 1} pair(s) · Confirmed`) : ""}`,
            ),
          );
          if (!booking.completed_at && !session.cancelled) {
            row.append(
              button("Confirm sharpening", () =>
                openCompletion(session, booking),
              ),
            );
          }
          detail.append(row);
        }
        content.append(detail);
      }
      const actions = el("div", undefined, "actions");
      if (session.messageId) {
        const a = el("a", "View in Discord", "button");
        a.href = `https://discord.com/channels/${session.guildId}/${session.channelId}/${session.messageId}`;
        a.target = "_blank";
        a.rel = "noreferrer";
        actions.append(a);
      }
      if (!session.cancelled)
        actions.append(
          button("Cancel session", (event) => {
            const b = event.currentTarget;
            if (b.dataset.confirm !== "yes") {
              b.dataset.confirm = "yes";
              b.textContent = "Confirm cancellation";
              return;
            }
            runButton(
              b,
              () => mutate({ action: "cancel-session", sessionId: session.id }),
              "Session cancelled.",
            );
          }),
        );
      const announcement = session.cancelled
        ? "Cancelled"
        : session.messageId
          ? "Posted"
          : session.deliveryAttempts
            ? `Retrying · ${session.deliveryAttempts} attempts`
            : session.startsAt * 1000 < Date.now()
              ? "Not posted · session passed"
              : when(session.publishAt);
      return [
        content,
        when(session.startsAt),
        `${session.reservations.length}/${session.capacity}`,
        announcement,
        actions,
      ];
    }),
  );
  renderRings();
  for (const id of ["#common-hollows", "#other-radius", "#other-fire"])
    $(id).replaceChildren();
  for (const hollow of data.hollows) {
    const label = el("label", undefined, "hollow-option");
    const checkbox = el("input");
    checkbox.type = "checkbox";
    checkbox.name = "hollows";
    checkbox.value = hollow.id;
    checkbox.checked = Boolean(hollow.enabled);
    label.append(checkbox, ring(hollow));
    const choice = el("div", undefined, "hollow-choice");
    choice.append(label, hollowGuide(hollow));
    $(
      hollow.common
        ? "#common-hollows"
        : hollow.kind === "FIRE"
          ? "#other-fire"
          : "#other-radius",
    ).append(choice);
  }
  $("#usage-hollow").replaceChildren(
    ...data.hollows
      .filter((h) => h.enabled)
      .map((h) => new Option(h.label, h.id)),
    ...data.hollows
      .filter((h) => !h.enabled)
      .map((h) => new Option(h.label, h.id)),
  );
  $("#usage-form").elements.cyclesPerBlade.value = data.settings.cyclesPerBlade;
  table(
    "#ring-history",
    "Replaced rings",
    ["Hollow", "Pairs sharpened", "Cycles used", "Replaced"],
    (data.ringHistory || []).map((h) => [
      data.hollows.find((r) => r.id === h.hollow_id)?.label ?? h.hollow_id,
      h.ring_uses,
      `${h.cycles_used}/${h.cycle_capacity}`,
      when(h.replaced_at / 1000),
    ]),
  );
  const tally = $("#request-tally");
  tally.replaceChildren();
  for (const hollow of data.hollows) {
    const count = data.requests.filter((r) => r.hollow_id === hollow.id).length;
    if (count) {
      const card = el("div", undefined, "tally");
      card.append(ring(hollow), el("strong", count, "count"));
      tally.append(card);
    }
  }
  table(
    "#requests-table",
    "Requests for future sessions",
    ["Hollow", "Person", "Note", "Status"],
    data.requests.map((r) => [
      data.hollows.find((h) => h.id === r.hollow_id)?.label ?? r.hollow_id,
      r.name,
      r.note || "—",
      data.hollows.find((h) => h.id === r.hollow_id)?.enabled
        ? "Available"
        : "Requested",
    ]),
  );
  for (const select of document.querySelectorAll("select.channels"))
    populateSelect(
      select,
      data.channels,
      "Choose channel",
      select.value || data.settings.announcementChannelId,
    );
  for (const select of document.querySelectorAll("select.roles"))
    populateSelect(
      select,
      data.roles,
      ["organizerRoleId", "bookingRoleId"].includes(select.name)
        ? "Every member"
        : select.name === "operatorRoleId"
          ? "Server managers"
          : "None",
      select.value,
    );
  const settingsForm = $("#settings-form");
  const members = data.equipment?.members ?? [guildId];
  $("#pool-status").textContent =
    members.length > 1 ? `Shared · ${members.length} servers` : "Own equipment";
  const sources = servers.filter(
    (server) => server.id !== guildId && server.manager !== false,
  );
  $("#pool-source").replaceChildren(
    new Option("Choose equipment", ""),
    new Option("Own equipment", "own"),
    ...sources.map(
      (server) => new Option(`Share with ${server.name}`, server.id),
    ),
  );
  $("#pool-source").value =
    members.length > 1
      ? (sources.find((server) => members.includes(server.id))?.id ?? "")
      : "own";
  for (const control of $("#pool-form").elements)
    control.disabled = !data.actor.admin;
  for (const [key, value] of Object.entries(data.settings)) {
    const input = settingsForm.elements.namedItem(key);
    if (input) input.value = value;
  }
  for (const input of settingsForm.elements) input.disabled = !data.actor.admin;
  for (const form of [$("#schedule-form"), $("#import-form")])
    form.elements.daysBefore.value = data.settings.announcementDaysBefore;
  $("#schedule-form").elements.slots.max = data.settings.maxSlots;
  if (!$("#schedule-form").elements.priorityRoleId.value)
    $("#schedule-form").elements.priorityRoleId.value =
      data.settings.priorityRoleId;
  showPage(page);
}
function showPage(next) {
  status("");
  page = next;
  for (const section of document.querySelectorAll("main>section"))
    section.hidden = section.id !== page;
  for (const nav of document.querySelectorAll("nav button")) {
    if (nav.dataset.page === page) nav.setAttribute("aria-current", "page");
    else nav.removeAttribute("aria-current");
  }
}
async function load(retry = true) {
  if (isActivity && location.pathname !== "/dashboard") {
    const target = new URL("/profile", location.href);
    target.search = location.search;
    if (activityGuild) target.searchParams.set("guild", activityGuild);
    location.replace(target);
    return;
  }
  if (activityGuild && !memberChecked) {
    const own = await apiFetch(`/api/profile?guild=${activityGuild}`);
    if (own.ok && !(await own.json()).operator) {
      const target = new URL("/profile", location.href);
      target.search = location.search;
      target.searchParams.set("guild", activityGuild);
      location.replace(target);
      return;
    }
    memberChecked = true;
  }
  if (!serversLoaded) {
    const response = await apiFetch("/api/servers", { cache: "no-store" });
    if (response.status === 401) return;
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error || "Unable to load servers.");
    if (!result.servers.length) {
      const memberships = await apiFetch("/api/profile-servers");
      if (memberships.ok && (await memberships.json()).servers.length) {
        location.replace("/profile");
        return;
      }
      $("#login").hidden = true;
      $("#dashboard").hidden = true;
      $("#no-servers").hidden = false;
      $("#install").href = result.installUrl;
      return;
    }
    servers = result.servers;
    let saved;
    try {
      saved = localStorage.getItem("sharpen-server");
    } catch {}
    guildId =
      result.servers.find((server) => server.id === activityGuild)?.id ??
      result.servers.find(
        (server) =>
          server.id === new URLSearchParams(location.search).get("guild"),
      )?.id ??
      result.servers.find((server) => server.id === saved)?.id ??
      result.servers[0].id;
    renderServerPicker();
    serversLoaded = true;
  }
  const response = await apiFetch("/api/dashboard", {
    cache: "no-store",
    headers: { "X-Sharpen-Guild": guildId },
  });
  if (response.status === 401 || response.status === 403) {
    if (retry) {
      serversLoaded = false;
      activityGuild = null;
      return load(false);
    }
    $("#login").hidden = false;
    $("#dashboard").hidden = true;
    return;
  }
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Unable to load dashboard.");
  data = body;
  render();
}
async function mutate(payload) {
  const response = await apiFetch("/api/action", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": data.csrf,
      "X-Sharpen-Guild": guildId,
    },
    body: JSON.stringify({ requestId: crypto.randomUUID(), ...payload }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Unable to save changes.");
  await load();
  return body;
}
async function runButton(b, action, success) {
  b.disabled = true;
  $("#server").disabled = true;
  try {
    await action();
    status(success);
  } catch (error) {
    status(error.message, true);
  } finally {
    b.disabled = false;
    $("#server").disabled = false;
  }
}
function handleForm(selector, action, success) {
  $(selector).addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const b = form.querySelector("button[type=submit]");
    await runButton(b, () => action(new FormData(form)), success);
  });
}
for (const nav of document.querySelectorAll("nav button"))
  nav.addEventListener("click", () => showPage(nav.dataset.page));
$("#server").addEventListener("change", async (event) => {
  const previous = guildId;
  guildId = event.currentTarget.value;
  const selectedServer = servers.find((entry) => entry.id === guildId);
  if (selectedServer)
    $("#server-fallback").replaceChildren(serverAvatar(selectedServer));
  $("#main").inert = true;
  $("#server").disabled = true;
  try {
    for (const form of document.querySelectorAll("main form")) form.reset();
    for (const select of document.querySelectorAll(
      "select.channels, select.roles",
    ))
      select.value = "";
    await load();
    try {
      localStorage.setItem("sharpen-server", guildId);
    } catch {}
  } catch (error) {
    guildId = previous;
    $("#server").value = previous;
    status(error.message, true);
  } finally {
    $("#main").inert = false;
    $("#server").disabled = false;
  }
});
$("#refresh").addEventListener("click", (event) =>
  runButton(event.currentTarget, load, "Updated."),
);
handleForm(
  "#inventory-form",
  (f) => mutate({ action: "inventory", ids: f.getAll("hollows") }),
  "Availability saved.",
);
handleForm(
  "#usage-form",
  (f) =>
    mutate({
      action: "usage",
      hollow: f.get("hollow"),
      uses: Number(f.get("uses")),
      cyclesPerBlade: Number(f.get("cyclesPerBlade")),
    }),
  "Usage recorded.",
);
handleForm(
  "#panel-form",
  (f) => mutate({ action: "panel", channelId: f.get("channelId") }),
  "Service panel queued for posting and pinning.",
);
handleForm(
  "#pool-form",
  (values) =>
    mutate({
      action: "equipment-pool",
      sourceGuildId: values.get("sourceGuildId"),
    }),
  "Equipment pool saved.",
);
handleForm(
  "#settings-form",
  (f) => {
    const settings = Object.fromEntries(f);
    for (const key of [
      "slotMinutes",
      "maxSlots",
      "announcementDaysBefore",
      "bookingCloseMinutes",
      "cancellationCloseMinutes",
      "cyclesPerBlade",
      "lowRingPercent",
    ])
      settings[key] = Number(settings[key]);
    return mutate({ action: "settings", settings });
  },
  "Settings saved.",
);
handleForm(
  "#schedule-form",
  (f) => {
    const sessions = [];
    const date = new Date(`${f.get("date")}T12:00:00Z`);
    for (let week = 0; week < Number(f.get("weeks")); week++) {
      const day = new Date(date);
      day.setUTCDate(day.getUTCDate() + week * 7);
      let publicAt = String(f.get("publicAt") || "").replace("T", " ");
      if (publicAt) {
        const [publicDate, publicTime] = publicAt.split(" ");
        const opening = new Date(`${publicDate}T12:00:00Z`);
        opening.setUTCDate(opening.getUTCDate() + week * 7);
        publicAt = `${opening.toISOString().slice(0, 10)} ${publicTime}`;
      }
      sessions.push({
        date: day.toISOString().slice(0, 10),
        time: f.get("time"),
        description: f.get("description"),
        slots: Number(f.get("slots")),
        priorityRoleId: f.get("priorityRoleId"),
        publicAt,
      });
    }
    return mutate({
      action: "schedule",
      channelId: f.get("channelId"),
      daysBefore: Number(f.get("daysBefore")),
      sessions,
    });
  },
  "Sessions scheduled.",
);
handleForm(
  "#import-form",
  (f) => {
    const sessions = String(f.get("schedule"))
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => {
        const fields = line.split("|").map((field) => field.trim());
        if (fields.length !== 4)
          throw new Error(
            "Use date | time | game or class | slots on each line.",
          );
        return {
          date: fields[0],
          time: fields[1],
          description: fields[2],
          slots: Number(fields[3]),
        };
      });
    return mutate({
      action: "schedule",
      channelId: f.get("channelId"),
      daysBefore: Number(f.get("daysBefore")),
      sessions,
    });
  },
  "Game schedule imported.",
);
$("#logout").addEventListener("click", (event) =>
  runButton(
    event.currentTarget,
    async () => {
      const response = await apiFetch("/api/logout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": data.csrf,
          "X-Sharpen-Guild": guildId,
        },
        body: "{}",
      });
      if (!response.ok) throw new Error("Unable to sign out.");
      location.reload();
    },
    "Signed out.",
  ),
);
$("#export").addEventListener("click", () => {
  const cell = (value) => {
    let text = String(value);
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const rows = [
    ["Person", "Discord ID", "Reservations", "Cancellations", "Completed"],
    ...data.people.map((p) => [
      p.name,
      p.id,
      p.reservations,
      p.cancellations,
      p.completed,
    ]),
  ];
  const href = URL.createObjectURL(
    new Blob([rows.map((row) => row.map(cell).join(",")).join("\r\n")], {
      type: "text/csv;charset=utf-8",
    }),
  );
  const a = el("a");
  a.href = href;
  a.download = "sharpen-people.csv";
  a.click();
  URL.revokeObjectURL(href);
});
prepareDiscord()
  .then((hint) => {
    activityGuild = hint;
    return load();
  })
  .catch((error) => status(error.message, true));

$("#completion-cancel").addEventListener("click", () =>
  $("#completion-dialog").close(),
);
$("#completion-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  $("#server").disabled = true;
  try {
    const values = new FormData(form);
    const changed =
      Number(values.get("pairs")) > 0 &&
      values.get("actualHollow") !== completing.requestedHollow;
    if (changed) {
      const dialog = $("#hollow-change-dialog");
      dialog.returnValue = "cancel";
      const confirmed = await new Promise((resolve) => {
        dialog.addEventListener(
          "close",
          () => resolve(dialog.returnValue === "confirm"),
          { once: true },
        );
        dialog.showModal();
      });
      if (!confirmed) return;
      values.set(
        "cyclesPerBlade",
        String(Math.max(10, Number(values.get("cyclesPerBlade")))),
      );
      form.elements.cyclesPerBlade.value = values.get("cyclesPerBlade");
    }
    await mutate({
      action: "complete",
      hollowChangeConfirmed: changed,
      ...completing,
      actualHollow: values.get("actualHollow"),
      pairs: Number(values.get("pairs")),
      cyclesPerBlade: Number(values.get("cyclesPerBlade")),
      note: values.get("note"),
    });
    $("#completion-dialog").close();
    $("#sessions-title").focus();
    status("Sharpening confirmed.");
  } catch (error) {
    $("#completion-error").textContent = error.message;
  } finally {
    button.disabled = false;
    $("#server").disabled = false;
  }
});
