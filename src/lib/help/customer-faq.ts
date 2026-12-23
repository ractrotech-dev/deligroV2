import type { PlatformSettings } from "@/types";
import { OTP_LIMITS } from "@/lib/auth/otp-limits";
import { TIP_OPTIONS } from "@/lib/pricing";

/**
 * The customer help library: every answer Deligro gives a customer, written
 * once, from docs/RULE-BOOK.md and the live settings.
 *
 * Before this there were two FAQs — three answers under Profile → Help and four
 * on /welcome — and the /welcome one promised "Pay online" while the rule book
 * says cash only. Now /welcome, /help (public) and /profile/help all read from
 * here, and every number (fee, radius, cancel window, code limits, rating
 * window) comes from the setting or constant the app itself enforces, so an
 * admin change can't leave an answer behind.
 *
 * Pure and client-safe: the pages pass in settings and whether online payment
 * is really available (`onlinePaymentsEnabled()`, switch AND keys).
 * `scripts/qa/customer-faq.ts` holds it to the rule book.
 */

export type FaqTopic = "start" | "pay" | "order" | "wallet" | "app" | "join";

export type FaqEntry = {
  id: string;
  topic: FaqTopic;
  q: string;
  a: string;
};

export type FaqContext = {
  settings: Pick<
    PlatformSettings,
    | "deliveryFee"
    | "taxRate"
    | "freeDeliveryThreshold"
    | "minOrder"
    | "featureGrocery"
    | "featureCashPayment"
    | "cashLimitPerOrder"
    | "featureWallet"
    | "deliveryRadiusKm"
    | "reviewWindowDays"
    | "customerCancelSeconds"
    | "customerApkUrl"
  >;
  /** `onlinePaymentsEnabled()`: the admin switch AND the gateway keys. */
  onlinePayments: boolean;
  /** The "Rider tips" switch (Admin → App features). Left out = no tip answer. */
  tips?: boolean;
};

export const FAQ_TOPICS: { id: FaqTopic; title: string }[] = [
  { id: "start", title: "Getting started" },
  { id: "pay", title: "Paying" },
  { id: "order", title: "Your order" },
  { id: "wallet", title: "Wallet" },
  { id: "app", title: "The app" },
  { id: "join", title: "Shops and riders" },
];

const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const percent = (rate: number) => `${Math.round(rate * 1000) / 10}%`;

export function customerFaq({ settings: s, onlinePayments, tips = false }: FaqContext): FaqEntry[] {
  const out: FaqEntry[] = [];
  const add = (e: FaqEntry | false) => {
    if (e) out.push(e);
  };
  const cancelSeconds = Math.max(0, Math.round(s.customerCancelSeconds));
  const cashOn = s.featureCashPayment;

  // ---- Getting started ----
  add({
    id: "area",
    topic: "start",
    q: "Where does Deligro deliver?",
    a:
      s.deliveryRadiusKm > 0
        ? `Within ${s.deliveryRadiusKm} km of Bemetara town. At checkout you drop a pin on the map, and the app tells you straight away if it is in range.`
        : "In and around Bemetara. At checkout you drop a pin on the map for your address.",
  });
  add({
    id: "what",
    topic: "start",
    q: "What can I order?",
    a: s.featureGrocery
      ? "Food from local kitchens, and groceries and dairy from local shops."
      : "Food from local kitchens.",
  });
  add({
    id: "account",
    topic: "start",
    q: "Do I need an account?",
    a: "You can look around as a guest. To order, sign in with your Indian mobile number and a 6-digit code we send by SMS.",
  });
  add({
    id: "code",
    topic: "start",
    q: "I didn't get the code.",
    a: `Wait ${OTP_LIMITS.cooldownMs / 1000} seconds and ask again. One number can ask ${OTP_LIMITS.perHour} times an hour and ${OTP_LIMITS.perDay} times a day; the sign-in screen tells you when you can try next. A code works for 5 minutes.`,
  });

  // ---- Paying ----
  add({
    id: "pay",
    topic: "pay",
    q: "How do I pay?",
    a:
      onlinePayments && cashOn
        ? "Cash to the rider when the order arrives, or online by UPI, card or netbanking at checkout."
        : onlinePayments
          ? "Online by UPI, card or netbanking at checkout."
          : "Cash to the rider when your order arrives. Online payment isn't available yet.",
  });
  add(
    cashOn &&
      onlinePayments && {
        id: "cash-limit",
        topic: "pay",
        q: "Is there a limit on cash orders?",
        a:
          s.cashLimitPerOrder > 0
            ? `Orders above ${rupees(s.cashLimitPerOrder)} are paid online. Some shops set a lower limit; checkout tells you.`
            : "Some shops set one. Above it the order is paid online; checkout tells you.",
      },
  );
  add({
    id: "delivery-fee",
    topic: "pay",
    q: "What does delivery cost?",
    a:
      s.deliveryFee <= 0
        ? "Delivery is free."
        : s.freeDeliveryThreshold > 0
          ? `${rupees(s.deliveryFee)} an order, and free on orders of ${rupees(s.freeDeliveryThreshold)} or more.`
          : `${rupees(s.deliveryFee)} an order. Checkout shows it before you place the order.`,
  });
  add(
    s.minOrder > 0 && {
      id: "min-order",
      topic: "pay",
      q: "Is there a minimum order?",
      a: `Yes, ${rupees(s.minOrder)} of items.`,
    },
  );
  add(
    s.taxRate > 0 && {
      id: "tax",
      topic: "pay",
      q: "Why is there tax on my bill?",
      a: `${percent(s.taxRate)} GST on the price of the items after any discount, which goes to the government. It is shown on the bill before you order.`,
    },
  );
  add(tips && {
    id: "tip",
    topic: "pay",
    q: "Can I tip the rider?",
    a: `Yes, at checkout (${TIP_OPTIONS.filter((n) => n > 0).map(rupees).join(", ")}), or no tip. The tip is your rider's.`,
  });
  add({
    id: "promo",
    topic: "pay",
    q: "How do I use a promo code?",
    a: "Enter it at checkout. Each code has its own minimum order and end date.",
  });

  // ---- Your order ----
  add({
    id: "track",
    topic: "order",
    q: "Where is my order?",
    a: "Open Orders and tap the order to follow each step live, from the kitchen to your door.",
  });
  add({
    id: "cancel",
    topic: "order",
    q: "Can I cancel?",
    a:
      cancelSeconds > 0
        ? `Yes, within ${cancelSeconds} seconds of placing the order, from the order screen while the countdown shows. After that the order is made and delivered.`
        : "No. Once placed, the order is made and delivered.",
  });
  add({
    id: "refund",
    topic: "order",
    q: "Can I get a refund?",
    a: "No, Deligro does not give refunds. If something was wrong with your order, tell support and we will record it with the shop.",
  });
  add({
    id: "cant-make",
    topic: "order",
    q: "What if the shop can't make my order?",
    a: "If the shop says no, is closed, or no rider is free, someone from our team contacts you and sorts it out.",
  });
  add({
    id: "rate",
    topic: "order",
    q: "How do I rate my order?",
    a: `From the order in Orders, within ${s.reviewWindowDays} days of delivery. You can rate the food and the rider.`,
  });

  // ---- Wallet ----
  if (s.featureWallet) {
    add({
      id: "change",
      topic: "wallet",
      q: "The rider had no change.",
      a: "The rider can put the change in your Deligro wallet as points. Your app shows a code; tell it to the rider, who types it in. No code, no points.",
    });
    add({
      id: "points",
      topic: "wallet",
      q: "How do wallet points work?",
      a: "1 point = ₹1. Use them at checkout for part of an order or all of it. They never expire and can't be taken out as cash. If an order paid with points is cancelled, the points come back.",
    });
  }

  // ---- The app ----
  add({
    id: "app",
    topic: "app",
    q: "Is there an app?",
    a: s.customerApkUrl
      ? "On Android, download it from the link on this page. On iPhone, open this website in Safari and choose Share → Add to Home Screen."
      : "Open this website on your phone and add it to your home screen: it works like an app.",
  });
  add({
    id: "updates",
    topic: "app",
    q: "How do I get order updates?",
    a: "Turn on notifications in Profile → Notifications. We send one when the shop accepts, when the rider picks up and when it arrives.",
  });

  // ---- Shops and riders ----
  add({
    id: "shop-join",
    topic: "join",
    q: "How do I put my shop on Deligro?",
    a: "Contact us. Our team adds shops and sets them up with you; there is no self sign-up.",
  });
  add({
    id: "rider-join",
    topic: "join",
    q: "How do I become a rider?",
    a: "Contact us. Deligro riders are on a monthly salary.",
  });

  return out;
}

/** The short list on /welcome, in this order. */
export const WELCOME_FAQ_IDS = ["account", "area", "pay", "delivery-fee", "cancel", "track"] as const;

export function pickFaq(all: FaqEntry[], ids: readonly string[]): FaqEntry[] {
  const byId = new Map(all.map((e) => [e.id, e]));
  return ids.map((id) => byId.get(id)).filter((e): e is FaqEntry => !!e);
}
