import { type RinkGuideId, rinkGuide } from "../../../src/core/rink-guides";

export type TravelMode = "drive" | "transit" | "walk" | "bike";
export type SnoLocation = Extract<
  RinkGuideId,
  "kirkland" | "renton" | "snoqualmie"
>;
export type GuideLink = { label: string; href: string };
export type Detail = readonly [
  title: string,
  text: string,
  ...links: GuideLink[],
];

export const link = (label: string, href: string): GuideLink => ({
  label,
  href,
});
export const call = (label: string, phone: string) =>
  link(label, `tel:${phone}`);
export const callRink = (id: RinkGuideId, label = "Call rink") =>
  call(label, rinkGuide(id).phone);
export const email = (label: string, address: string) =>
  link(label, `mailto:${address}`);

const iceplex = "https://www.krakencommunityiceplex.com/";
const iceplexInfo = `${iceplex}venue/about-us/`;
export const ice = {
  hockey: `${iceplex}hockey/drop-in-and-stick-puck/`,
  book: `${iceplex}public-drop-in-calendar/`,
  bookings:
    "https://apps.daysmartrecreation.com/dash/x/#/online/kraken/calendar",
  league: `${iceplex}hockey/adult-hockey/`,
  youth: `${iceplex}media/zvahkiaf/kyha_handbook.pdf#page=4`,
  skate: `${iceplex}skating/public-skating/`,
  refunds: `${iceplex}terms-of-use-privacy-payment-cancelation-policy/payment-and-cancelation-policy/`,
  gear: `${iceplex}hockey/hockey-resources/hockey-101-resources/`,
  practice: `${iceplex}kraken/practice-viewing/`,
  grill: `${iceplex}32-bar-grill/`,
  coffee: `${iceplex}venue/starbucks/`,
  store: `${iceplex}venue/kraken-team-store/`,
  desk: `${iceplex}venue/contact-us/`,
  faq: `${iceplexInfo}faqs/`,
  rules: `${iceplexInfo}venue-rules/`,
  parking: `${iceplexInfo}getting-here/`,
};
export const sno = {
  rink: "https://www.snokingicearenas.com/",
  calendar:
    "https://apps.daysmartrecreation.com/dash/x/#/online/snoking/calendar",
  handbook: "https://snokingahl.com/player-handbook/",
  youth: "https://www.snokinghockey.com/",
  shop: "https://elevatesporting.com/pages/elevate-sporting-goods-and-equipment-shop-locations",
  shopPhone: {
    kirkland: "+12536253599",
    renton: "+12536253583",
    snoqualmie: "+12533374993",
  },
};
export const olympic = {
  rink: "https://www.olympicviewarena.com/",
  calendar: "https://app.rectimes.com/ova/cat/ova",
  shop: "https://breakawayhockeycompany.com/",
  phone: "+15099525744",
};
const lynnwood = "https://www.lynnwoodicecenter.com/page/show/";
export const lynn = {
  calendar: "https://app.rectimes.com/ova/cat/lic",
  stick: `${lynnwood}4036093-stick-and-puck`,
  skate: `${lynnwood}4036097-public-sessions/`,
  office: `${lynnwood}4036088-contact-us`,
  faq: `${lynnwood}4036087-lynnwood-ice-center-faq`,
};
const arena = "https://www.angelofthewindsarena.com/";
const community = `${arena}everett-community-ice-rink/`;
export const everett = {
  arena,
  contacts: `${arena}about/contact-us`,
  parking: `${arena}plan-your-visit/directions-parking`,
  access: `${arena}plan-your-visit/accessibility`,
  adult: `${community}ice-hockey/adult-hockey`,
  practice: `${community}ice-hockey/stick-and-puck`,
  calendar:
    "https://schedule.bondsports.co/schedule/everett-community-ice-rink?layout=list",
  skate: `${community}public-ice-skating`,
  garage:
    "https://snohomishcountywa.gov/facilities/facility/details/Snohomish-County-Parking-Garage-147",
  everpark: "https://downtowneverettwa.org/everpark-garage/",
};
export const everettPunch =
  "A punch covers up to two hours. For longer sessions, confirm the ticket price at the desk.";
const valley = "https://kentvalleyicecentre.net/";
export const kent = {
  hockey: `${valley}hockey/`,
  tickets: `${valley}product-category/stick-and-puck-sessions/sub-stick-and-puck-sessions/`,
  skate: `${valley}public-ice-skating/`,
  skateTickets: `${valley}product-category/ice-skating-tickets/sub-ice-skating-tickets/`,
  training: `${valley}training-center/`,
  cafe: `${valley}group-events-and-event-spaces/`,
  shop: `${valley}pro-shop/`,
  policy:
    "https://cdn1.sportngin.com/attachments/document/0153/8073/2022_-_KVHA_Locker_Room_and_Hallway_Access_Policy.pdf",
};
const showare = "https://www.accessoshowarecenter.com/";
const visit = `${showare}p/plan-your-visit/`;
export const show = {
  arena: showare,
  parking: `${visit}parking`,
  rules: `${visit}guest-services/a-to-z-guide`,
  access: `${visit}guest-services/ada-and-accessibility`,
  amenities: `${visit}amenities`,
};
export const metro = (route: number) =>
  link(
    `Route ${route}`,
    `https://kingcounty.gov/en/dept/metro/routes-and-service/schedules-and-maps/schedule?route=${route}`,
  );
export const metroPlanner = link(
  "Plan return trip",
  "https://tripplanner.kingcounty.gov/",
);
