// Each test has an observable result. No tester needs to change a teammate's
// information or publish a change on a live team.
const tests = {
  Stride: {
    plan: "In Trip settings, under Trips and alarms, add 10 minutes to your drive and Save. In Upcoming trips, you should leave 10 minutes earlier for the same puck drop. Restore your drive.",
    end: "Sign out. Check that the game leaves the widget and an old reminder asks you to sign in.",
    play: "Resize the Next game widget: Sample game should disappear. My kit jersey, Schedule, Training.\nFollow trip, Unpin. Settings → Trip settings (Trips and alarms): +10 min, leave earlier and puck drop stays put.",
    more: ", Save to Health Connect",
    film: "\nFilm: Watch replay, From above, 3D.",
  },
  Rally: {
    plan: "In Calendar sync, under Trips and alarms, turn on Keep my calendar up to date with a spare calendar. Reopen Rally twice. The next game should appear once, with the right time and rink.",
    end: "Sign out while following a game. The activity should go and the bench sheet stay private.",
    play: "Resize the Next game widget: Sample game should disappear. Check arrivals in Roll call, Schedule, Practice.\nFollow team, Wrap-up, Unpin. Settings → Calendar sync (Trips and alarms): no duplicates.\nRun a practice, Switch roles, end it. Your plan should be unchanged.",
    more: "",
    film: "",
  },
};

const picker = `Find Next game in the widget gallery. Swipe between sizes. Does the preview say Sample game, even if you’re signed in? The sample should disappear when you add the widget.`;

function training(app) {
  if (app === "Rally")
    return `Run a team practice

In OnIce Training, open Sessions and pick one for two skaters. Tap Start session, try Switch roles, then Next. Next drill should show. Tap End session. Your group plan should be unchanged. In a goalie session, check the shot pace.

For your own training, open Stride. If you logged sessions in Rally before, look for Saved in Rally in Stride’s Training log.`;
  return `Train with Apple Watch

If offered, tap Send to Apple Watch. Check your number on the rink in an OnIce drill. Start, pause and finish on the watch. On iPhone, the same team’s Training log should have one entry.

In TrainAway Training, send a workout. Change a set’s reps on the watch. Finish and compare with Training log. If you trained in Rally, look for Saved in Rally there.`;
}

function sizes(app) {
  const widget = app === "Stride" ? "Training" : "Practice";
  const role =
    app === "Stride"
      ? "Add My kit. Check the jersey and duties against the game. Open your packing list or rink details."
      : "Add Roll call. Check replies, arrivals and goalie coverage against your team. Leave attendance unchanged.";
  const lock =
    app === "Stride"
      ? "Check Pack, Leave by and Dressed by against your plan. Tap My kit before leaving and again at the rink."
      : "Put Next game beside Roll call. Check the deadline on one and the time of the count on the other. Compare the goalie warning with the team.";
  return `Try a second widget

• Add a large Schedule. Tap two different games and check the team and date each time. If you have an iPad, try the biggest sizes offered.
• ${role}
• Add ${widget}. Hold it and choose Edit Widget. Pick a team and an ice plan or favorite drill. Compare the setup with the app.${
    app === "Stride"
      ? ` If a workout is available, check your next set. Opening it should never mark a set done.
• In Training log, tap a timed session and try Save to Apple Health if offered. Cancel before saving. The session should stay.`
      : " Open the plan and check the first drill and number of skaters."
  }

On the Lock Screen

• Try the circle, line and rectangle where available. ${lock}
• On iOS 18 or later, add ${widget} as a bottom control. Tap it and unlock. Check that team names, ${app === "Stride" ? "kit and training" : "players and practice"} details stay private.`;
}

const appearance = `Colors and app icon

Open Settings → Theme. Choose Team light, then under App icon choose Team dark. Tap Done. The page should stay light and the Home Screen icon turn dark. Try Team color.

Under App icon, choose App color. Compare Enamel, Clean and Cut Steel, then try Pride. If an icon unlocks, tap Use icon. Your theme should stay.`;

function checks(app) {
  if (!Object.hasOwn(tests, app)) throw new Error("Unknown mobile product");
  return tests[app];
}

function offline(app) {
  return `No signal and another account

Open ${app} without a signal. Look for your saved game or trip and Try again. Then sign in with a second account, if you have one. Nothing of the first person should show.${
    app === "Stride"
      ? "\n\nOn a team with film, open a past game and tap Watch replay. Try Film, From above and 3D."
      : ""
  }`;
}

export function whatToTest(app, version, code) {
  const { plan, end } = checks(app);
  if (app === "Stride")
    return `${app} ${version} (${code})

Next game widget and new sizes

${picker}

Open a game you’re in. Add Stride’s small and medium widgets to your Home Screen. Check the team and puck drop. For a trip with a drive, look for Leave by closer to the game. Compare it with your trip. Check the jersey and duty count if assigned. Try Directions on the medium widget before leaving. When it’s time to dress, tap Rink details. Check that it opens the same game.

${sizes(app)}

Try a tinted Home Screen if offered. Can you still read the time?

Follow your trip from packing to the drive home

1. Open a game or practice you’re in. Tap Follow trip. On iOS 26 or later you can choose it ahead of time. Look for the Live Activity closer to your trip.
2. Lock your phone. Check the Stride logo, next time and whole minutes left against the game’s Trip. The Lock Screen should keep your team, jersey and room private. If you also use Rally, follow the same game there. Stride should keep showing your trip.
3. Try Pack my bag and Directions before leaving. At the rink, open Rink details. Each should use this game, even with two that day.
4. After puck drop, look for the scheduled end, then when to head home. If you track skates, open Skate log. Nothing should be logged by itself.
5. Tap Stop following. Reopen Stride. The activity should stay gone.

Check your travel times

Open Settings. ${plan}

${offline(app)}

${training(app)}

${appearance}

Sign in from a game link with Discord. If offered, try your linked email with its eight-digit code or use Apple or Google. ${end}

Send TestFlight feedback: step, widget size, device, iOS version, expected and shown time, locked or not. Leave out codes, links, names and team details.`;
  return `${app} ${version} (${code})

Next game widget and new sizes

${picker}

Add Rally’s small and medium widgets. Compare replies and goalie coverage with Team. Within 90 minutes of puck drop, check the medium widget’s filled marks against arrivals. Over 20 players? Check the bar. Tap Roll call.

In the last 15 minutes compare “short to start” with Roll call. With larger text, check the full goalie status. Leave attendance unchanged.

Check “As of”. After five minutes without updates, look for Check replies or Check arrivals. Open Rally to refresh.

${sizes(app)}

Follow your team as a captain or alternate

1. Open your team’s next game and tap Follow team. On iOS 26 or later you can set this up early. Look for Rally on the Lock Screen within three hours of puck drop. If you play too, tap Follow trip in Stride. Only Stride should show your drive.
2. Compare expected players, missing replies and goalie coverage with Team. No names should appear on the Lock Screen.
3. Within 90 minutes of puck drop, tap Roll call. Compare the arrival count and its time. An In goalie may be unmarked. Counts should disappear after five minutes without updates. Leave attendance unchanged.
4. If another captain confirms roll call, look for Check team or Review lineup. After play, open Wrap-up. Check attendance and MVP without saving.
5. Tap Stop following while the activity is visible. Reopen Rally and check it stays gone. If Stride is following your trip, it should still be there.

${offline(app)}

${training(app)}

${appearance}

Also try sign-in and Calendar

Tap Continue with Discord. Cancel once, then sign in from a team link. Try a linked email with its eight-digit code, Apple or Google when offered. The same team should open.
Open Settings. ${plan} ${end}

Send TestFlight feedback: step, widget size, device, iOS or iPadOS version and time. Leave out codes, email addresses, links and player details.`;
}

export function playNotes(app) {
  const { play, more, film } = checks(app);
  return `${play}
Quick Settings, Lock Screen${more}.
Settings → Theme: Team light, Team dark icon, Enamel, Clean, Cut Steel.
Offline: saved game, Try again. New account: nothing old.${film}
Discord, email, Apple or Google. Send Android version. Leave out names.`;
}

export function androidNotes(code) {
  return `## Next game widgets and new sizes

In Widgets, find Stride or Rally. Preview a departure time in Stride or arrivals in Rally. Both previews show a Sample game so you can try them before signing in.

Add Next game to your Home screen. The sample should disappear. Open a game in the app to see your own team. Drag the edges to resize.

• Stride puts your next time up front. Check when to leave, then when to arrive and get dressed. On a wider widget, try Directions before leaving and Rink details when you get dressed.
• Rally puts team needs first. Check outstanding replies and goalie coverage. Near puck drop, the filled marks show arrivals in Roll call. Open Rally for fresh numbers if the count disappears.

## Choose a widget

In Stride, open Settings, Trips and alarms, Trip settings, Widgets and tap Add. In Rally, open Settings, Trips and alarms, Phone features and tap Add widget. You can also use the Home screen picker.

• Open Schedule and tap a date. Add Training in Stride or Practice in Rally. Choose a team and try Next up, Ice plan or Favorite drill.
• In Stride, use My kit to check your jersey and duties, then open the bag list or rink details.
• In Rally, compare Roll call with recorded arrivals and goalie coverage. Check the “As of” time before acting.

## Lock Screen and Quick Settings

If your device offers Lock Screen widgets, add the Lock Screen option under Stride or Rally. Choose a view, then a team. Tap Show widget. Check the times in Next game or the time beside the Roll call count. Team names, rink, jersey and workout details should stay private.

Swipe down twice and edit Quick Settings. Add Next game in either app. Try Training in Stride or Practice and Roll call in Rally. Tap a tile while your phone is locked. Check that you have to unlock before you can see the details.

## Personal training and team practice

In Rally, open OnIce Training, pick one under Sessions and tap Start session. Try Switch roles, Next and End session. Your team plan should stay. Your own sessions are in Stride. Older ones are under Saved in Rally in its Training log.

In Stride, tap a finished session in Training log. If you see Save to Health Connect, review the workout and cancel. The session should stay. Only confirm a save if you want it in Health Connect.

## Colors and app icon

In Settings → Theme, set your colors and app icon separately. Choose Team color for a solid tile or Team light and Team dark for jersey colors. Enamel is the default. Try Clean or Cut Steel with App color or Sharpen.

Pride is always available. Each new edition unlocks two weeks before its event and stays in the collection.

## Stride

• Tap Follow trip on a confirmed game. Check the next deadline in your notifications, from packing to heading home.
• Open the bag checklist, directions or rink details for that game. Unpin to stop following.
• Set driving and changing time in Settings → Trip settings, under Trips and alarms. Check departure and puck drop in Upcoming trips.
• On a team with film, open a past game, tap Watch replay and try Film, From above and 3D.

## Rally

• Captains and Alternates can tap Follow team. Check replies and goalie coverage before the game. Compare arrivals in Roll call at the rink. After play, open Wrap-up for attendance or MVP.
• Playing too? Follow the same game in Stride for your trip. Tap Unpin on Rally and check that Stride stays visible.
• Sign in from a team link and return to your team.
• In Settings → Calendar sync, under Trips and alarms, turn on Keep my calendar up to date and check the next game. Sign out to clear the team notification.

## Both apps

Open the app without a signal. Look for your last saved game or trip and Try again. If you have a second account, sign out and sign in with it. Nothing from the first person should show.

If you cancel sign-in, try again from the same screen. Use Discord for your first sign-in. If you have linked an email, Apple or Google, choose it when it appears. Enter email codes only where you requested them.

[Download the apps or add the F-Droid repository](https://vladzaharia.github.io/sharpen/)

Build ${code}`;
}
