import assert from "node:assert/strict";
import { test } from "node:test";
import { androidNotes, playNotes, whatToTest } from "./release-notes.mjs";
import { buildRead, distribute, selectRelease } from "./testflight.mjs";

const ref = ({ type, id }) => ({ type, id });
const attrs = (type, id, attributes) => ({ type, id, attributes });
const pause = async () => {};
function service(product = "Stride") {
  const app = attrs("apps", "100", {
    bundleId: `here.sharpen.${product.toLowerCase()}`,
  });
  const internal = attrs("betaGroups", "auto", {
    name: "Internal",
    isInternalGroup: true,
    hasAccessToAllBuilds: true,
  });
  const khl = attrs("betaGroups", "other", {
    name: "KHL",
    isInternalGroup: false,
  });
  const target = attrs("betaGroups", "target", {
    name: "KHL LTP",
    isInternalGroup: false,
  });
  const groups = [internal, khl, target];
  const build = attrs("builds", "upload", {
    version: "1002",
    processingState: "VALID",
    expired: false,
    buildAudienceType: "APP_STORE_ELIGIBLE",
    usesNonExemptEncryption: false,
  });
  const release = attrs("preReleaseVersions", "release", {
    version: "1.0.0",
    platform: "IOS",
  });
  const detail = attrs("buildBetaDetails", "detail", {
    autoNotifyEnabled: false,
    internalBuildState: "IN_BETA_TESTING",
    externalBuildState: "READY_FOR_BETA_SUBMISSION",
  });
  const notes = [
    attrs("betaBuildLocalizations", "french", {
      locale: "fr-FR",
      whatsNew: "Test",
    }),
  ];
  const assigned = [internal, khl];
  const changes = [];
  let submission;
  async function request(method, path, payload) {
    if (method === "GET") {
      if (path.startsWith("/v1/apps?")) return { data: [app] };
      if (path.startsWith("/v1/betaGroups?filter[app]=100"))
        return { data: groups };
      assert.ok(
        path.startsWith(
          "/v1/builds?filter[app]=100&filter[version]=1002&include=",
        ),
      );
      return {
        data: [
          {
            ...build,
            relationships: {
              preReleaseVersion: { data: ref(release) },
              buildBetaDetail: { data: ref(detail) },
              betaGroups: { data: assigned.map(ref) },
              betaBuildLocalizations: { data: notes.map(ref) },
              betaAppReviewSubmission: {
                data: submission ? ref(submission) : null,
              },
            },
          },
        ],
        included: [
          release,
          detail,
          ...assigned,
          ...notes,
          ...(submission ? [submission] : []),
        ],
      };
    }
    changes.push([method, path]);
    const { data } = payload;
    if (path === "/v1/builds/upload/relationships/betaGroups") {
      assert.deepEqual(data, [ref(target)]);
      assigned.push(target);
      return null;
    }
    if (path === "/v1/buildBetaDetails/detail") {
      assert.deepEqual(data.attributes, { autoNotifyEnabled: true });
      detail.attributes.autoNotifyEnabled = true;
      return { data: detail };
    }
    if (path === "/v1/betaBuildLocalizations/english") {
      const row = notes.find((n) => n.id === "english");
      row.attributes.whatsNew = data.attributes.whatsNew;
      return { data: row };
    }
    assert.deepEqual(data.relationships.build.data, ref(build));
    if (path === "/v1/betaBuildLocalizations") {
      assert.equal(data.attributes.locale, "en-US");
      notes.push({ ...data, id: "english" });
      return { data: notes.at(-1) };
    }
    assert.equal(path, "/v1/betaAppReviewSubmissions");
    assert.ok(assigned.includes(target));
    detail.attributes.externalBuildState = "WAITING_FOR_BETA_REVIEW";
    submission = attrs("betaAppReviewSubmissions", "review", {
      betaReviewState: "WAITING_FOR_REVIEW",
    });
    return { data: submission };
  }
  const selected = () => selectRelease(request, product, "1002", "1.0.0");
  return {
    app,
    internal,
    target,
    groups,
    build,
    release,
    detail,
    notes,
    assigned,
    changes,
    request,
    selected,
  };
}

for (const app of ["Stride", "Rally"]) {
  test(`${app} gets its own testing notes before assignment and beta review, once`, async () => {
    const t = service(app);
    const pick = await t.selected();
    assert.equal(
      await distribute(t.request, pick, pause),
      "WAITING_FOR_BETA_REVIEW",
    );
    assert.deepEqual(t.changes, [
      ["POST", "/v1/betaBuildLocalizations"],
      ["PATCH", "/v1/buildBetaDetails/detail"],
      ["POST", "/v1/builds/upload/relationships/betaGroups"],
      ["POST", "/v1/betaAppReviewSubmissions"],
    ]);
    assert.equal(t.notes[0].attributes.whatsNew, "Test");
    const text = t.notes[1].attributes.whatsNew;
    assert.ok(text.startsWith(`${app} 1.0.0 (1002)`));
    assert.ok(
      text.includes(
        app === "Stride"
          ? "Settings. In Trip settings"
          : "Settings. In Calendar sync",
      ),
    );
    assert.doesNotMatch(text, /Calendar → Phone/);
    assert.match(text, /TestFlight feedback/);
    for (const item of [
      "Discord",
      "eight-digit code",
      "Apple or Google",
      "Sign out",
      "Leave out codes",
    ])
      assert.ok(text.includes(item));
    assert.match(text, app === "Stride" ? /jersey/ : /roll call/);
    await distribute(t.request, pick, pause);
    assert.equal(t.changes.length, 4);
  });
}

test("keeps an approved group assignment, updates English only and skips redundant submissions", async () => {
  const t = service();
  t.assigned.push(t.target);
  t.detail.attributes.externalBuildState = "BETA_APPROVED";
  t.detail.attributes.autoNotifyEnabled = true;
  t.notes.push(
    attrs("betaBuildLocalizations", "english", {
      locale: "en-US",
      whatsNew: "Old",
    }),
  );
  await distribute(t.request, await t.selected(), pause);
  assert.deepEqual(t.changes, [
    ["PATCH", "/v1/betaBuildLocalizations/english"],
  ]);
  assert.equal(
    t.notes[1].attributes.whatsNew,
    whatToTest("Stride", "1.0.0", "1002"),
  );
});

test("will not substitute a similarly named group or another app", async () => {
  for (const change of [
    (t) => {
      t.target.attributes.name = "KHL";
    },
    (t) => t.groups.push(t.target),
    (t) => {
      t.target.attributes.isInternalGroup = true;
    },
    (t) => {
      t.internal.attributes.hasAccessToAllBuilds = false;
    },
    (t) => {
      t.app.attributes.bundleId = "here.sharpen.rally";
    },
  ]) {
    const t = service();
    change(t);
    await assert.rejects(t.selected());
    assert.deepEqual(t.changes, []);
  }
});

test("refuses unrelated builds, export holds, expired builds and failed review before writing", async () => {
  for (const change of [
    (t) => {
      t.build.attributes.version = "1003";
    },
    (t) => {
      t.build.attributes.expired = true;
    },
    (t) => {
      t.build.attributes.usesNonExemptEncryption = null;
    },
    (t) => {
      t.release.attributes.platform = "TV_OS";
    },
    (t) => {
      t.release.attributes.version = "1.0.1";
    },
    (t) => {
      t.detail.attributes.externalBuildState = "BETA_REJECTED";
    },
  ]) {
    const t = service();
    change(t);
    const selection = await t.selected();
    await assert.rejects(distribute(t.request, selection, pause));
    assert.deepEqual(t.changes, []);
  }
});

test("does not retry failed requests or advance until Apple confirms the prior operation", async () => {
  const t = service();
  const pick = await t.selected();
  let writes = 0;
  const held = async (method, path, body) => {
    if (method === "GET") return t.request(method, path, body);
    writes++;
    return null;
  };
  await assert.rejects(distribute(held, pick, pause), /did not confirm/);
  assert.equal(writes, 1);
  const refused = async () => {
    writes++;
    throw new Error("App Store Connect returned 403");
  };
  await assert.rejects(distribute(refused, pick, pause), /403/);
  assert.equal(writes, 2);
  assert.equal((await buildRead(t.request, pick)).notify, false);
});

test("Play instructions fit each listing and use the controls in the installed app", () => {
  for (const app of ["Stride", "Rally"]) {
    const text = playNotes(app);
    assert.ok(text.length <= 500);
    assert.doesNotMatch(text, /Calendar → Phone|https?:\/\//);
    assert.ok(
      text.includes(
        app === "Stride"
          ? "Settings → Trip settings"
          : "Settings → Calendar sync",
      ),
    );
    for (const part of [
      "Discord",
      "Apple or Google",
      "Android version",
      "Leave out",
    ])
      assert.ok(text.includes(part));
  }
  assert.throws(() => playNotes("Other"), /Unknown/);
});

test("only Stride testers get Watch and workout instructions", () => {
  const stride = whatToTest("Stride", "1.0.0", "1100");
  assert.match(stride, /Send to Apple Watch/);
  assert.match(stride, /number on the rink/);
  assert.match(stride, /Save to Apple Health.*Cancel before saving/);
  assert.match(stride, /Opening it should never mark a set done/);
  assert.match(stride, /team names, kit and training details stay private/);
  assert.match(playNotes("Stride"), /Save to Health Connect/);
  const rally = whatToTest("Rally", "1.0.0", "1100");
  assert.match(rally, /Start session.*Switch roles.*Next drill/);
  assert.match(rally, /shot pace/);
  assert.match(rally, /Saved in Rally/);
  assert.match(rally, /team names, players and practice details stay private/);
  for (const message of [rally, playNotes("Rally")])
    assert.doesNotMatch(
      message,
      /Apple Watch|Apple Health|Health Connect|TrainAway|next set/i,
    );
});
test("widget instructions lead with the right task for each role", () => {
  for (const app of ["Stride", "Rally"]) {
    const flight = whatToTest(app, "1.0.0", "1006");
    const play = playNotes(app);
    for (const message of [flight, play, androidNotes("1006")]) {
      assert.match(message.slice(0, 100), /Next game widget/);
      assert.match(message, /Sample game/i);
      assert.match(message, /disappear/);
      assert.match(message, app === "Stride" ? /Training/ : /Practice/);
      assert.match(message, /Lock Screen/);
      assert.match(message, /Schedule/);
      assert.match(message, app === "Stride" ? /My kit/ : /Roll call/);
      assert.match(message, app === "Stride" ? /jersey/ : /arrivals/);
    }
    assert.match(flight, /small and medium/);
    assert.match(flight, /widget size/);
    assert.match(flight, /favorite drill/);
    assert.match(flight, /circle, line and rectangle/);
    assert.match(
      flight,
      app === "Stride"
        ? /Training as a bottom control/
        : /Practice as a bottom control/,
    );
    assert.match(
      flight,
      app === "Stride" ? /Pack at, Leave by/ : /Next game beside Roll call/,
    );
    assert.match(play, /Quick Settings/);
    assert.match(androidNotes("1006"), /Save to Health Connect/);
    assert.match(androidNotes("1006"), /unlock before/);
    assert.match(flight, app === "Stride" ? /Leave by/ : /filled marks/);
    if (app === "Rally") {
      assert.match(flight, /short to start/);
      assert.match(flight, /larger text.*goalie status/);
    }
  }
});

test("both apps explain how to change the icon independently of the theme", () => {
  for (const app of ["Stride", "Rally"]) {
    const flight = whatToTest(app, "1.3.0", "1006");
    for (const message of [playNotes(app), flight, androidNotes("1006")]) {
      for (const text of [
        "Settings → Theme",
        "Team light",
        "Team dark",
        "Enamel",
        "Clean",
        "Cut Steel",
      ])
        assert.ok(message.includes(text), `${app} missing ${text}`);
    }
    assert.match(flight, /Use icon/);
    assert.ok(flight.length <= 4000);
  }
});

test("Stride testers can find the trip, verify privacy and stop it", () => {
  const notes = whatToTest("Stride", "1.0.0", "1004");
  for (const part of [
    "Follow trip",
    "Lock Screen",
    "Pack my bag",
    "Rink details",
    "scheduled end",
    "Skate log",
    "Stop following",
  ])
    assert.ok(notes.includes(part));
  assert.ok(notes.length <= 4000);
  assert.match(playNotes("Stride"), /Follow trip.*Unpin/);
  assert.match(playNotes("Stride"), /leave earlier and puck drop stays put/);
  assert.match(androidNotes("1005"), /Follow trip/);
});

test("Rally testers can verify the correct team, count age and wrap-up without marking attendance", () => {
  const notes = whatToTest("Rally", "1.0.0", "1004");
  for (const part of [
    "captain or alternate",
    "Follow team",
    "Follow trip in Stride",
    "goalie",
    "MVP",
    "Roll call",
    "five minutes",
    "Team",
    "Wrap-up",
    "Stop following",
    "Leave attendance unchanged",
  ])
    assert.ok(notes.includes(part));
  assert.match(playNotes("Rally"), /Follow team.*Wrap-up.*Unpin/);
  assert.doesNotMatch(playNotes("Rally"), /Follow trip|Directions/);
  assert.ok(notes.indexOf("Follow team") < notes.indexOf("Settings → Theme"));
  assert.match(androidNotes("1006"), /Rally[\s\S]+Follow team/);
});

test("Android notes feature both products and the installation link", () => {
  const notes = androidNotes("1003");
  for (const part of [
    "Stride",
    "Rally",
    "F-Droid",
    "1003",
    "Settings → Trip settings",
    "Settings → Calendar sync",
  ])
    assert.ok(notes.includes(part));
});
