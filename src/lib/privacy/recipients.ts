import type { Recipient, RecipientId } from "./types";

/**
 * Everyone who receives personal information from Deligro. A new outside service
 * that is sent anything about a person belongs here first: the privacy page, the
 * permission explanations and the apps all read this list.
 */
export const RECIPIENTS: Readonly<Record<RecipientId, Recipient>> = {
  deligro: { id: "deligro", name: "Deligro", thirdParty: false, does: "Runs the service", receives: "The information described here" },
  deligro_staff: { id: "deligro_staff", name: "Deligro support staff", thirdParty: false, does: "Help with orders and safety", receives: "What they need for the order, ticket or area they look after" },
  restaurant: { id: "restaurant", name: "The restaurant", thirdParty: false, does: "Prepares the order", receives: "The items, your name, your note, and your number and address while the order is open" },
  rider: { id: "rider", name: "Your delivery partner", thirdParty: false, does: "Brings the order", receives: "Your name, address, map pin, delivery note and number after they accept the order" },
  customer: { id: "customer", name: "The customer", thirdParty: false, does: "Receives the order", receives: "The delivery partner's name, number and live position while the order is on its way" },
  supabase: { id: "supabase", name: "Supabase", thirdParty: true, does: "Hosts the database, sign-in and uploaded files", receives: "The account, order and file data Deligro stores" },
  vercel: { id: "vercel", name: "Vercel", thirdParty: true, does: "Hosts the website and its server", receives: "Requests to the website, including the internet address they come from" },
  onesignal: { id: "onesignal", name: "OneSignal", thirdParty: true, does: "Delivers notifications", receives: "Your Deligro account id, a device token and the text of each notification. When a rider presses SOS, that text carries their name, phone number and location so staff can reach them" },
  google_maps: { id: "google_maps", name: "Google Maps", thirdParty: true, does: "Shows maps and turns a map point into an address on the website", receives: "The map area you look at and the point or address you look up. When a rider taps Navigate, the shop's or customer's map point opens in Google Maps on the rider's phone" },
  openstreetmap: { id: "openstreetmap", name: "OpenStreetMap", thirdParty: true, does: "Shows maps in the apps and turns a map point into an address", receives: "The map area you look at and the point you look up, without your name" },
  osrm: { id: "osrm", name: "OSRM routing", thirdParty: true, does: "Works out the road route", receives: "The two ends of a route, without names" },
  sms_provider: { id: "sms_provider", name: "Renflair SMS", thirdParty: true, does: "Sends sign-in codes by text message", receives: "Your phone number and the code" },
  razorpay: { id: "razorpay", name: "Razorpay", thirdParty: true, does: "Takes online payments, when online payment is switched on", receives: "The amount, the order reference and what you enter on its payment page" },
};

export function recipientNames(ids: readonly RecipientId[]): string[] {
  return ids.map((id) => RECIPIENTS[id].name);
}
