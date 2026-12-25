// Each test has an observable result. No tester needs to change a teammate's
// information or publish a change on a live team.
const tests = {
  Stride: {
    plan: "In Trip settings, change your drive by 10 minutes. In Upcoming trips, check that your departure moves by 10 minutes and puck drop stays put. Restore your usual drive.",
    end: "Sign out. Check that the game disappears from the widget and that opening an old reminder asks you to sign in.",
    play: "Resize the Next game widget. Sample game should disappear. Check your jersey in My kit. Try Schedule and Training.\nFollow trip, then Unpin. Add 10 min in Settings → Trip settings. Check you leave earlier and puck drop stays put. Restore it.",
  },
  Rally: {
    plan: "In Calendar sync, use a spare calendar. Refresh twice. Check that the next game appears once, with the right time and rink.",
    end: "Sign out while following a game. Check that the activity disappears and the bench sheet stays private.",
    play: "Resize the Next game widget. Sample game should disappear. Check arrivals in Roll call. Try Schedule and Practice.\nTry Follow team, Wrap-up and Unpin. Check for duplicates in Settings → Calendar sync.\nRun a practice. Switch roles, end it and check your plan is unchanged.",
  },
};

const picker = `Find Next game in the widget gallery. Swipe between sizes. Does the preview say Sample game, even if you’re signed in? The sample should disappear when you add the widget.`;

function training(app) {
  if (app === "Rally")
    return `Run a team practice

In OnIce Training, pick a session for two skaters. Tap Start session, try Switch roles, then Next drill. End session. Check that your group plan stayed the same. Try a goalie session and check the shot pace.

For your own training, open Stride. If you previously logged sessions in Rally, check Saved in Rally in the corresponding Stride log.`;
  return `Train with Apple Watch

If offered, tap Send to Apple Watch. Check your number on the rink in an OnIce drill. Start, pause and finish on the watch. Open the same team on iPhone and check the log for one entry.

In TrainAway, send a workout. Change a set’s reps on the watch. Finish and compare with the log. If you used Rally for training, look for Saved in Rally in your log.`;
}

function sizes(app) {
  const widget = app === "Stride" ? "Training" : "Practice";
  const role =
    app === "Stride"
      ? "Add My kit. Check the jersey and duties against the game. Open your packing list or rink details."
      : "Add Roll call. Check replies, arrivals and goalie coverage against your team. Leave attendance unchanged.";
  const lock =
    app === "Stride"
      ? "Check Pack at, Leave by and Dressed by against your plan. Tap My kit before leaving and again at the rink."
      : "Put Next game beside Roll call. Check the deadline on one and the time of the count on the other. Compare the goalie warning with the team.";
  return `Try a second widget

• Add a large Schedule. Tap two different games and check the team and date each time. If you have an iPad, try the biggest sizes offered.
• ${role}
• Add ${widget}. Hold it and choose Edit Widget. Pick a team and an ice plan or favorite drill. Compare the setup with the app.${
    app === "Stride"
      ? ` If a workout is available, check your next set. Opening it should never mark a set done.
• After a timed session, try Save to Apple Health if offered. Cancel before saving. Check that your session stays in the app.`
      : " Open the plan and check the first drill and number of skaters."
  }

On the Lock Screen

• Try the circle, line and rectangle where available. ${lock}
• On iOS 18 or later, add ${widget} as a bottom control. Tap it and unlock. Check that team names, ${app === "Stride" ? "kit and training" : "players and practice"} details stay private.`;
}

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

Next game widget and new sizes

${picker}

Open a game you’re in. Add Stride’s small and medium widgets to your Home Screen. Check the team and puck drop. For a trip with a drive, look for Leave by closer to the game. Compare it with your trip. Check the jersey and duty count if assigned. Try Directions on the medium widget before leaving. When it’s time to dress, tap Rink details. Check that it opens the same game.

${sizes(app)}

Switch to a tinted Home Screen if your phone offers it. Can you still read the time at a glance?

Follow your trip from packing to the drive home

1. Open a game or practice you’re in. Tap Follow trip. On iOS 26 or later you can choose it ahead of time. Look for the Live Activity closer to your trip.
2. Lock your phone. Check the Stride logo, next time and whole minutes left against Trip. The Lock Screen should keep your team, jersey and room private. If you also use Rally, follow the same game there. Stride should keep showing your trip.
3. Try Pack my bag and Directions before leaving. At the rink, open Rink details. Check that each shortcut uses this game, even if you have two that day.
4. After puck drop, look for the scheduled end. After the game, check when to head home. If you have skates saved, open Skate log. Nothing should be logged automatically.
5. Tap Stop following. Reopen Stride and check that the activity stays gone.

Check your travel times

Open Settings. ${plan}

${training(app)}

${appearance}

Sign in from a game link with Discord. If offered, try your linked email with its eight-digit code or use Apple or Google. ${end}

Send TestFlight feedback with the step, widget size, device, iOS version, expected and displayed time, and whether the phone was locked. Leave out codes, links, names and team details.`;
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
4. If another captain confirms roll call, look for Team. Check any published lineup. After play, open Wrap-up. Check attendance and MVP without saving.
5. Tap Stop following while the activity is visible. Reopen Rally and check it stays gone. If Stride is following your trip, it should still be there.

${training(app)}

${appearance}

Also try sign-in and Calendar

Start with Discord. Cancel once, then sign in from a team link. Try a linked email with its eight-digit code, Apple or Google when offered. Check that the same team opens.
Open Settings. ${plan} ${end}

Send TestFlight feedback with the step, widget size, device, iOS or iPadOS version and approximate time. Leave out codes, email addresses, links and player details.`;
}

export function playNotes(app) {
  return `${checks(app).play}

Try Quick Settings${app === "Stride" ? ", Lock Screen widgets and Save to Health Connect if offered." : " and Lock Screen widgets."}
Settings → Theme. Try Team light with a Team dark icon. Try Enamel, Clean or Cut Steel.

Try Discord, email, Apple or Google. Report Android version. Leave out names and codes.`;
}

export function androidNotes(code) {
  return `## Next game widgets and new sizes

In Widgets, find Stride or Rally. Preview a departure time in Stride or arrivals in Rally. Both previews show a Sample game so you can try them before signing in.

Add Next game to your Home screen. The sample should disappear. Open a game in the app to see your own team. Drag the edges to resize.

• Stride puts your next time up front. Check when to leave, then when to arrive and get dressed. On a wider widget, try Directions before leaving and Rink details when you get dressed.
• Rally puts team needs first. Check outstanding replies and goalie coverage. Near puck drop, the filled marks show arrivals in Roll call. Open Rally for fresh numbers if the count disappears.

## Choose a widget

In Stride, open Settings, Trip settings, Widgets and tap Add. In Rally, open Settings, Phone features, pick a widget and tap Add widget. You can also use the Home screen picker.

• Open Schedule and tap a date. Add Training in Stride or Practice in Rally. Choose a team and try Next up, Ice plan or Favorite drill.
• In Stride, use My kit to check your jersey and duties, then open the bag list or rink details.
• In Rally, compare Roll call with recorded arrivals and goalie coverage. Check the “As of” time before acting.

## Lock Screen and Quick Settings

If your device offers Lock Screen widgets, add the Lock Screen option under Stride or Rally. Choose a view, then a team. Tap Show widget. Check the times in Next game or the time beside the Roll call count. Team names, rink, jersey and workout details should stay private.

Swipe down twice and edit Quick Settings. Add Next game in either app. Try Training in Stride or Practice and Roll call in Rally. Tap a tile while your phone is locked. Check that you have to unlock before you can see the details.

## Personal training and team practice

In Rally, open OnIce Training and tap Start session. Switch roles, advance a drill and end session. Your team plan stays in place. Personal sessions belong in Stride. Look for any older entries under Saved in Rally in the matching Stride log.

In Stride, open a completed session in Training. If you see Save to Health Connect, review the workout and cancel. The session should stay in Training. Only confirm a save if you want it in Health Connect.

## Colors and app icon

In Settings → Theme, set your colors and app icon separately. Choose Team color for a solid tile or Team light and Team dark for jersey colors. Enamel is the default. Try Clean or Cut Steel with App color or Sharpen.

Pride is always available. Each new edition unlocks two weeks before its event and stays in the collection.

## Stride

• Tap Follow trip on a confirmed game. Check the next deadline in your notifications, from packing to heading home.
• Open the bag checklist, directions or rink details for that game. Unpin to stop following.
• Set driving and changing time in Settings → Trip settings. Check your departure and puck drop in Upcoming trips.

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
