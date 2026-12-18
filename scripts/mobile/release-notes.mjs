// Each test has an observable result. No tester needs to change a teammate's
// information or publish a change on a live team.
const tests = {
  Stride: {
    start:
      "Open a game link while signed out. Choose Discord, close the sign-in sheet, then try again. Check that Stride returns to the same game with your team and jersey.",
    settings: "Settings → App",
    plan: "In Travel times, change your drive by 10 minutes. In Upcoming trips, check that your departure moves by 10 minutes and puck drop stays put. Restore your usual drive.",
    end: "Sign out. Check that the game disappears from the widget and that opening an old reminder asks you to sign in.",
    play: "Open a game link. Cancel sign-in and try again. Check the game, club and jersey. In Settings → App → Travel times, add 10 minutes to your drive. In Upcoming trips, check that you leave 10 minutes earlier for the same puck drop. Restore your drive.",
  },
  Rally: {
    start:
      "Open a team link while signed out. Choose Discord, close the sign-in sheet, then try again. Check that Rally returns to the same team with your captain or alternate controls.",
    settings: "Settings",
    plan: "In Calendar sync, use a spare calendar. Refresh twice. Check that the next game appears once, with the right time and rink.",
    end: "Open a game and follow roll call. Sign out. The Lock Screen count should disappear and the bench sheet should stay private.",
    play: "Open a team link. Cancel sign-in and try again. Check the club and captain controls. In Settings → Calendar sync, use a spare calendar and refresh twice. Check that the game appears once, with the correct rink. Sign out and check that the roll call notification disappears.",
  },
};

function checks(app) {
  if (!Object.hasOwn(tests, app)) throw new Error("Unknown mobile product");
  return tests[app];
}

export function whatToTest(app, version, code) {
  const { start, settings, plan, end } = checks(app);
  return `${app} ${version} (${code})

Sign in and get back to your team

1. ${start}
2. If email is linked and offered, enter the six-digit code on the screen that requested it. Check that you see your usual team.
3. If you’ve linked Apple or Google, try that button when it appears. Cancel once, then complete sign-in. Check the account and team before making changes.
4. Open ${settings}. ${plan}
5. ${end}

Send TestFlight feedback with the step, sign-in method, device, iOS or iPadOS version and approximate time. Leave out codes, email addresses, links and player details.`;
}

export function playNotes(app) {
  return `${checks(app).play}

Start with Discord. Try linked email, Apple or Google when offered. Enter codes where you asked for them. Report the step, phone model and Android version. Leave out names and codes.`;
}

export function androidNotes(code) {
  return `## Stride

• Open a game link and return to that game after sign-in.
• Set driving and changing time in Settings → App → Travel times. Check your departure and puck drop in Upcoming trips.

## Rally

• Sign in from a team link and return to your team.
• In Settings → Calendar sync, check the next game. Sign out to clear the roll call notification.

## Both apps

If you cancel sign-in, try again from the same screen. Use Discord for your first sign-in. If you have linked an email, Apple or Google, choose it when it appears. Enter email codes only where you requested them.

[Download the apps or add the F-Droid repository](https://vladzaharia.github.io/sharpen/)

Build ${code}`;
}
