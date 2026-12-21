import type { RinkGuideId } from "../../../src/core/rink-guides";
import {
  call,
  callRink,
  type Detail,
  everett,
  ice,
  link,
  metro,
  metroPlanner,
  show,
  sno,
  type TravelMode,
} from "./guide";

type Routes = Record<TravelMode, readonly Detail[]>;
const community = (route: number, label = `Route ${route}`) =>
  link(label, `https://www.communitytransit.org/route/${route}`);
const communityPlanner = link(
  "Plan return trip",
  "https://www.communitytransit.org/plan-my-trip",
);
const iceEast: Detail = [
  "East entrance C",
  "On 4th Ave NE, look for the wood fins by the bike racks. Guest Services is inside on Level 1.",
];
const iceWest: Detail = [
  "West entrance D",
  "Follow the boardwalk beside the Medical Pavilion to Level 2. Take the elevator or stairs down to the ice.",
];
const northgate = link("Parking map and terms", ice.parking);

// Where bike facilities are unknown, show the street approach and entrance.
function routes({
  entrance,
  drive,
  transit,
  walk,
  bike = walk,
}: {
  entrance: Detail;
  drive: Detail[];
  transit: Detail[];
  walk: Detail[];
  bike?: Detail[];
}): Routes {
  return {
    drive: [...drive, entrance],
    transit: [...transit, entrance],
    walk: [...walk, entrance],
    bike: [...bike, entrance],
  };
}

function everettRoutes(main: boolean): Routes {
  return routes({
    entrance: main
      ? [
          "Hewitt and Oakes",
          "The curved glass lobby is the public arena entrance. Confirm the player door with the skate counter for public ice or your organizer for games.",
          callRink("everett", "Skate counter"),
        ]
      : [
          "Hewitt and Broadway",
          "Look up the stairs on Broadway for the Community Ice Rink sign. Call ahead for step-free access.",
          callRink("everett", "Skate counter"),
        ],
    drive: [
      [
        "I-5 to Broadway",
        "Northbound, take exit 192. Southbound, use exit 194 toward Everett Ave and turn left on Broadway.",
        link("Arena directions", everett.parking),
      ],
      [
        "Hewitt lot",
        "Check posted rates at 2005 Hewitt Ave. Use a marked crossing at Lombard. Follow Hewitt " +
          (main ? "west to Oakes." : "east to Broadway."),
      ],
      [
        "County garage",
        "Enter on Oakes between Wall and Pacific, or use the Pacific entrance. Confirm evening and weekend access before parking.",
        link("Garage hours", everett.garage),
        link("Rates", "https://snohomishcountywa.gov/355/Parking-Management"),
      ],
      [
        "Evening parking",
        "Everpark is on Hoyt between Hewitt and California. Keep your ticket for elevator access. Check street signs for time limits.",
        link("Everpark", everett.everpark),
      ],
      [
        "Event pickup",
        "Meet at Wall St and Lombard Ave on the south side of the arena.",
      ],
    ],
    transit: [
      [
        "Community Transit 201 or 202",
        "From Lynnwood City Center Station, ride toward Smokey Point. Exit at Broadway and Pacific Ave, stop 2887.",
        community(201),
        community(202),
      ],
      [
        "North on Broadway",
        "Use the marked crossings at Wall and Hewitt. " +
          (main
            ? "Follow Hewitt west to Oakes."
            : "Cross Broadway to the community entrance."),
      ],
      [
        "Return to Lynnwood",
        "Use stop 2886 at Broadway and Wall St. Check the last departure before a late game.",
        communityPlanner,
      ],
    ],
    walk: [
      [
        "Hewitt Ave",
        main
          ? "Follow Hewitt west toward Oakes. The Broadway entrance serves community ice."
          : "From Oakes, head east on Hewitt. Turn right onto Broadway at the far end of the building.",
      ],
    ],
  });
}

export const travel: Record<RinkGuideId, Routes> = {
  iceplex: {
    drive: [
      [
        "I-5, exit 173",
        "Follow Northgate signs. Use lot 1 to the west, 2 or 3 to the north, or the top level of 9.",
      ],
      [
        "Register your plate",
        "Scan the lot’s QR code for free parking. For more than three hours, check the current terms before confirming. East lot and transit parking rules differ.",
        northgate,
        call("Parking office", "+12063614582"),
      ],
      [
        "Accessible parking",
        "The closest marked spaces are in lot 3 and upper lot 9.",
      ],
      [
        "Drop-off",
        "Use the parallel spaces on 4th Ave NE at entrance C for up to 30 minutes.",
      ],
      iceEast,
      iceWest,
    ],
    transit: [
      [
        "Northgate Station",
        "Ride Link 1 or 2 and take Exit A on the mall side of NE 103rd St. From the bus bays, cross NE 103rd at the marked crossing.",
        link(
          "Departures",
          "https://www.soundtransit.org/ride-with-us/stops-stations/northgate-station",
        ),
        link(
          "Station map",
          "https://kingcounty.gov/-/media/king-county/depts/metro/maps/boarding/03282026/pdf/northgate-station.pdf",
        ),
      ],
      [
        "Walk to the boardwalk",
        "Follow Iceplex signs. Allow about 6–7 minutes on foot and extra time with gear.",
      ],
      iceWest,
    ],
    walk: [iceEast, iceWest],
    bike: [
      [
        "Bike racks",
        "Follow 4th Ave NE to the racks under the tall wood fins at the east lobby.",
        link("Getting here", ice.parking),
      ],
      ["East entrance C", "Guest Services is just inside on Level 1."],
    ],
  },
  kirkland: routes({
    entrance: [
      "West storefront",
      "Find 14326 under the white Sno-King sign on the gray storefront at the east edge of the lot.",
    ],
    drive: [
      [
        "Kingsgate shopping center",
        "Use the shared lot southeast of NE 144th St and 124th Ave NE. The north entrance is on NE 144th just east of 124th.",
      ],
      ["Parking", "Follow the center’s signs and keep the fire lane clear."],
    ],
    transit: [
      [
        "Metro 239",
        "From Kirkland Transit Center, take the 239 toward UW Bothell. Exit at NE 144th St, stop 81420.",
        metro(239),
      ],
      [
        "Kingsgate center",
        "Stay east of 124th Ave NE. Cross NE 144th at the light and head to the back of the shopping center.",
      ],
      [
        "Return to Kirkland",
        "Use stop 81418 on the west side of 124th.",
        metroPlanner,
      ],
    ],
    walk: [
      [
        "Kingsgate center",
        "Enter the shopping center southeast of 124th Ave NE and NE 144th St. Head east across the lot.",
      ],
    ],
  }),
  renton: routes({
    entrance: [
      "West entrance",
      "Look for the low, curved white canopy facing the lot. Large and Small Ice share the lobby.",
    ],
    drive: [
      [
        "164th Ave SE",
        "From SE 128th St, head north on 164th. Turn right into the west lot.",
      ],
      ["Accessible parking", "Look for marked spaces facing the entrance."],
    ],
    transit: [
      [
        "Metro 111",
        "Check the loop before boarding. Stop 44972 at SE 128th St and 164th Ave SE serves the South Bellevue Station direction only.",
        metro(111),
      ],
      [
        "North on 164th",
        "The rink is on the east side of the street. Check weekday and evening service before relying on a return bus.",
        metroPlanner,
      ],
    ],
    walk: [
      [
        "164th Ave SE",
        "Follow the east side of 164th north from SE 128th St to the rink driveway.",
      ],
    ],
  }),
  snoqualmie: routes({
    entrance: [
      "East lobby",
      "Look for the covered glass doors under the upper windows. Check winter opening times before an early session.",
      link("Weather notice", `${sno.rink}winter-weather-update/`),
    ],
    drive: [
      [
        "SE Douglas St",
        "Turn into the complex opposite Bracken Pl SE. The east lot has marked accessible spaces facing the lobby.",
      ],
      [
        "South lot",
        "Continue around the lobby side to the southeast doors by the stairs. If they’re closed, use the east lobby.",
      ],
    ],
    transit: [
      [
        "Metro 215",
        "Use stop 64358 at Douglas Ave SE and Baker Ave SE on the Mercer Island Station–North Bend route.",
        metro(215),
      ],
      [
        "Follow Douglas southeast",
        "Cross Snoqualmie Pkwy at the light. Continue on SE Douglas St to Bracken Pl SE. Allow about 1 km on foot.",
      ],
      [
        "Return west",
        "The last westbound bus can leave before an evening game starts.",
        metroPlanner,
      ],
    ],
    walk: [
      [
        "SE Douglas St",
        "Use the south side of Douglas across from Bracken Pl SE. Follow the windows to the east entrance.",
      ],
    ],
  }),
  olympicview: routes({
    entrance: [
      "North end",
      "Look for the brick entry beneath the blue canopy and square teal tower.",
    ],
    drive: [
      [
        "70th Ave W",
        "Head south from 220th St SW. Look for the rink on your right.",
      ],
      [
        "Parking",
        "Use the north lot or the east row along 70th. Marked accessible spaces are near the canopy.",
      ],
    ],
    transit: [
      [
        "Community Transit 119",
        "From Mountlake Terrace Station Bay 1, take the 119 toward Ash Way. Exit at 220th St SW and 70th Ave W, stop 1667.",
        community(119),
      ],
      [
        "Walk south on 70th",
        "Cross 220th at the signal. The north lot is on your right.",
      ],
      [
        "Return to the station",
        "Use stop 298. Check the last bus before a late game.",
        communityPlanner,
      ],
    ],
    walk: [
      [
        "70th Ave W",
        "Head south from 220th St SW on the west side of 70th to the north lot.",
      ],
    ],
    bike: [
      [
        "Interurban Trail",
        "The trail runs west of the rink. Use the signed approach on 70th Ave W. A direct trail entrance is unconfirmed.",
      ],
    ],
  }),
  lynnwood: routes({
    entrance: [
      "Red canopy",
      "The rink sits behind the street frontage. Follow the driveway to the red canopy on the west side.",
    ],
    drive: [
      [
        "Opposite Edmonds College",
        "Turn east at the low blue rink sign on 68th Ave W between 196th and 200th.",
      ],
      [
        "Free rink parking",
        "Use the west row or continue to the north lot. Marked accessible spaces are near the canopy. Leave college and apartment parking clear.",
      ],
    ],
    transit: [
      [
        "Swift Orange",
        "From Lynnwood City Center Station Bay C5, ride to Edmonds College Bay 5. Head north on 68th Ave W. Use the crossings at 200th St SW.",
        community(703, "Swift Orange"),
      ],
      [
        "Route 166",
        "From 196th St SW at 68th Ave W, walk south on the east side of 68th. Turn left at the blue rink sign.",
        community(166),
      ],
      [
        "Return to Lynnwood",
        "Take Swift Orange toward McCollum Park.",
        communityPlanner,
      ],
    ],
    walk: [
      [
        "68th Ave W",
        "Use the signed driveway across from Edmonds College between 196th and 200th.",
      ],
    ],
  }),
  everett: everettRoutes(false),
  angel: everettRoutes(true),
  "kent-valley": routes({
    entrance: [
      "Glass corner",
      "Face 6015. Use the right-hand doors past the column. The left pair is the exit.",
    ],
    drive: [
      [
        "S 240th St",
        "The road is signed W James St here. Look for the blue roof beside the Hogan Park ballfields.",
      ],
      [
        "West driveway",
        "Enter just east of Lakeside Blvd E, then turn left into the lot. Follow the one-way arrows. The northeast drive is an exit.",
      ],
      [
        "Accessible parking",
        "Marked stalls face the corner. Keep the red fire lane clear.",
      ],
    ],
    transit: [
      [
        "Metro 164",
        "Use Lakeside Blvd W at Lakeside Blvd E. Stop 80160 serves Kent Des Moines Station and 80061 serves Kent Station.",
        metro(164),
      ],
      [
        "Cross W James St",
        "Follow Lakeside Blvd E south. Use the marked crossing and continue east to the ice center driveway.",
        metroPlanner,
      ],
    ],
    walk: [
      [
        "W James St",
        "Look for the blue roof by the ballfields just east of Lakeside Blvd E. Use the west driveway.",
      ],
    ],
  }),
  showare: routes({
    entrance: [
      "Public plaza",
      "Public doors face W James St. Confirm the league player entrance and access time with your organizer before carrying gear over.",
    ],
    drive: [
      [
        "East lot",
        "From Willis St take 4th Ave N. Turn left on W James St and right at the light. Free general parking is first come, first served. The west lot requires a pass.",
        link("Parking map", show.parking),
      ],
      [
        "Drop-off",
        "Use the east side by the Thunderbirds store. The east lot has 18 accessible stalls.",
      ],
      [
        "After the game",
        "Leave within two hours of the event ending. No overnight parking or tailgating.",
        link("Arena policies", show.rules),
        link("More parking", "https://www.kentwa.gov/guides/downtown-parking"),
      ],
    ],
    transit: [
      [
        "Metro 150",
        "From Seattle, exit at W James St and 4th Ave N, stop 80590. Walk west and cross James at the arena driveway signal.",
        metro(150),
      ],
      [
        "Return to Seattle",
        "Use stop 80820 on the arena side. Check the last bus before a late game.",
        metroPlanner,
      ],
    ],
    walk: [
      [
        "W James St",
        "Use the north side of James west of 4th Ave N. Approach the arena from the south plaza.",
      ],
    ],
  }),
};
