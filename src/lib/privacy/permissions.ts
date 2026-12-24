import type { Disclosure, PermissionDefinition, PrivacyRole } from "./types";

/**
 * Every device permission Deligro asks for, per role, and what the person is
 * told before the phone's own dialog. One role's permission says nothing about
 * another's.
 *
 * The apps carry a generated copy (`npm run privacy:generate`), and
 * scripts/qa/privacy-registry.ts fails when a manifest entry, a permission call
 * or the generated copy is not accounted for here. Write what the code does: if
 * behaviour changes, change the words and raise `version`.
 */

const LOCATION_ANDROID = ["android.permission.ACCESS_FINE_LOCATION", "android.permission.ACCESS_COARSE_LOCATION"] as const;
const PUSH_ANDROID = ["android.permission.POST_NOTIFICATIONS"] as const;
const SETTINGS = "Your phone's Settings → Apps → Deligro → Permissions, or your browser's site settings.";
const APP_SETTINGS = "Your phone's Settings → Apps → this app → Permissions.";

const pushDisclosure = (d: Pick<Disclosure, "title" | "summary" | "why" | "alternative">, version = 1): Disclosure => ({
  version,
  ...d,
  collected: "A device token, linked to your Deligro account id, and the notifications we send you.",
  when: "From when you allow it until you turn it off or sign out.",
  sent: "Yes. The token and the text of each notification go through the notification service.",
  recipients: ["deligro", "onesignal"],
  stored: "With your account, and at the notification service.",
  kept: "Until you turn notifications off, sign out or close your account.",
  ifDenied: "Everything still works. You just won't be told when the app is closed.",
  revoke: "Your phone's Settings → Apps → Deligro → Notifications, or your browser's site settings.",
});

export const PERMISSIONS = [
  // ── Customer ──
  {
    id: "customer_location", role: "customer", capability: "location", feature: "Restaurants near you and your delivery pin",
    platforms: ["web", "android", "ios"], optional: true, sensitive: true, leavesDevice: true, android: LOCATION_ANDROID,
    disclosure: {
      version: 1,
      title: "Find restaurants near you",
      summary: "Allow Deligro to use your location to show nearby restaurants, check that we deliver to you and help you set your delivery address.",
      why: "It places the pin on your address, so the delivery partner finds your door. You can use approximate location if you prefer, and move the pin yourself.",
      collected: "Where your phone is at that moment.",
      when: "Only when you tap “Use my location”. Never in the background.",
      sent: "The point is sent to a map service to look up the address. Deligro keeps it only if you save the address or place an order.",
      recipients: ["deligro", "google_maps", "openstreetmap"],
      stored: "With the address you save or the order you place.",
      kept: "Saved addresses until you delete them. An order keeps its delivery address with the order record.",
      ifDenied: "Nothing is lost. You can still order.",
      alternative: "Type your address, or put the pin on the map yourself.",
      revoke: SETTINGS,
    },
  },
  {
    id: "customer_notifications", role: "customer", capability: "notifications", feature: "Order updates",
    platforms: ["web", "android", "ios"], optional: true, sensitive: false, leavesDevice: true, android: PUSH_ANDROID,
    disclosure: pushDisclosure({
      title: "Stay updated on your order",
      summary: "Receive updates when your order is confirmed, being prepared, picked up and arriving.",
      why: "So you don't have to keep the app open to know where your food is.",
      alternative: "Check your order's status inside Deligro at any time.",
    }),
  },
  {
    id: "customer_photos", role: "customer", capability: "file", feature: "Profile photo and grocery list photo",
    platforms: ["web"], optional: true, sensitive: false, leavesDevice: true, android: [],
    disclosure: {
      version: 1,
      title: "Choose a photo",
      summary: "Take or pick the photo you want to share with Deligro. We only receive the one you choose.",
      why: "To put a face on your profile, or to send a photo of your shopping list.",
      collected: "The photo you choose. Nothing else in your gallery is read.",
      when: "Only when you tap to add one.",
      sent: "A profile photo is uploaded to Deligro. A grocery list photo stays on your phone until you attach it in WhatsApp yourself.",
      recipients: ["deligro", "supabase"],
      stored: "A profile photo is kept with your account, at a web address that anyone who has the link can open.",
      kept: "Until you remove or replace it, or close your account.",
      ifDenied: "Your profile shows your initials.",
      alternative: "Pick an existing photo instead of using the camera, or write your list.",
      revoke: "Profile → your photo → Remove photo.",
    },
  },
  // ── Restaurant ──
  {
    id: "restaurant_location", role: "vendor", capability: "location", feature: "Your shop's map pin",
    platforms: ["web", "android", "ios"], optional: true, sensitive: true, leavesDevice: true, android: LOCATION_ANDROID,
    disclosure: {
      version: 1,
      title: "Pin your shop on the map",
      summary: "Use your phone's location once to put your shop's pin in the right place.",
      why: "Delivery partners are sent to this pin, and customers see how far you are.",
      collected: "Where your phone is at that moment.",
      when: "Only when you tap “Use my location”. Never in the background.",
      sent: "Yes, when you save. The pin becomes part of your shop's public profile.",
      recipients: ["deligro", "rider", "customer", "supabase"],
      stored: "With your shop's profile.",
      kept: "While your shop is on Deligro, or until you move the pin.",
      ifDenied: "Your shop keeps the pin it has now.",
      alternative: "Ask Deligro support to set the pin for you.",
      revoke: APP_SETTINGS,
    },
  },
  {
    id: "restaurant_camera", role: "vendor", capability: "camera", feature: "Menu and shop photos",
    platforms: ["web", "android", "ios"], optional: true, sensitive: false, leavesDevice: true, android: [],
    disclosure: {
      version: 1,
      title: "Manage your restaurant menu",
      summary: "Use your camera or pick a photo to add food and shop pictures.",
      why: "Dishes with a photo are easier for customers to choose.",
      collected: "Only the photo you take or pick.",
      when: "Only when you tap to add one.",
      sent: "Yes, when you upload it. Menu and shop photos are public.",
      recipients: ["deligro", "customer", "supabase"],
      stored: "With your menu.",
      kept: "Until you replace or remove it.",
      ifDenied: "The dish is listed without a photo.",
      alternative: "Pick a photo you already have.",
      revoke: "Remove the photo from the dish or shop screen.",
    },
  },
  {
    id: "restaurant_documents", role: "vendor", capability: "file", feature: "Support attachments and menu sheets",
    platforms: ["web", "android", "ios"], optional: true, sensitive: true, leavesDevice: true, android: [],
    disclosure: {
      version: 1,
      title: "Choose a photo or document",
      summary: "Select the files you want to share with Deligro. We only receive the ones you choose.",
      why: "To send proof with a support request, or to update your menu from a sheet.",
      collected: "Only the files you choose.",
      when: "Only when you tap to add one.",
      sent: "Yes, when you send it.",
      recipients: ["deligro", "deligro_staff", "supabase"],
      stored: "In private storage that customers and other shops cannot open.",
      kept: "With the support request it belongs to.",
      ifDenied: "You can still describe the problem in words.",
      alternative: "Type the details instead.",
      revoke: "Ask Deligro support to remove a file you sent.",
    },
  },
  {
    id: "order_notifications", role: "vendor", capability: "notifications", feature: "New orders",
    platforms: ["web", "android", "ios"], optional: true, sensitive: false, leavesDevice: true, android: PUSH_ANDROID,
    disclosure: pushDisclosure({
      title: "Never miss an order",
      summary: "Receive notifications about new orders, cancellations and important restaurant updates.",
      why: "A new order needs an answer within minutes, even when the app is closed.",
      alternative: "Keep the Orders screen open. It refreshes by itself.",
    }),
  },
  {
    id: "restaurant_ring", role: "vendor", capability: "ring", feature: "New order ring",
    platforms: ["android"], optional: true, sensitive: false, leavesDevice: false,
    android: [
      "android.permission.FOREGROUND_SERVICE", "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
      "android.permission.USE_FULL_SCREEN_INTENT", "android.permission.VIBRATE", "android.permission.WAKE_LOCK",
      "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
    ],
    disclosure: {
      version: 1,
      title: "Let new orders ring",
      summary: "Allow the app to ring and show a new order when your phone is locked.",
      why: "Battery saving can silence the ring, and an order nobody hears is an order lost.",
      collected: "Nothing. This only lets the app make a sound and wake the screen.",
      when: "When a new order arrives.",
      sent: "No.",
      recipients: [],
      stored: "Nothing is stored.",
      kept: "Nothing is kept.",
      ifDenied: "Orders still arrive as normal notifications.",
      alternative: "Keep the Orders screen open.",
      revoke: "Your phone's Settings → Apps → Deligro Partner → Battery and Notifications.",
    },
  },
  // ── Delivery partner ──
  {
    id: "rider_location_foreground", role: "rider", capability: "location", feature: "Offers near you and live tracking",
    platforms: ["web", "android", "ios"], optional: false, sensitive: true, leavesDevice: true,
    android: [...LOCATION_ANDROID, "android.permission.FOREGROUND_SERVICE", "android.permission.FOREGROUND_SERVICE_LOCATION", "android.permission.WAKE_LOCK"],
    disclosure: {
      version: 3,
      title: "Enable delivery location",
      summary: "Deligro uses your location while you are online to offer you orders nearby, and while you are on a delivery so the customer can follow it and the shop knows when you arrive.",
      why: "Orders go to the delivery partner who is closest, and customers want to know when to come to the door. Within 100 metres of the shop you are marked as arrived, so you don't have to tap.",
      collected: "Your phone's precise position: about every 30 seconds while online, and every 10 seconds on a delivery.",
      when: "It starts when you go online, also with the screen locked, and a notification shows all the time it is on. Opening the app puts you online by itself unless you switched off since 4 am. If you go offline during a delivery it carries on until that delivery ends. When you are offline with no delivery, nothing is read, except once if you send an SOS or a safety report.",
      sent: "Yes. Deligro staff see it while you are online. The customer sees it only while you are carrying or collecting their order. The shop is told when you arrive, not where you are. The route line is worked out by a routing service that is not told who you are.",
      recipients: ["deligro", "deligro_staff", "customer", "osrm", "supabase"],
      stored: "Only your latest position is kept, and each new one replaces it. A position is also noted at delivery steps such as picked up and delivered.",
      kept: "Your latest position is erased when you go offline and when a delivery ends. Positions noted at delivery steps are erased after the time shown under “How long we keep things”.",
      ifDenied: "You can sign in and see your history, but you can't go online for orders.",
      alternative: "None for live orders. Deligro cannot match you to a nearby order without it.",
      revoke: "Switch off on Home, sign out, or use your phone's Settings → Apps → Deligro Rider → Permissions.",
    },
  },
  {
    id: "delivery_camera", role: "rider", capability: "camera", feature: "Delivery photo",
    platforms: ["web", "android", "ios"], optional: false, sensitive: true, leavesDevice: true, android: [],
    disclosure: {
      version: 1,
      title: "Confirm delivery with a photo",
      summary: "Use your camera to capture delivery proof when a delivery requires a photo. The picture is linked to that order.",
      why: "It settles questions about whether and where an order was left.",
      collected: "The photo you take. Photograph the package, not people.",
      when: "Only when you tap to take one.",
      sent: "Yes, when you confirm it.",
      recipients: ["deligro", "deligro_staff", "customer", "supabase"],
      stored: "In private storage. Only that order's customer and Deligro staff can open it.",
      kept: "90 days after the delivery, or until an open complaint about it is closed.",
      ifDenied: "A delivery that needs a photo can't be completed without one. Contact Deligro support.",
      alternative: "Give the customer's delivery code where the order asks for it.",
      revoke: APP_SETTINGS,
    },
  },
  {
    id: "rider_documents", role: "rider", capability: "file", feature: "Identity documents, receipts and profile photo",
    platforms: ["android", "ios"], optional: true, sensitive: true, leavesDevice: true, android: [],
    disclosure: {
      version: 1,
      title: "Choose a photo or document",
      summary: "Select the documents you want to share with Deligro. We only receive the files you choose.",
      why: "To check your licence and identity, and to record cash you handed over.",
      collected: "Only the files you choose. Deligro keeps just the last four digits of an Aadhaar number.",
      when: "Only when you tap to add one.",
      sent: "Yes, when you submit it.",
      recipients: ["deligro", "deligro_staff", "supabase"],
      stored: "In private storage. Each time staff open a document it is recorded.",
      kept: "While you ride for Deligro.",
      ifDenied: "You can still use the app. Verification waits until the document is in.",
      alternative: "Give the document to your manager.",
      revoke: "Ask Deligro support to remove it.",
    },
  },
  {
    id: "rider_notifications", role: "rider", capability: "notifications", feature: "Delivery alerts",
    platforms: ["web", "android", "ios"], optional: true, sensitive: false, leavesDevice: true, android: PUSH_ANDROID,
    disclosure: pushDisclosure({
      title: "Get delivery updates",
      summary: "Receive new delivery assignments, order updates and important delivery alerts.",
      why: "Offers last only a few minutes, and the location notice needs it too.",
      alternative: "Keep the Orders screen open while you are online.",
    }),
  },
  {
    id: "rider_ring", role: "rider", capability: "ring", feature: "New offer ring",
    platforms: ["android"], optional: true, sensitive: false, leavesDevice: false,
    android: [
      "android.permission.FOREGROUND_SERVICE", "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
      "android.permission.USE_FULL_SCREEN_INTENT", "android.permission.VIBRATE", "android.permission.WAKE_LOCK",
      "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
    ],
    disclosure: {
      version: 1,
      title: "Let new offers ring",
      summary: "Allow the app to ring and show an offer when your phone is locked.",
      why: "An offer lasts only a few minutes.",
      collected: "Nothing. This only lets the app make a sound and wake the screen.",
      when: "When an offer arrives.",
      sent: "No.",
      recipients: [],
      stored: "Nothing is stored.",
      kept: "Nothing is kept.",
      ifDenied: "Offers still arrive as normal notifications.",
      alternative: "Keep the Orders screen open while you are online.",
      revoke: "Your phone's Settings → Apps → Deligro Rider → Battery and Notifications.",
    },
  },
  // ── Manager ──
  {
    id: "manager_location", role: "manager", capability: "location", feature: "Pinning a new shop",
    platforms: ["web", "android"], optional: true, sensitive: true, leavesDevice: true, android: LOCATION_ANDROID,
    disclosure: {
      version: 1,
      title: "Pin the shop you are adding",
      summary: "Use your phone's location once to put a new shop's pin in the right place.",
      why: "Delivery partners are sent to this pin.",
      collected: "Where your phone is at that moment.",
      when: "Only when you tap “Use my location”. Never in the background.",
      sent: "Yes, as the shop's pin. It is not saved as your location.",
      recipients: ["deligro", "supabase"],
      stored: "With the shop's profile.",
      kept: "While the shop is on Deligro.",
      ifDenied: "You can still add the shop.",
      alternative: "Tap the map to set the pin.",
      revoke: APP_SETTINGS,
    },
  },
  {
    id: "manager_files", role: "manager", capability: "file", feature: "Shop documents and dish photos",
    platforms: ["android"], optional: true, sensitive: true, leavesDevice: true, android: [],
    disclosure: {
      version: 1,
      title: "Choose a photo or document",
      summary: "Take or select the shop files you want to upload. Only the ones you choose are sent.",
      why: "To keep a shop's papers on file and its menu up to date.",
      collected: "Only the files you choose.",
      when: "Only when you tap to add one.",
      sent: "Yes, when you upload it.",
      recipients: ["deligro", "deligro_staff", "supabase"],
      stored: "Documents in private storage. Dish photos are public.",
      kept: "While the shop is on Deligro.",
      ifDenied: "The shop is saved without the file.",
      alternative: "Upload it later from the admin panel.",
      revoke: "Remove the file from the shop's page.",
    },
  },
  {
    id: "manager_notifications", role: "manager", capability: "notifications", feature: "Operations alerts",
    platforms: ["android"], optional: true, sensitive: false, leavesDevice: true, android: PUSH_ANDROID,
    disclosure: pushDisclosure({
      title: "Hear about problems in time",
      summary: "Receive alerts about late orders, safety calls and requests waiting for you.",
      why: "Some of them need someone within minutes.",
      alternative: "Check Alerts and Inbox in the app.",
    }),
  },
  {
    id: "manager_ring", role: "manager", capability: "ring", feature: "Urgent alert ring",
    platforms: ["android"], optional: true, sensitive: false, leavesDevice: false,
    android: [
      "android.permission.FOREGROUND_SERVICE", "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
      "android.permission.USE_FULL_SCREEN_INTENT", "android.permission.VIBRATE", "android.permission.WAKE_LOCK",
      "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
    ],
    disclosure: {
      version: 1,
      title: "Let urgent alerts ring",
      summary: "Allow the app to ring for a new order, a rider who needs a decision or an SOS, also when your phone is locked.",
      why: "Battery saving can silence the ring, and someone is waiting on your answer.",
      collected: "Nothing. This only lets the app make a sound and wake the screen.",
      when: "When an order comes in, a rider asks for a decision, or a rider sends an SOS.",
      sent: "No.",
      recipients: [],
      stored: "Nothing is stored.",
      kept: "Nothing is kept.",
      ifDenied: "These alerts still arrive as normal notifications.",
      alternative: "Keep the app open and check Alerts.",
      revoke: "Your phone's Settings → Apps → Deligro Manager → Battery and Notifications.",
    },
  },
] as const satisfies readonly PermissionDefinition[];

export type PermissionId = (typeof PERMISSIONS)[number]["id"];

/** Asked for by nothing, on purpose. Adding a feature that needs one starts here. */
export const NOT_REQUESTED: readonly { id: string; label: string; android: readonly string[]; why: string }[] = [
  { id: "microphone", label: "Microphone", android: ["android.permission.RECORD_AUDIO"], why: "No Deligro feature records sound." },
  { id: "rider_location_background", label: "Location all the time", android: ["android.permission.ACCESS_BACKGROUND_LOCATION"], why: "Sharing starts while the app is open and continues in a visible foreground service, so “allow all the time” is not needed." },
  { id: "storage", label: "All your photos and files", android: ["android.permission.READ_EXTERNAL_STORAGE", "android.permission.WRITE_EXTERNAL_STORAGE", "android.permission.MANAGE_EXTERNAL_STORAGE", "android.permission.READ_MEDIA_IMAGES", "android.permission.READ_MEDIA_VIDEO"], why: "The phone's own photo and file pickers hand over only what is chosen." },
  { id: "camera_direct", label: "Direct use of the camera", android: ["android.permission.CAMERA"], why: "The phone's camera app takes the picture." },
  { id: "sms_calls", label: "Messages, calls and contacts", android: ["android.permission.READ_SMS", "android.permission.RECEIVE_SMS", "android.permission.READ_CALL_LOG", "android.permission.READ_CONTACTS"], why: "Codes are typed by hand and calls open in the dialler." },
  { id: "installed_apps", label: "Your other apps", android: ["android.permission.QUERY_ALL_PACKAGES"], why: "Deligro does not look at other apps." },
  { id: "advertising_id", label: "Advertising ID", android: ["com.google.android.gms.permission.AD_ID", "android.permission.ACCESS_ADSERVICES_AD_ID"], why: "Deligro has no advertising SDK." },
];

const BY_ID: ReadonlyMap<string, PermissionDefinition> = new Map(PERMISSIONS.map((p) => [p.id, p as PermissionDefinition]));

export function isPermissionId(v: unknown): v is PermissionId {
  return typeof v === "string" && BY_ID.has(v);
}

export function permission(id: PermissionId): PermissionDefinition {
  return BY_ID.get(id)!;
}

export function permissionsFor(role: PrivacyRole): PermissionDefinition[] {
  // The admin console uses the manager's tools (pinning a shop, documents, alerts).
  const wanted = role === "admin" ? "manager" : role;
  return PERMISSIONS.filter((p) => p.role === wanted) as PermissionDefinition[];
}

/** What is wrong with a definition; empty when it may be shown. Types stop a missing field, this stops an empty one. */
export function disclosureProblems(p: PermissionDefinition): string[] {
  const out: string[] = [];
  const d = p.disclosure;
  for (const key of ["title", "summary", "why", "collected", "when", "sent", "stored", "kept", "ifDenied", "alternative", "revoke"] as const) {
    if (!d[key]?.trim()) out.push(`${p.id}: ${key} is empty`);
  }
  if (!Number.isInteger(d.version) || d.version < 1) out.push(`${p.id}: version must be 1 or more`);
  if (p.leavesDevice && d.recipients.length === 0) out.push(`${p.id}: leaves the phone but names nobody who receives it`);
  if (!p.leavesDevice && d.recipients.length > 0) out.push(`${p.id}: names receivers but says nothing leaves the phone`);
  if (/allow to continue|you must|or else/i.test(`${d.title} ${d.summary}`)) out.push(`${p.id}: pushy wording`);
  return out;
}
