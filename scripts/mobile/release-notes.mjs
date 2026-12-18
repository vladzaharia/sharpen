// Each test has an observable result. No tester needs to change a teammate's
// information or publish a change on a live team.
const tests = {
  Stride: {
    plan: "In Travel times, change your drive by 10 minutes. In Upcoming trips, check that your departure moves by 10 minutes and puck drop stays put. Restore your usual drive.",
    end: "Sign out. Check that the game disappears from the widget and that opening an old reminder asks you to sign in.",
    play: "Tap Follow trip for a game. Try Directions and Rink details. In Settings → Travel times, add 10 minutes to your usual drive. Check that you leave earlier and puck drop stays put. Restore it and tap Unpin.",
  },
  Rally: {
    plan: "In Calendar sync, use a spare calendar. Refresh twice. Check that the next game appears once, with the right time and rink.",
    end: "Sign out while following a game. Check that the activity disappears and the bench sheet stays private.",
    play: "Tap Follow team as a captain or alternate. Compare replies with arrivals in Roll call. Open Wrap-up after play. Unpin. Check for duplicates in Settings → Calendar sync.",
  },
};

const appearance = `Colors and app icon

Open Settings → Theme. Choose Team light, then open App icon and choose Team dark. Tap Done. Check that the page stays light and the Home Screen icon has a dark background. Try Team color for a solid team tile.

Under App icon, choose App color. Compare Enamel, Clean and Cut Steel, then try Pride. If an icon unlocks, try Use icon and check that your theme stays the same.`;

function checks(app) {
  if (!Object.hasOwn(tests, app)) throw new Error("Unknown mobile product");
  return tests[app];
}

export function whatToTest(app, version, code) {
  const { plan, end } = checks(app);
  if (app === "Stride")
    return `${app} ${version} (${code})

Follow your trip from packing to the drive home

1. Open a game or practice you’re in. Tap Follow trip. On iOS 26 or later you can choose it ahead of time. Look for the Live Activity closer to your trip.
2. Lock your phone. Check the Stride logo, next time and whole minutes left against Trip. The Lock Screen should keep your team, jersey and room private. If you also use Rally, follow the same game there. Stride should keep showing your trip.
3. Try Pack my bag and Directions before leaving. At the rink, open Rink details. Check that each shortcut uses this game, even if you have two that day.
4. After puck drop, look for the scheduled end. After the game, check when to head home. If you have skates saved, open Skate log. Nothing should be logged automatically.
5. Tap Stop following. Reopen Stride and check that the activity stays gone.

Check your travel times

Open Settings. ${plan}

${appearance}

Sign in from a game link with Discord. If offered, try your linked email with its six-digit code or use Apple or Google. ${end}

Send TestFlight feedback with the step, device, iOS version, expected and displayed time, and whether the phone was locked. Leave out codes, links, names and team details.`;
  return `${app} ${version} (${code})

Follow your team as a captain or alternate

1. Open your team’s next game and tap Follow team. On iOS 26 or later you can set this up early. Look for Rally on the Lock Screen within three hours of puck drop. If you play too, tap Follow trip in Stride. Only Stride should show your drive.
2. Before leaving, compare the expected players, missing replies and goalie coverage with Team. Check that player names stay off the Lock Screen.
3. Within 90 minutes of puck drop, tap Roll call. Compare the arrival count and its time. A goalie who’s In can still be unmarked. After five minutes without a fresh update, counts should disappear. Leave attendance unchanged for this test.
4. If another captain confirms roll call, look for the handoff to Team. Check the published lineup if there is one. After play, open Wrap-up. Check whether attendance or MVP still needs attention. No need to save changes.
5. Tap Stop following while the activity is visible. Reopen Rally and check it stays gone. If Stride is following your trip, it should still be there.

${appearance}

Also try sign-in and Calendar

Start with Discord. Cancel once, then sign in from a team link. Try a linked email with its six-digit code, Apple or Google when offered. Check that the same team opens.
Open Settings. ${plan} ${end}

Send TestFlight feedback with the step, sign-in method, device, iOS or iPadOS version and approximate time. Leave out codes, email addresses, links and player details.`;
}

export function playNotes(app) {
  return `${checks(app).play}

In Settings → Theme, try Team light with a Team dark app icon. Check your home screen. Try Enamel, Clean or Cut Steel with App color.

Start with Discord. Try linked email, Apple or Google if offered. Report the step, phone and Android version. Leave out names and codes.`;
}

export function androidNotes(code) {
  return `## Colors and app icon

In Settings → Theme, set your colors and app icon separately. Choose Team color for a solid tile or Team light and Team dark for jersey colors. Enamel is the default. Try Clean or Cut Steel with App color or Sharpen.

Pride is always available. Each new edition unlocks two weeks before its event and stays in the collection.

## Stride

• Tap Follow trip on a confirmed game. Check the next deadline in your notifications, from packing to heading home.
• Open the bag checklist, directions or rink details for that game. Unpin to stop following.
• Set driving and changing time in Settings → Travel times. Check your departure and puck drop in Upcoming trips.

## Rally

• Captains and alternates can tap Follow team. Check replies and goalie coverage before the game. Compare arrivals in Roll call at the rink. After play, open Wrap-up for attendance or MVP.
• Playing too? Follow the same game in Stride for your trip. Tap Unpin on Rally and check that Stride stays visible.
• Sign in from a team link and return to your team.
• In Settings → Calendar sync, check the next game. Sign out to clear the team notification.

## Both apps

If you cancel sign-in, try again from the same screen. Use Discord for your first sign-in. If you have linked an email, Apple or Google, choose it when it appears. Enter email codes only where you requested them.

[Download the apps or add the F-Droid repository](https://vladzaharia.github.io/sharpen/)

Build ${code}`;
}
