// Each test has an observable result. No tester needs to change a teammate's
// information or publish a change on a live team.
const tests = {
  Stride: {
    settings: "Settings → App",
    plan: "In Travel times, change your drive by 10 minutes. In Upcoming trips, check that your departure moves by 10 minutes and puck drop stays put. Restore your usual drive.",
    end: "Sign out. Check that the game disappears from the widget and that opening an old reminder asks you to sign in.",
    play: "Open a confirmed game and tap Follow trip. Check the next time, from packing to the drive home. Try Directions and Rink details. Verify the game and jersey after unlock. Change your drive in Settings → App → Travel times. Check that puck drop stays put, then restore it. Unpin and reopen Stride.",
  },
  Rally: {
    settings: "Settings",
    plan: "In Calendar sync, use a spare calendar. Refresh twice. Check that the next game appears once, with the right time and rink.",
    end: "Sign out while following a game. Check that the activity disappears and the bench sheet stays private.",
    play: "As a captain or alternate, tap Follow trip. Check arrival time, then open Roll call. Compare the counts and their time. After the game, try Wrap-up. Unpin and check the alert stays gone. In Settings → Calendar sync, refresh twice and check for duplicates.",
  },
};

function checks(app) {
  if (!Object.hasOwn(tests, app)) throw new Error("Unknown mobile product");
  return tests[app];
}

export function whatToTest(app, version, code) {
  const { settings, plan, end } = checks(app);
  if (app === "Stride")
    return `${app} ${version} (${code})

Follow a game from packing to the drive home

1. Open a game or practice you’re in. Tap Follow trip. On iOS 26 or later you can choose it ahead of time. Look for the Live Activity closer to your trip.
2. Lock your phone. Compare the next time with Trip. The Lock Screen should keep your team, jersey and room private.
3. Try Pack my bag and Directions before leaving. At the rink, open Rink details. Check that each shortcut uses this game, even if you have two that day.
4. After puck drop, look for the scheduled end. After the game, check when to head home. If you have skates saved, open Skate log. Nothing should be logged automatically.
5. Tap Stop following. Reopen Stride and check that the activity stays gone.

Also try a schedule change

Open ${settings}. ${plan}

Sign in from a game link with Discord. If offered, try your linked email with its six-digit code or use Apple or Google. ${end}

Send TestFlight feedback with the step, device, iOS version, expected and displayed time, and whether the phone was locked. Leave out codes, links, names and team details.`;
  return `${app} ${version} (${code})

Follow a game as a captain or alternate

1. Open your team’s next game. Tap Follow trip. On iOS 26 or later you can choose it in advance. Look for the Live Activity closer to the game.
2. Lock the phone. Check the next deadline against Trip. Try Team before you leave and Directions when it’s time to go.
3. At the rink, compare the arrival count and its time with roll call. After five minutes without an update the old count should disappear. Open Roll call and check the game. Leave attendance unchanged.
4. After puck drop, open Team. After the game, tap Wrap-up. Check the planned return time. Stop following and confirm the activity disappears.

Also try sign-in and Calendar

Start with Discord. Cancel once, then sign in from a team link. Try a linked email with its six-digit code, Apple or Google when offered. Check that the same team opens.
Open ${settings}. ${plan} ${end}

Send TestFlight feedback with the step, sign-in method, device, iOS or iPadOS version and approximate time. Leave out codes, email addresses, links and player details.`;
}

export function playNotes(app) {
  return `${checks(app).play}

Start with Discord. Try linked email, Apple or Google when offered. Enter codes where you asked for them. Report the step, phone model and Android version. Leave out names and codes.`;
}

export function androidNotes(code) {
  return `## Stride

• Tap Follow trip on a confirmed game. Check the next deadline in your notifications, from packing to heading home.
• Open the bag checklist, directions or rink details for that game. Unpin to stop following.
• Set driving and changing time in Settings → App → Travel times. Check your departure and puck drop in Upcoming trips.

## Rally

• Captains and alternates can use Follow trip. Check the next deadline, open Roll call at the rink and review Wrap-up afterward.
• Sign in from a team link and return to your team.
• In Settings → Calendar sync, check the next game. Sign out to clear the roll call notification.

## Both apps

If you cancel sign-in, try again from the same screen. Use Discord for your first sign-in. If you have linked an email, Apple or Google, choose it when it appears. Enter email codes only where you requested them.

[Download the apps or add the F-Droid repository](https://vladzaharia.github.io/sharpen/)

Build ${code}`;
}
