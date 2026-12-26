import { type RinkGuideId, rinkGuide } from "../../../src/core/rink-guides";
import { scheduleLink } from "../league";
import {
  call,
  callRink,
  type Detail,
  email,
  everett,
  everettPunch,
  ice,
  kent,
  link,
  lynn,
  metro,
  olympic,
  type SnoLocation,
  show,
  sno,
} from "./guide";

type Facilities = {
  gear: Detail[];
  visit: Detail[];
  help: Detail[];
  access: Detail[];
  hours: Detail[];
};

const iceplex: Facilities = {
  gear: [
    [
      "Skate sharpening",
      "Allow 30–60 minutes, sometimes up to a day. December 2026 hockey rates were $13.12 or $15.38 for a first sharpening, plus tax.",
      link("Hockey and figure rates", ice.hockey),
    ],
    [
      "Rental skates",
      "Guest Services rents hockey and figure skates in sizes Y8–16. Bring your own helmet, stick and protective gear.",
      link("Equipment guide", ice.gear),
    ],
    [
      "Water and snacks",
      "Refill your bottle at the hallway fountains. Guest Services sells snacks. You can bring your own.",
    ],
  ],
  visit: [
    [
      "Starbucks",
      "Across the Level 2 concourse from the Team Store.",
      link("Coffee hours", ice.coffee),
    ],
    [
      "Kraken Team Store",
      "Find jerseys and merchandise opposite Starbucks on Level 2.",
      call("Call store", "+14252861580"),
      link("Store hours", ice.store),
    ],
    [
      "32 Bar & Grill",
      "All ages. Use the boardwalk doors after rink hours. Check large-group terms before bringing the team.",
      link("Menus and hours", ice.grill),
    ],
    [
      "Payment and Wi-Fi",
      "Bring a card. The Iceplex is cashless and has public Wi-Fi. The ATM is by the west doors upstairs.",
    ],
  ],
  help: [
    [
      "Guest Services",
      "Visit the Level 1 lobby for check-in, room assignments and lost items. Unclaimed items are donated after two weeks.",
      callRink("iceplex", "Call the desk"),
      link("Contact form", ice.desk),
    ],
    [
      "First aid",
      "Ask at the desk for supplies or ask staff for an AED. In an emergency, call 911.",
      link("Venue rules", ice.rules),
    ],
    [
      "After dark",
      "Northgate offers evening escorts to your car.",
      call("Request an escort", "+17736801979"),
    ],
  ],
  access: [
    [
      "Step-free access",
      "The elevator by Guest Services connects Level 1 and the west boardwalk. Locker rooms are wheelchair accessible.",
      link("Accessible parking", ice.parking),
    ],
    [
      "Restrooms",
      "Find an all-gender restroom near Rink 2 on Level 1. More restrooms are upstairs by the Team Store.",
    ],
    [
      "Sensory support",
      "Borrow a sensory bag at Guest Services with collateral. Ask about a quiet room.",
      link("Sensory services", ice.faq),
    ],
    [
      "Viewing and sled hockey",
      "Rink 1 has wheelchair viewing at the bleachers. Rink 2 has clear bench panels for sled hockey. Check practice bag rules before visiting.",
      link("Practice viewing", ice.practice),
    ],
  ],
  hours: [
    [
      "Iceplex",
      "Usually 6:00\u00a0AM–Midnight daily. Opening times depend on the ice schedule.",
      link("Rink hours", ice.faq),
      link("Ice calendar", ice.book),
    ],
    [
      "Starbucks",
      "Daily 6:30\u00a0AM–8:00\u00a0PM.",
      link("Coffee hours", ice.coffee),
    ],
    [
      "Kraken Team Store",
      "Mon–Sat 9:30\u00a0AM–8:00\u00a0PM. Sun 10:00\u00a0AM–6:00\u00a0PM.",
      link("Store hours", ice.store),
    ],
    [
      "32 Bar & Grill",
      "Usually 11:00\u00a0AM–12:30\u00a0AM daily. Closing time varies.",
      link("Restaurant hours", ice.grill),
    ],
  ],
};

const snoLocations: Record<
  SnoLocation,
  { viewing: string; access: string; changing: string }
> = {
  kirkland: {
    viewing:
      "Watch along the storefront side. The scoreboard is at the end near room 4.",
    access:
      "The storefront faces the shared lot. Call ahead for a step-free route to the ice.",
    changing:
      "Ask at the lobby desk which rooms have showers and where to change separately.",
  },
  renton: {
    viewing:
      "The lobby windows overlook Large Ice. Ask at the information window about viewing Small Ice.",
    access:
      "Marked stalls face the white canopy. Confirm the path from the lobby to your sheet with staff.",
    changing:
      "Look for the restrooms sign between Large and Small Ice. Ask staff about shower access.",
  },
  snoqualmie: {
    viewing:
      "The lobby and mezzanine overlook both sheets. Ask about mezzanine access for your event.",
    access:
      "Marked stalls face the lobby. The 2019 plan shows an elevator by the southeast doors. Confirm access with staff.",
    changing:
      "Look on the Rink B side of the lobby for restrooms. Ask at the desk about showers.",
  },
};

function snoFacilities(id: SnoLocation): Facilities {
  const site = snoLocations[id];
  const shop = call("Call shop", sno.shopPhone[id]);
  const shopHours = link("Shop contacts", sno.shop);
  return {
    gear: [
      [
        "Skate sharpening",
        "Call Elevate Sporting before your game to confirm price and turnaround.",
        shop,
        shopHours,
      ],
      [
        "Equipment",
        "Bring a helmet, gloves, pads and stick. Ask the shop about equipment before your trip.",
        email("Email shop", `${id}proshop@elevatesporting.com`),
      ],
      [
        "Public skate rentals",
        "Skates were $6 and walkers $10 in December 2026." +
          (id === "snoqualmie" ? "" : " Ask about seal skate aids."),
        link("Rental prices", `${sno.rink}program/public-skating/`),
      ],
    ],
    visit: [
      ["Watching a game", site.viewing],
      [
        "Food and water",
        (id === "kirkland"
          ? "The shopping center has food options."
          : "Plan food before a late game.") +
          " Bring water. No alcohol or tobacco.",
        link("Rink policies", `${sno.rink}policies/`),
      ],
    ],
    help: [
      [
        "Rink office",
        "Contact the office about lost gear, a late arrival or a missing room assignment.",
        callRink(id),
        email("Email office", `office@snoking${id}.com`),
      ],
      [
        "Locker rooms",
        `${rinkGuide(id).checkIn} Ask about keys before leaving belongings.`,
        link("Adult handbook", sno.handbook),
      ],
    ],
    access: [
      ["Step-free access", site.access, callRink(id)],
      ["Restrooms and showers", site.changing],
    ],
    hours: [
      [
        "Ice times",
        `Select ${rinkGuide(id).name} and confirm your sheet and session time.`,
        link("Ice schedule", sno.calendar),
      ],
      [
        "Weather and holidays",
        "Check for delayed openings and holiday closures before leaving.",
        link("Weather notice", `${sno.rink}winter-weather-update/`),
        link("Rink notices", sno.rink),
      ],
      [
        "Elevate Sporting",
        "Shop hours depend on the ice schedule. Call before bringing skates.",
        shop,
        shopHours,
      ],
    ],
  };
}

const olympicview: Facilities = {
  gear: [
    [
      "Breakaway Hockey",
      "Hockey and figure sharpening, profiling and rivet repairs. Confirm the turnaround before bringing your skates.",
      call("Call shop", olympic.phone),
      link("Shop services", `${olympic.shop}contact.html`),
    ],
    [
      "Equipment rental",
      "Arrange a fitting and ask about package pricing and availability before you travel.",
      link("Rental options", `${olympic.shop}about.html`),
    ],
  ],
  visit: [
    [
      "Warm viewing lobby",
      "Face the far scoreboard. The bleachers are on your left and player benches on your right.",
    ],
    [
      "Before lunch",
      "Bring water and a snack. Plan sharpening ahead of Lunch Hockey.",
      link("Ice calendar", olympic.calendar),
    ],
  ],
  help: [
    [
      "Arena office",
      "Ask about lost gear, payment, early access or late arrival.",
      callRink("olympicview", "Call arena"),
      link("Arena contacts", `${olympic.rink}page/show/4044256-contact-us`),
    ],
    [
      "Seattle Junior Hockey",
      "The downstairs association office handles club questions.",
      call("Junior office", "+14256727744"),
      link(
        "2026 handbook",
        "https://cdn1.sportngin.com/attachments/document/846d-3183036/SJHA_Blue_Book_2026.pdf#page=3",
      ),
    ],
  ],
  access: [
    [
      "Step-free access",
      "Look for marked parking beside the blue canopy. Ask staff about access to the rink and viewing level.",
    ],
    [
      "Changing",
      "Confirm restroom, shower and separate changing access with arena staff. Youth teams follow club supervision rules.",
    ],
  ],
  hours: [
    [
      "Ice times",
      "Check the arena calendar and confirm your session with staff.",
      link("Ice calendar", olympic.calendar),
      callRink("olympicview", "Call arena"),
    ],
    [
      "Breakaway Hockey",
      "Mon–Fri 3:00–9:00\u00a0PM. Sat 9:00\u00a0AM–7:00\u00a0PM. Sun 10:00\u00a0AM–6:00\u00a0PM.",
      link("Shop hours", olympic.shop),
      call("Call shop", olympic.phone),
    ],
  ],
};

const lynnwood: Facilities = {
  gear: [
    [
      "Skate rentals",
      "Hockey and figure skates run from toddler sizes to men’s 14. Rental was $5 per pair in December 2026.",
      link("Rental rates", lynn.skate),
    ],
    [
      "Sharpening",
      "Call before leaving. Allow time to get your skates sharpened elsewhere if needed.",
      callRink("lynnwood"),
    ],
    [
      "Session payment",
      "Prepay for public skating and Stick and Puck online. The desk cannot take these payments.",
      link("Public sessions", lynn.skate),
      link("Stick and Puck", lynn.stick),
    ],
  ],
  visit: [
    [
      "Warm lobby and bleachers",
      "Face the scoreboard. Bleachers are on the left. Look right for the blue wall and player benches.",
    ],
    [
      "Snack bar",
      "Bring a refillable bottle. Check snack bar hours with the front desk.",
      link("Rink FAQ", lynn.faq),
    ],
  ],
  help: [
    [
      "Rink office",
      "Call about missing gear, room access or a late arrival.",
      callRink("lynnwood"),
      link("Office contact", lynn.office),
    ],
    [
      "Locker rooms",
      "Check the screens for a room name or number. Confirm the door at the desk.",
    ],
  ],
  access: [
    [
      "Step-free access",
      "Marked stalls are near the red canopy. Confirm the path to the dressing rooms before arriving.",
    ],
    [
      "Changing and restrooms",
      "Ask at the desk for the nearest restroom, shower access or a separate changing space.",
    ],
  ],
  hours: [
    [
      "Ice times",
      "Evening ice follows the session calendar. Check after-hours access before arriving.",
      link("Ice schedule", lynn.calendar),
      callRink("lynnwood"),
    ],
    [
      "Rink office",
      "Mon–Fri 10:00\u00a0AM–4:00\u00a0PM.",
      link("Office contact", lynn.office),
    ],
  ],
};

const everettLost: Detail = [
  "Lost and found",
  "Contact the arena for belongings left at either sheet.",
  call("Lost and found", "+14253222668"),
  link("Arena contacts", everett.contacts),
];
const garageHours: Detail = [
  "County garage",
  "Weekdays 6:00\u00a0AM–6:00\u00a0PM. Evening and weekend access varies by event.",
  link("Garage hours", everett.garage),
  call("Parking office", "+14253883348"),
];
const pickup: Detail = [
  "After the game",
  "Check the hours on your garage ticket. Event rideshare pickup is at Wall St and Lombard Ave.",
  link("Parking and pickup", everett.parking),
];
const everettPractice: Detail = [
  "Stick and Puck",
  `Check in and pay at the front desk. ${everettPunch}`,
  link("Check-in policy", everett.practice),
  link("Session prices", everett.adult),
];
const everettIce: Facilities = {
  gear: [
    [
      "Skate rentals",
      "Public skate rentals were $6 in December 2026. Check session discounts. Bring full equipment for hockey.",
      link("Public skate rates", everett.skate),
    ],
    [
      "Sharpening",
      "Check with the community skate counter before relying on a game-day sharpening.",
      callRink("everett", "Skate counter"),
    ],
    everettPractice,
  ],
  visit: [
    [
      "Two entrances",
      "Community ice faces Broadway. The public lobby on Oakes serves Angel of the Winds Arena. Don’t count on an indoor shortcut.",
    ],
    pickup,
  ],
  help: [
    [
      "Community skate counter",
      "Check in here for public sessions. Ask about early arrival and room access.",
      callRink("everett", "Call counter"),
      link("Rink calendar", everett.calendar),
    ],
    everettLost,
  ],
  access: [
    [
      "Step-free access",
      "The Broadway entrance has stairs. Call the skate counter to arrange step-free access. Accessible parking is near Wall and Lombard and on Oakes.",
      link("Arena access", everett.access),
    ],
    [
      "Changing",
      "Team rooms have showers and washrooms. Check keys and changing access with staff.",
    ],
  ],
  hours: [
    [
      "Community ice",
      "Check the calendar for your sheet and session time.",
      link("Ice calendar", everett.calendar),
      callRink("everett", "Skate counter"),
    ],
    [
      "Morning scrimmage",
      "Usually Tue and Thu 6:00–7:00\u00a0AM. Confirm your session is a scrimmage before you play.",
      link("Adult hockey", everett.adult),
    ],
    garageHours,
  ],
};

const leagueHours: Detail = [
  "League games",
  "Use the start time on your schedule. Ask your Captain when the player entrance opens.",
  link("League schedule", scheduleLink),
];
const angel: Facilities = {
  gear: [
    everettPractice,
    [
      "Sharpening",
      "Arrange sharpening before traveling. Check with your organizer before relying on arena services.",
    ],
    [
      "Gear bags",
      "Bring your full game kit. Confirm which door accepts player bags and when you can enter.",
    ],
  ],
  visit: [
    [
      "Oakes lobby",
      "The curved glass lobby at Oakes is for public events. The Broadway skate counter serves community ice. Don’t count on an indoor shortcut.",
    ],
    pickup,
  ],
  help: [
    [
      "Community skate counter",
      "For public ice on the Main Rink, call ahead to confirm the player entrance and room access.",
      callRink("everett", "Call counter"),
    ],
    [
      "Arena office",
      "Contact the arena about event access. Your team organizer can confirm league entry.",
      callRink("angel", "Call arena"),
      link("Arena contacts", everett.contacts),
    ],
    everettLost,
  ],
  access: [
    [
      "Step-free access",
      "Accessible spaces are listed near Wall and Lombard and on Oakes. Confirm the route to the player level with staff.",
      link("Arena access", everett.access),
    ],
    [
      "Visitor rooms",
      "Ask staff about your assigned room, keys, shower access and separate changing arrangements.",
    ],
  ],
  hours: [
    leagueHours,
    [
      "Public ice",
      "Both sheets share a calendar. Look for Main Rink on your session.",
      link("Ice calendar", everett.calendar),
      callRink("everett", "Skate counter"),
    ],
    [
      "Ticketed events",
      "Check public door times for each event.",
      link("Arena events", everett.arena),
    ],
    garageHours,
  ],
};

const kentValley: Facilities = {
  gear: [
    [
      "Skate sharpening",
      "In December 2026, hockey drop-off was $12.69. Same-day service added $4 if available. New skates, rust or deep nicks could add $5. Tax may apply.",
      link("Shop prices", kent.shop),
    ],
    [
      "Equipment and rentals",
      "The pro shop sells hockey equipment. Public skating rentals include skates, helmets and walkers. Storage lockers are available.",
      link("Rental prices", kent.skate),
      callRink("kent-valley", "Ask about gear"),
    ],
    [
      "Off-ice training",
      "Ask the pro shop about gym visits and book the shooting station by the half-hour.",
      link("Training center", kent.training),
    ],
  ],
  visit: [
    [
      "Watching a game",
      "Take the teal lobby stairs to the north bleachers. The scoreboard is at the far end between the flags.",
    ],
    [
      "On the Edge Café",
      "Watch from the ballfield end. Check for private events before counting on food.",
      link("Café and patio", kent.cafe),
    ],
    [
      "Food nearby",
      "For late food, check Burritos California at 1432 W Meeker St. For breakfast, try Egghole at 229 Washington Ave N.",
      link("Burritos California", "https://www.burritoscaliforniawa.com/"),
      link("Egghole", "https://eategghole.com/"),
    ],
  ],
  help: [
    [
      "Rink office",
      "Call about lost gear, a late arrival or changes to your booking.",
      callRink("kent-valley"),
      email("Email office", "info@kentvalleyicecentre.net"),
    ],
    [
      "Locker rooms",
      "Check the lobby TV or ask staff for your assigned door. Keep the player hallways and tunnel clear.",
      link("Youth room policy", kent.policy),
    ],
  ],
  access: [
    [
      "Step-free access",
      "Marked stalls face the glass corner. Call ahead for a step-free route to the ice or viewing area.",
    ],
    [
      "Restrooms and showers",
      "Public restrooms are above the bleachers and in the café. Some team rooms share toilets and showers.",
    ],
  ],
  hours: [
    [
      "Ice times",
      "Check your reservation or game schedule. The pro shop keeps separate hours.",
      link("Practice", kent.tickets),
      link("Public skating", kent.skate),
      link("League games", scheduleLink),
    ],
    [
      "Pro shop",
      "Mon, Wed and Thu 10:00\u00a0AM–6:00\u00a0PM. Tue and Fri 10:00\u00a0AM–7:00\u00a0PM. Sat 9:30\u00a0AM–7:00\u00a0PM. Sun 10:00\u00a0AM–3:00\u00a0PM. Call ahead on holidays.",
      link("Shop hours", kent.shop),
      callRink("kent-valley"),
    ],
    [
      "Training center",
      "Check the gym schedule. Reserve shooting time at the pro shop.",
      link("Training hours", kent.training),
    ],
    [
      "On the Edge Café",
      "Ask whether the café is open for your game. The café also hosts private events.",
      link("Café and patio", kent.cafe),
    ],
  ],
};

const showare: Facilities = {
  gear: [
    [
      "Skate sharpening",
      "Sharpen before arrival. The separate Kent Valley pro shop is at 6015 S 240th St. Call about same-day service.",
      link("Kent Valley shop", kent.shop),
      callRink("kent-valley", "Call Kent Valley"),
    ],
    [
      "Equipment",
      "Bring all your hockey gear. The Hockey Store at the southeast corner sells Thunderbirds merchandise.",
      link("Arena store", show.amenities),
    ],
  ],
  visit: [
    [
      "Watching a game",
      "Ask your team about league spectator access. For ticketed events, follow the green lines on the concourse to your section.",
      link("Arena amenities", show.amenities),
    ],
    [
      "First aid",
      "At arena events, alert an usher or go behind section 112 in the northwest corner.",
      link("Arena services", show.amenities),
    ],
    [
      "After the game",
      "Check the last Metro 150 toward Seattle before leaving home. The return stop is on the arena side of W James St.",
      metro(150),
    ],
  ],
  help: [
    [
      "Guest Services",
      "The public event booth is beside the box office at the southwest corner. Check league entry with your organizer.",
      callRink("showare", "Call arena"),
      email("Email Guest Services", "guestservice@accessoshowarecenter.com"),
    ],
    [
      "Lost and found",
      "The arena holds found items for 30 days. Tell staff where you last saw your gear.",
      call("Call lost and found", "+12538566755"),
      email("Email security", "24hoursecurity@accessoshowarecenter.com"),
    ],
    [
      "Visitor rooms",
      "Two pairs of visitor rooms line the northwest corridor on the event level. Confirm your assignment and read the door signs.",
    ],
  ],
  access: [
    [
      "Step-free access",
      "The south public entrance is at ground level. Call ahead to confirm player access from the east lot.",
      link("Arena access", show.access),
    ],
    [
      "Changing and restrooms",
      "For arena events, family restrooms are behind sections 108 and 112. Ask your organizer about league changing space and showers.",
    ],
  ],
  hours: [
    leagueHours,
    [
      "Ticketed events",
      "Public door times vary by event. Check the listing before heading to the plaza.",
      link("Arena events", show.arena),
    ],
    [
      "The Hockey Store",
      "During Thunderbirds season, Mon, Wed and Fri 10:00\u00a0AM–3:00\u00a0PM. Opens at 2:00\u00a0PM on Thunderbirds game days.",
      link("Arena amenities", show.amenities),
    ],
    [
      "Parking",
      "Leave within two hours of the event ending. No overnight parking.",
      link("Parking rules", show.rules),
    ],
  ],
};

export const facilities: Record<RinkGuideId, Facilities> = {
  iceplex,
  kirkland: snoFacilities("kirkland"),
  renton: snoFacilities("renton"),
  snoqualmie: snoFacilities("snoqualmie"),
  olympicview,
  lynnwood,
  everett: everettIce,
  angel,
  "kent-valley": kentValley,
  showare,
};
