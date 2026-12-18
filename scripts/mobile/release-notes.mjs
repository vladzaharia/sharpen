// Keep release copy with the build that uses it. Each step has an observable
// result, and nobody needs to change another player's information to test it.
export function whatToTest(app, version, code) {
  const checks = {
    Stride: {
      start:
        "Open a game link while signed out. Choose Discord, close the sign-in sheet, then try again. You should land on that game in Stride, with your own team and jersey.",
      calendar:
        "In Calendar → Phone, check your drive and changing times. Reopen Stride tomorrow and refresh. Your trip should still show one departure and the original puck drop.",
      end: "Sign out. Check that the game disappears from the widget and that tapping an old reminder asks you to sign in.",
    },
    Rally: {
      start:
        "Open a team link while signed out. Choose Discord, close the sign-in sheet, then try again. Rally should return to the same team with your captain or alternate controls.",
      calendar:
        "In Calendar → Phone, turn on updates for a spare calendar. Reopen Rally tomorrow. Check that the next game appears once and its time matches the team schedule.",
      end: "Open a game and follow roll call. Sign out. The Lock Screen count should disappear and the bench sheet should stay private.",
    },
  };
  if (!Object.hasOwn(checks, app))
    throw new Error("Unknown TestFlight product");
  const { start, calendar, end } = checks[app];
  return `${app} ${version} (${code})

Sign in and get back to your team

1. ${start}
2. If you’ve linked an email, choose it when offered. Enter the six-digit code in the screen that requested it. You should see your usual team. Keep the email and code private.
3. If you’ve linked Apple or Google, try that button when it appears. Cancel once, then complete sign-in. Check the team and account before doing anything else.
4. ${calendar}
5. ${end}

If a step fails, send TestFlight feedback with the step, sign-in method, iPhone or iPad model, iOS version and approximate time. Leave out codes, email addresses, links and player details.`;
}

export function androidNotes(code) {
  return `## Stride

• Open a game link and return to that game after sign-in.
• Recheck your departure, changing time and puck drop in Calendar → Phone. You can stay signed in as your calendar updates.

## Rally

• Sign in from a team link and return to your team.
• Check the next game in Calendar → Phone. Sign out to clear the roll call notification.

## Both apps

If you cancel sign-in, try again from the same screen. Use Discord for your first sign-in. If you have linked an email, Apple or Google, choose it when it appears. Enter email codes only where you requested them.

[Download the apps or add the F-Droid repository](https://vladzaharia.github.io/sharpen/)

Build ${code}`;
}
