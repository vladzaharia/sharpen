import type { RinkGuideId } from "../../src/core/rink-guides";
import { everett as everettLinks, ice } from "./details/guide";
import { arenaLink, guidelinesLink, scheduleLink } from "./league";

type Group = [heading: string, links: [label: string, href: string][]];
const everett: Group[] = [
  [
    "Rink and rooms",
    [
      [
        "Community ice rink",
        "https://www.angelofthewindsarena.com/everett-community-ice-rink/about-the-ice-rink",
      ],
      [
        "Seattle NorthCountry, p. 2",
        "https://files.idss.com/C192/e889f94c-61a8-4870-afe0-9362acc3c372.pdf#page=2",
      ],
      [
        "Community entrance",
        "https://www.angelofthewindsarena.com/everett-community-ice-rink/public-ice-skating/community-access-night",
      ],
      [
        "Everett Figure Skating Club",
        "https://www.everettfsc.org/blades-on-broadway.html",
      ],
      [
        "Everett Herald",
        "https://www.heraldnet.com/2026/08/01/everett-skating-club-clashes-with-ice-rink-management/",
      ],
      [
        "Everett youth guide, p. 5",
        "https://cdn1.sportngin.com/attachments/document/d9fe-2815187/TeamManager_Guidebook.pdf#page=5",
      ],
      [
        "Pierce County survey, pp. 16–17",
        "https://www.piercecountywa.gov/DocumentCenter/View/77196/181214_PC-Sprinker-Team-Rooms-_-Final-Predesign-Report_Pages-r1#page=16",
      ],
    ],
  ],
  [
    "Getting here",
    [
      [
        "Snohomish County aerials",
        "https://gis.snoco.org/img/rest/services/Imagery/Aerial_2024/ImageServer",
      ],
      ["Community Transit 201", "https://www.communitytransit.org/route/201"],
      [
        "Community Transit schedule data",
        "https://www.communitytransit.org/open-data",
      ],
      [
        "Arena directions",
        "https://www.angelofthewindsarena.com/plan-your-visit/directions-parking",
      ],
      [
        "Accessibility",
        "https://www.angelofthewindsarena.com/plan-your-visit/accessibility",
      ],
      ["Everpark", "https://downtowneverettwa.org/everpark-garage/"],
      ["Downtown Everett", "https://downtowneverettwa.org/for-event-planners/"],
      [
        "County garage",
        "https://snohomishcountywa.gov/facilities/facility/details/Snohomish-County-Parking-Garage-147",
      ],
      [
        "County parking",
        "https://snohomishcountywa.gov/355/Parking-Management",
      ],
      ["Community Transit 202", "https://www.communitytransit.org/route/202"],
    ],
  ],
  [
    "Hockey and services",
    [
      [
        "Kraken Hockey League",
        "https://www.krakencommunityiceplex.com/hockey/adult-hockey/",
      ],
      ["League rules", `${guidelinesLink}#page=7`],
      ["League listing · Community Rink", arenaLink(18)],
      ["Ice schedule", everettLinks.calendar],
      ["Stick and Puck check-in", everettLinks.practice],
      ["League listing · Main Rink", arenaLink(19)],
      [
        "Community calendar",
        "https://www.angelofthewindsarena.com/everett-community-ice-rink/ice-rink-calendar",
      ],
      [
        "Adult hockey",
        "https://www.angelofthewindsarena.com/everett-community-ice-rink/ice-hockey/adult-hockey",
      ],
      [
        "Public skating",
        "https://www.angelofthewindsarena.com/everett-community-ice-rink/public-ice-skating",
      ],
      [
        "Everett youth handbook",
        "https://cdn4.sportngin.com/attachments/document/9cdb-3264772/EYH_Bear_Book_2026_Revised.pdf#page=45",
      ],
      [
        "Arena contacts",
        "https://www.angelofthewindsarena.com/about/contact-us",
      ],
    ],
  ],
];
export const sources: Record<RinkGuideId, Group[]> = {
  iceplex: [
    [
      "Floor plans and rooms",
      [
        [
          "Iceplex visitor maps",
          "https://www.krakencommunityiceplex.com/venue/about-us/facility-map/",
        ],
        [
          "Iceplex event guide, pp. 4–6",
          "https://s3.us-east-1.amazonaws.com/uploads.thevendry.co/36223/1710401556667_kci_eventpackages_r2v4.pdf#page=4",
        ],
        [
          "Seattle design review, p. 96",
          "https://www.seattle.gov/dpd/AppDocs/GroupMeetings/DRProposal3031301AgendaID7369.pdf#page=96",
        ],
        [
          "City permit 7094771-CN",
          "https://data.seattle.gov/resource/76t5-zqzr.json?permitnum=7094771-CN&$select=permitnum,description,statuscurrent,completeddate,link",
        ],
        [
          "Youth hockey handbook, §2.2",
          "https://www.krakencommunityiceplex.com/media/zvahkiaf/kyha_handbook.pdf#page=4",
        ],
        [
          "Voyager’s Cup",
          "https://www.krakencommunityiceplex.com/hockey/tournaments/voyager-s-cup/",
        ],
        [
          "Facility overview",
          "https://www.krakencommunityiceplex.com/venue/about-us/",
        ],
      ],
    ],
    [
      "Getting here",
      [
        [
          "Iceplex directions and parking",
          "https://www.krakencommunityiceplex.com/venue/about-us/getting-here/",
        ],
        [
          "Denison Parking",
          "https://denisonparking.com/northgate-station-seattle-wa/",
        ],
        [
          "The District at Northgate",
          "https://www.simon.com/mall/the-district-at-northgate/about",
        ],
        [
          "King County Metro station map",
          "https://kingcounty.gov/-/media/king-county/depts/metro/maps/boarding/03282026/pdf/northgate-station.pdf",
        ],
        [
          "Seattle Transit Blog",
          "https://seattletransitblog.com/2021/10/02/the-ribbon-is-cut-for-northgate-link/",
        ],
        [
          "Sound Transit",
          "https://www.soundtransit.org/ride-with-us/stops-stations/northgate-station",
        ],
        [
          "Seattle Pride Classic 2026",
          "https://www.seattlepridehockey.org/programs-tournaments/seaprideclassic26/",
        ],
        [
          "University of Washington, p. 61",
          "https://urbdp.be.uw.edu/wp-content/uploads/sites/10/2025/08/Northgate-507-Studio-Subarea-Framework.pdf#page=61",
        ],
        [
          "LandDesign",
          "https://landdesign.com/project/northgate-station-central-park/",
        ],
      ],
    ],
    [
      "Activities and services",
      [
        [
          "Adult hockey",
          "https://www.krakencommunityiceplex.com/hockey/adult-hockey/",
        ],
        ["League guidelines", guidelinesLink],
        [
          "Drop-in and Stick and Puck",
          "https://www.krakencommunityiceplex.com/hockey/drop-in-and-stick-puck/",
        ],
        [
          "Iceplex public calendar",
          "https://www.krakencommunityiceplex.com/public-drop-in-calendar/",
        ],
        ["Iceplex session bookings", ice.bookings],
        [
          "Payment and cancellations",
          "https://www.krakencommunityiceplex.com/terms-of-use-privacy-payment-cancelation-policy/payment-and-cancelation-policy/",
        ],
        [
          "Public skating",
          "https://www.krakencommunityiceplex.com/skating/public-skating/",
        ],
        [
          "Venue rules",
          "https://www.krakencommunityiceplex.com/venue/about-us/venue-rules/",
        ],
        [
          "Iceplex FAQs",
          "https://www.krakencommunityiceplex.com/venue/about-us/faqs/",
        ],
        [
          "Guest Services",
          "https://www.krakencommunityiceplex.com/venue/contact-us/",
        ],
        [
          "Tournament welcome",
          "https://www.krakencommunityiceplex.com/media/4vbf4abr/tournamentwelcome.pdf",
        ],
        [
          "ParentMap visitor guide",
          "https://www.parentmap.com/things-to-do/kraken-community-iceplex-seattle-ice-skating-hockey/",
        ],
        [
          "32 Bar & Grill",
          "https://www.krakencommunityiceplex.com/32-bar-grill/",
        ],
        [
          "Starbucks",
          "https://www.krakencommunityiceplex.com/venue/starbucks/",
        ],
        [
          "Kraken Team Store",
          "https://www.krakencommunityiceplex.com/venue/kraken-team-store/",
        ],
        [
          "Holiday hours",
          "https://www.krakencommunityiceplex.com/venue/holidays-at-the-iceplex/",
        ],
        [
          "Practice viewing",
          "https://www.krakencommunityiceplex.com/kraken/practice-viewing/",
        ],
      ],
    ],
  ],
  kirkland: [
    [
      "Rink and rooms",
      [
        [
          "Sno-King locations",
          "https://www.snokingicearenas.com/hours-and-locations/",
        ],
        [
          "Facility descriptions",
          "https://www.snokingicearenas.com/program/ice-rentals/",
        ],
        ["Adult league handbook", "https://snokingahl.com/player-handbook/"],
        [
          "Kirkland rink photo",
          "https://cdn7.localdatacdn.com/wa/kirkland/8306449/original/SVmIvv68rR.jpg",
        ],
        [
          "Visitor gallery",
          "https://www.loc8nearme.com/washington/kirkland/sno-king-ice-arena/8306449/",
        ],
        [
          "Street view from the lot",
          "https://s7.localdatacdn.com/wa/kirkland/8306449/original/AliFgc42QJ.jpg",
        ],
        [
          "Skate Helper visit",
          "https://skatehelper.com/discovering-community-and-confectionery-delights-at-sno-king-ice-arenas-in-kirkland-wa/",
        ],
      ],
    ],
    [
      "Getting here",
      [
        [
          "King County aerials",
          "https://www.arcgis.com/home/item.html?id=a52aed7bb0a445b18da2704d7a457de1",
        ],
        [
          "Metro 239",
          "https://kingcounty.gov/en/dept/metro/routes-and-service/schedules-and-maps/schedule?route=239",
        ],
        [
          "King County Metro schedule data",
          "https://metro.kingcounty.gov/gtfs/",
        ],
      ],
    ],
    [
      "Hockey and services",
      [
        [
          "Adult drop-in",
          "https://www.snokingicearenas.com/program/adult-drop-in-hockey/",
        ],
        [
          "Stick and Puck",
          "https://www.snokingicearenas.com/program/stick-n-puck/",
        ],
        [
          "Public skating",
          "https://www.snokingicearenas.com/program/public-skating/",
        ],
        ["Facility policies", "https://www.snokingicearenas.com/policies/"],
        [
          "Youth tournament guide, p. 3",
          "https://ssprodst.blob.core.windows.net/library/80/c5609c6f-f93e-4bcc-8694-8dd78d24c330-07-02-2024-06-02-14-900.pdf#page=3",
        ],
        [
          "Elevate Sporting",
          "https://elevatesporting.com/pages/elevate-sporting-goods-and-equipment-shop-locations",
        ],
        ["Rink notices", "https://www.snokingicearenas.com/"],
        [
          "Winter weather",
          "https://www.snokingicearenas.com/winter-weather-update/",
        ],
      ],
    ],
  ],
  renton: [
    [
      "Rink and rooms",
      [
        [
          "Sno-King locations",
          "https://www.snokingicearenas.com/hours-and-locations/",
        ],
        [
          "Facility descriptions",
          "https://www.snokingicearenas.com/program/ice-rentals/",
        ],
        ["Adult league handbook", "https://snokingahl.com/player-handbook/"],
        [
          "Rink-side photo",
          "https://s9.localdatacdn.com/wa/renton/8310215/original/jqaFNGVerZ.jpg",
        ],
        [
          "Parking lot photo",
          "https://s9.localdatacdn.com/wa/renton/8310215/original/lifz51xBZP.jpg",
        ],
        [
          "Lobby photo",
          "https://s9.localdatacdn.com/wa/renton/8310215/original/YNiczXX9EH.jpg",
        ],
        [
          "Pierce County survey, pp. 14–15",
          "https://www.piercecountywa.gov/DocumentCenter/View/77196/181214_PC-Sprinker-Team-Rooms-_-Final-Predesign-Report_Pages-r1#page=14",
        ],
      ],
    ],
    [
      "Getting here",
      [
        [
          "King County aerials",
          "https://www.arcgis.com/home/item.html?id=a52aed7bb0a445b18da2704d7a457de1",
        ],
        [
          "Metro 111",
          "https://kingcounty.gov/en/dept/metro/routes-and-service/schedules-and-maps/schedule?route=111",
        ],
        [
          "King County Metro schedule data",
          "https://metro.kingcounty.gov/gtfs/",
        ],
      ],
    ],
    [
      "Hockey and services",
      [
        [
          "Adult drop-in",
          "https://www.snokingicearenas.com/program/adult-drop-in-hockey/",
        ],
        [
          "Stick and Puck",
          "https://www.snokingicearenas.com/program/stick-n-puck/",
        ],
        [
          "Public skating",
          "https://www.snokingicearenas.com/program/public-skating/",
        ],
        ["Facility policies", "https://www.snokingicearenas.com/policies/"],
        [
          "Youth tournament guide, p. 3",
          "https://ssprodst.blob.core.windows.net/library/80/c5609c6f-f93e-4bcc-8694-8dd78d24c330-07-02-2024-06-02-14-900.pdf#page=3",
        ],
        [
          "Elevate Sporting",
          "https://elevatesporting.com/pages/elevate-sporting-goods-and-equipment-shop-locations",
        ],
        ["Rink notices", "https://www.snokingicearenas.com/"],
        [
          "Winter weather",
          "https://www.snokingicearenas.com/winter-weather-update/",
        ],
      ],
    ],
  ],
  snoqualmie: [
    [
      "Rink and rooms",
      [
        [
          "Sno-King locations",
          "https://www.snokingicearenas.com/hours-and-locations/",
        ],
        [
          "Facility descriptions",
          "https://www.snokingicearenas.com/program/ice-rentals/",
        ],
        ["Adult league handbook", "https://snokingahl.com/player-handbook/"],
        [
          "Snoqualmie design plan",
          "https://livingsnoqualmie.com/wp-content/uploads/2019/09/snoking-ice-sheets.png",
        ],
        ["HTG Architects", "https://htg-architects.com/projects/snoking"],
        [
          "CHG Building Systems",
          "https://www.chgbuildingsystems.com/projects/sno-king-ice-arena",
        ],
        [
          "Living Snoqualmie",
          "https://prod.livingsnoqualmie.com/business-comings-the-city-of-snoqualmie-welcomes-sno-king-ice-arena-in-a-ribbon-cutting-ceremony/",
        ],
      ],
    ],
    [
      "Getting here",
      [
        [
          "King County aerials",
          "https://www.arcgis.com/home/item.html?id=a52aed7bb0a445b18da2704d7a457de1",
        ],
        [
          "Metro 215",
          "https://kingcounty.gov/en/dept/metro/routes-and-service/schedules-and-maps/schedule?route=215",
        ],
        [
          "King County Metro schedule data",
          "https://metro.kingcounty.gov/gtfs/",
        ],
      ],
    ],
    [
      "Hockey and services",
      [
        [
          "Adult drop-in",
          "https://www.snokingicearenas.com/program/adult-drop-in-hockey/",
        ],
        [
          "Stick and Puck",
          "https://www.snokingicearenas.com/program/stick-n-puck/",
        ],
        [
          "Public skating",
          "https://www.snokingicearenas.com/program/public-skating/",
        ],
        ["Facility policies", "https://www.snokingicearenas.com/policies/"],
        [
          "Youth tournament guide, p. 3",
          "https://ssprodst.blob.core.windows.net/library/80/c5609c6f-f93e-4bcc-8694-8dd78d24c330-07-02-2024-06-02-14-900.pdf#page=3",
        ],
        [
          "Elevate Sporting",
          "https://elevatesporting.com/pages/elevate-sporting-goods-and-equipment-shop-locations",
        ],
        ["Rink notices", "https://www.snokingicearenas.com/"],
        [
          "Winter weather",
          "https://www.snokingicearenas.com/winter-weather-update/",
        ],
      ],
    ],
  ],
  olympicview: [
    [
      "Rink and rooms",
      [
        [
          "Olympicview contact",
          "https://www.olympicviewarena.com/page/show/4044256-contact-us",
        ],
        [
          "Olympicview ice",
          "https://www.olympicviewarena.com/page/show/4044215-figure-skating",
        ],
        [
          "Arena photo gallery",
          "https://www.playeasy.com/facilities/9a29427a-785a-44bd-a183-a672811d8b14",
        ],
        [
          "Entrance photos",
          "https://overlookmaps.com/places/olympic-view-arena-ova-mountlake-terrace-1344892727282659",
        ],
        [
          "Mountlake Terrace, p. 22",
          "https://www.cityofmlt.com/DocumentCenter/View/36796/2023-Mountlake-Terrace-Stormwater-Management-Action-Plan?bidId=#page=22",
        ],
      ],
    ],
    [
      "Getting here",
      [
        [
          "Snohomish County aerials",
          "https://gis.snoco.org/img/rest/services/Imagery/Aerial_2024/ImageServer",
        ],
        ["Community Transit 119", "https://www.communitytransit.org/route/119"],
        [
          "Community Transit schedule data",
          "https://www.communitytransit.org/open-data",
        ],
      ],
    ],
    [
      "Hockey and services",
      [
        [
          "Kraken Hockey League",
          "https://www.krakencommunityiceplex.com/hockey/adult-hockey/",
        ],
        ["League rules", `${guidelinesLink}#page=7`],
        ["League arena listing", arenaLink(13)],
        ["Ice schedule", "https://app.rectimes.com/ova/cat/ova"],
        [
          "Seattle Junior Hockey",
          "https://www.sjha.com/page/show/7461294-locker-room-policy",
        ],
        [
          "2026 youth handbook",
          "https://cdn1.sportngin.com/attachments/document/846d-3183036/SJHA_Blue_Book_2026.pdf#page=7",
        ],
        [
          "Seattle Junior office",
          "https://cdn1.sportngin.com/attachments/document/846d-3183036/SJHA_Blue_Book_2026.pdf#page=3",
        ],
        ["Arena programs", "https://www.olympicviewarena.com/"],
        ["Breakaway Hockey", "https://breakawayhockeycompany.com/"],
        ["Shop services", "https://breakawayhockeycompany.com/contact.html"],
      ],
    ],
  ],
  lynnwood: [
    [
      "Rink and rooms",
      [
        [
          "Lynnwood directions",
          "https://www.lynnwoodicecenter.com/page/show/4036906-location",
        ],
        [
          "Lynnwood planning photos, p. 36",
          "https://www.lynnwoodwa.gov/files/sharedassets/public/v/1/dbs/planning-amp-zoning/public-land-use-notices/lees-apartments/site-plan-with-elevations.pdf#page=36",
        ],
        ["Entry gallery", "https://www.atly.com/location/LynnwoodIceCenter"],
        [
          "Rink-side view",
          "https://d2z0yci0zsgoy6.cloudfront.net/activities/lynnwood-ice-center-3.jpg",
        ],
        [
          "Skating club guide, p. 3",
          "https://cdn1.sportngin.com/attachments/document/0541-1920320/2020_NWP_Regional_Nonqualifying_Competition_Announcement.pdf#page=3",
        ],
      ],
    ],
    [
      "Getting here",
      [
        [
          "Snohomish County aerials",
          "https://gis.snoco.org/img/rest/services/Imagery/Aerial_2024/ImageServer",
        ],
        ["Swift Orange", "https://www.communitytransit.org/route/703"],
        [
          "Community Transit schedule data",
          "https://www.communitytransit.org/open-data",
        ],
        ["Community Transit 166", "https://www.communitytransit.org/route/166"],
      ],
    ],
    [
      "Hockey and services",
      [
        [
          "Kraken Hockey League",
          "https://www.krakencommunityiceplex.com/hockey/adult-hockey/",
        ],
        ["League rules", `${guidelinesLink}#page=7`],
        ["League arena listing", arenaLink(14)],
        ["Ice schedule", "https://app.rectimes.com/ova/cat/lic"],
        [
          "Seattle Junior Hockey",
          "https://www.sjha.com/page/show/7461294-locker-room-policy",
        ],
        [
          "2026 youth handbook",
          "https://cdn1.sportngin.com/attachments/document/846d-3183036/SJHA_Blue_Book_2026.pdf#page=7",
        ],
        ["Rink facilities", "https://www.lynnwoodicecenter.com/"],
        [
          "Office hours",
          "https://www.lynnwoodicecenter.com/page/show/4036088-contact-us",
        ],
        [
          "Stick and Puck",
          "https://www.lynnwoodicecenter.com/page/show/4036093-stick-and-puck",
        ],
        [
          "Public sessions",
          "https://www.lynnwoodicecenter.com/page/show/4036097-public-sessions/",
        ],
        [
          "Rink FAQ",
          "https://www.lynnwoodicecenter.com/page/show/4036087-lynnwood-ice-center-faq",
        ],
        [
          "Seattle Red Hawks",
          "https://www.seattleredhawks.org/program/2026-27-rep-team-tryouts/29770",
        ],
      ],
    ],
  ],
  everett: everett,
  "kent-valley": [
    [
      "Rink and rooms",
      [
        ["Kent Valley Ice Centre", "https://kentvalleyicecentre.net/"],
        ["Rink contact", "https://kentvalleyicecentre.net/contact-us/"],
        [
          "Kent Valley Hockey Association, pp. 1–3",
          "https://cdn1.sportngin.com/attachments/document/0153/8073/2022_-_KVHA_Locker_Room_and_Hallway_Access_Policy.pdf",
        ],
        [
          "Stick and Puck check-in",
          "https://kentvalleyicecentre.net/product/2026-07-17-fri-1200pm-115pm-stick-and-puck/",
        ],
        [
          "Entrance photo",
          "https://everyrink.com/rink-photos/kent-valley-ice-exterior.webp",
        ],
        [
          "Lobby photo",
          "https://s8.localdatacdn.com/wa/kent/6448015/original/B9YCPEZh2D.jpg",
        ],
        [
          "Bleacher view",
          "https://static.where-e.com/United_States/Kent-Valley-Ice-Centre_84ec54d63cc2461361be106a30f03d1e.jpg",
        ],
        [
          "Scoreboard photo",
          "https://everyrink.com/rink-photos/kent-valley-ice-ice-pu.webp",
        ],
      ],
    ],
    [
      "Getting here",
      [
        [
          "Kent Valley Hockey Association",
          "https://www.kentvalleyhockey.com/page/show/4159139-about-us",
        ],
        ["West driveway", "https://www.openstreetmap.org/way/53760238"],
        ["East driveway", "https://www.openstreetmap.org/way/353945321"],
        [
          "Accessibility listing",
          "https://www.iceskatingnearyou.com/washington/kent/kent-valley-ice-centre-kvic/",
        ],
        [
          "Metro 164",
          "https://kingcounty.gov/en/dept/metro/routes-and-service/schedules-and-maps/schedule?route=164",
        ],
        [
          "King County Metro schedule data",
          "https://metro.kingcounty.gov/gtfs/",
        ],
      ],
    ],
    [
      "Hockey and services",
      [
        ["League arena listing", arenaLink(16)],
        ["League schedule", scheduleLink],
        [
          "Kraken Hockey League",
          "https://www.krakencommunityiceplex.com/hockey/adult-hockey/",
        ],
        ["League rules, pp. 4, 7, 9 and 16", `${guidelinesLink}#page=4`],
        ["Kent Valley pro shop", "https://kentvalleyicecentre.net/pro-shop/"],
        ["Stick and Puck", "https://kentvalleyicecentre.net/hockey/"],
        [
          "Practice tickets",
          "https://kentvalleyicecentre.net/product-category/stick-and-puck-sessions/sub-stick-and-puck-sessions/",
        ],
        [
          "Public skating",
          "https://kentvalleyicecentre.net/public-ice-skating/",
        ],
        ["Youth hockey", "https://www.kentvalleyhockey.com/"],
        ["Training center", "https://kentvalleyicecentre.net/training-center/"],
        [
          "On the Edge Café",
          "https://kentvalleyicecentre.net/group-events-and-event-spaces/",
        ],
        ["Burritos California", "https://www.burritoscaliforniawa.com/"],
        ["Egghole", "https://eategghole.com/"],
      ],
    ],
  ],
  showare: [
    [
      "Rink and rooms",
      [
        [
          "Arena production guide, pp. 8 and 11",
          "https://cdn.saffire.com/files.ashx?f=accesso_ShoWare_Center_Production_Guide_2021%282%29.pdf&rid=ShoWareCenter&t=fg#page=8",
        ],
        [
          "Arena amenities",
          "https://www.accessoshowarecenter.com/p/plan-your-visit/amenities",
        ],
        ["Arena contacts", "https://www.accessoshowarecenter.com/contact_us"],
        [
          "LMN Architects floor plan",
          "https://www.architectmagazine.com/wp-content/uploads/sites/5/2025/06/tmp4ee4-2etmp-tcm20-213974.jpg",
        ],
        [
          "Architect magazine",
          "https://www.architectmagazine.com/design/buildings/showare-center_o/",
        ],
        [
          "Visit Kent",
          "https://visitkent.com/travel-directory/accesso-showare-center/",
        ],
      ],
    ],
    [
      "Getting here",
      [
        [
          "Arena parking map",
          "https://www.accessoshowarecenter.com/p/plan-your-visit/parking",
        ],
        [
          "Arena accessibility",
          "https://www.accessoshowarecenter.com/p/plan-your-visit/guest-services/ada-and-accessibility",
        ],
        [
          "Arena policies",
          "https://www.accessoshowarecenter.com/p/plan-your-visit/guest-services/a-to-z-guide",
        ],
        ["City of Kent", "https://www.kentwa.gov/guides/downtown-parking"],
        [
          "Metro 150",
          "https://kingcounty.gov/en/dept/metro/routes-and-service/schedules-and-maps/schedule?route=150",
        ],
        [
          "King County Metro schedule data",
          "https://metro.kingcounty.gov/gtfs/",
        ],
      ],
    ],
    [
      "Hockey and services",
      [
        ["League arena listing", arenaLink(20)],
        ["League schedule", scheduleLink],
        [
          "Kraken Hockey League",
          "https://www.krakencommunityiceplex.com/hockey/adult-hockey/",
        ],
        ["League rules, pp. 4, 7, 9 and 16", `${guidelinesLink}#page=4`],
        ["Kent Valley pro shop", "https://kentvalleyicecentre.net/pro-shop/"],
        ["Arena events", "https://www.accessoshowarecenter.com/"],
      ],
    ],
  ],
  angel: everett,
};
export const photos = [
  "https://commons.wikimedia.org/wiki/File:Kraken_Community_Iceplex_east_entrance,_Sept._2021.jpg",
  "https://commons.wikimedia.org/wiki/File:Kraken_Community_Iceplex_main_rink_panorama,_Sept._2021.jpg",
];
