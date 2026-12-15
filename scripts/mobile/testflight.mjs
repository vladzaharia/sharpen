import { setTimeout as wait } from "node:timers/promises";
import { whatToTest } from "./release-notes.mjs";

const groupName = "KHL LTP";
const locale = "en-US";
const linked = (type, id) => ({ data: { type, id } });
function requireValue(value, message) {
  if (!value) throw new Error(message);
}
function one(list, label) {
  requireValue(
    list.length === 1 && /^[a-zA-Z0-9-]+$/.test(list[0].id),
    `Unexpected ${label}`,
  );
  return list[0];
}

export async function selectRelease(request, app, code, version) {
  requireValue(
    ["Stride", "Rally"].includes(app) &&
      /^[1-9]\d{0,8}$/.test(code) &&
      /^\d+\.\d+\.\d+$/.test(version),
    "Invalid build selection",
  );
  const bundle = `here.sharpen.${app.toLowerCase()}`;
  const record = one(
    (await request("GET", `/v1/apps?filter[bundleId]=${bundle}`)).data,
    `${app} app`,
  );
  requireValue(
    record.type === "apps" &&
      record.attributes.bundleId === bundle &&
      /^\d+$/.test(record.id),
    "Unexpected App Store Connect record",
  );
  const groups = await request(
    "GET",
    `/v1/betaGroups?filter[app]=${record.id}&limit=200`,
  );
  requireValue(!groups.links?.next, "Too many beta groups to validate");
  const external = one(
    groups.data.filter((g) => g.attributes.name === groupName),
    groupName,
  );
  const internal = one(
    groups.data.filter((g) => g.attributes.name === "Internal"),
    "internal testing group",
  );
  requireValue(
    external.type === "betaGroups" &&
      external.attributes.isInternalGroup === false &&
      internal.type === "betaGroups" &&
      internal.attributes.isInternalGroup &&
      internal.attributes.hasAccessToAllBuilds,
    "Unexpected TestFlight group settings",
  );
  const notes = whatToTest(app, version, code);
  requireValue(
    notes.length > 0 && notes.length <= 4000,
    "Invalid testing instructions",
  );
  return {
    app,
    appId: record.id,
    external: external.id,
    internal: internal.id,
    code,
    version,
    notes,
  };
}

export async function buildRead(request, selection) {
  const { appId, version, code } = selection;
  const {
    data,
    included = [],
    links,
  } = await request(
    "GET",
    `/v1/builds?filter[app]=${appId}&filter[version]=${code}&include=preReleaseVersion,buildBetaDetail,betaBuildLocalizations,betaAppReviewSubmission,betaGroups`,
  );
  if (!data.length) return null;
  const build = one(data, "build");
  const { attributes: a, relationships: r } = build;
  requireValue(
    !links?.next && build.type === "builds" && a.version === code,
    "Unexpected TestFlight build",
  );
  if (a.processingState === "PROCESSING") return { processing: true };
  requireValue(
    a.processingState === "VALID" &&
      !a.expired &&
      a.buildAudienceType === "APP_STORE_ELIGIBLE" &&
      a.usesNonExemptEncryption === false,
    "Build must pass processing and be eligible for external testing",
  );
  const related = (name, type) => {
    const relation = r[name]?.data;
    const ids = Array.isArray(relation) ? relation : relation ? [relation] : [];
    return ids.map((ref) =>
      one(
        included.filter(
          (item) =>
            ref.type === type && item.id === ref.id && item.type === type,
        ),
        type,
      ),
    );
  };
  const release = one(
    related("preReleaseVersion", "preReleaseVersions"),
    "iOS version",
  ).attributes;
  requireValue(
    release.platform === "IOS" && release.version === version,
    "Unexpected iOS version",
  );
  const details = related("buildBetaDetail", "buildBetaDetails");
  if (
    !details.length ||
    details[0].attributes.externalBuildState === "PROCESSING" ||
    details[0].attributes.internalBuildState === "PROCESSING"
  )
    return { processing: true };
  const detail = one(details, "beta build details");
  const groups = related("betaGroups", "betaGroups");
  const contains = (id, name) =>
    groups.some((g) => g.id === id && g.attributes.name === name);
  const localizations = related(
    "betaBuildLocalizations",
    "betaBuildLocalizations",
  ).filter((l) => l.attributes.locale === locale);
  const submissions = related(
    "betaAppReviewSubmission",
    "betaAppReviewSubmissions",
  );
  const {
    internalBuildState: inside,
    externalBuildState: outside,
    autoNotifyEnabled: notify,
  } = detail.attributes;
  requireValue(
    ["READY_FOR_BETA_TESTING", "IN_BETA_TESTING"].includes(inside) &&
      [
        "READY_FOR_BETA_TESTING",
        "IN_BETA_TESTING",
        "READY_FOR_BETA_SUBMISSION",
        "WAITING_FOR_BETA_REVIEW",
        "IN_BETA_REVIEW",
        "BETA_APPROVED",
      ].includes(outside),
    "Build needs attention before distribution",
  );
  const review = submissions.length
    ? one(submissions, "beta submission").attributes.betaReviewState
    : undefined;
  requireValue(
    !review || ["WAITING_FOR_REVIEW", "IN_REVIEW", "APPROVED"].includes(review),
    "TestFlight beta review needs attention",
  );
  return {
    id: build.id,
    detail: detail.id,
    notify,
    inside,
    outside,
    review,
    assigned: contains(selection.external, groupName),
    automatic: contains(selection.internal, "Internal"),
    localization: localizations.length
      ? one(localizations, "testing instructions")
      : undefined,
  };
}

export async function distribute(request, selection, pause = wait) {
  const { app, code, notes, external } = selection;
  let id;
  const sent = new Set();
  // Read back each phase before continuing. Never replay an ambiguous write.
  async function send(key, method, path, data) {
    if (sent.has(key)) return false;
    sent.add(key);
    const response = await request(method, path, { data });
    if (response?.data?.type === "betaAppReviewSubmissions")
      requireValue(
        ["WAITING_FOR_REVIEW", "IN_REVIEW", "APPROVED"].includes(
          response.data.attributes.betaReviewState,
        ),
        "Unexpected beta review result",
      );
    return true;
  }
  for (let attempt = 0; attempt < 100; attempt++) {
    if (attempt) await pause(id ? 5000 : 20000);
    const build = await buildRead(request, selection);
    if (!build || build.processing) continue;
    id ??= build.id;
    requireValue(id === build.id, "Build changed during distribution");
    const { localization: note, detail, inside, outside, review } = build;
    const relationships = { build: linked("builds", id) };
    if (note?.attributes.whatsNew !== notes) {
      const type = "betaBuildLocalizations";
      if (note)
        await send("notes", "PATCH", `/v1/${type}/${note.id}`, {
          type,
          id: note.id,
          attributes: { whatsNew: notes },
        });
      else
        await send("notes", "POST", `/v1/${type}`, {
          type,
          attributes: { locale, whatsNew: notes },
          relationships,
        });
      continue;
    }
    if (!build.notify) {
      await send("notifications", "PATCH", `/v1/buildBetaDetails/${detail}`, {
        type: "buildBetaDetails",
        id: detail,
        attributes: { autoNotifyEnabled: true },
      });
      continue;
    }
    if (!build.automatic || inside !== "IN_BETA_TESTING") continue;
    if (!build.assigned) {
      await send(
        "assign",
        "POST",
        `/v1/builds/${id}/relationships/betaGroups`,
        [{ type: "betaGroups", id: external }],
      );
      continue;
    }
    if (outside === "READY_FOR_BETA_SUBMISSION") {
      if (!review)
        await send("review", "POST", "/v1/betaAppReviewSubmissions", {
          type: "betaAppReviewSubmissions",
          relationships,
        });
      continue;
    }
    if (outside === "READY_FOR_BETA_TESTING") continue;
    console.log(
      `${app} ${code} · testing notes verified · Internal ${inside} · ${groupName} ${outside} · automatic notification on`,
    );
    return outside;
  }
  throw new Error(`TestFlight did not confirm distribution for ${app} ${code}`);
}
