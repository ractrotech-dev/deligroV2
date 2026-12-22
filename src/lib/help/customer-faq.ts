import type { PlatformSettings } from "@/types";
import type { Bi } from "@/lib/i18n/lang";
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
  q: Bi;
  a: Bi;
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

export const FAQ_TOPICS: { id: FaqTopic; title: Bi }[] = [
  { id: "start", title: { en: "Getting started", hi: "शुरुआत" } },
  { id: "pay", title: { en: "Paying", hi: "पेमेंट" } },
  { id: "order", title: { en: "Your order", hi: "आपका ऑर्डर" } },
  { id: "wallet", title: { en: "Wallet", hi: "वॉलेट" } },
  { id: "app", title: { en: "The app", hi: "ऐप" } },
  { id: "join", title: { en: "Shops and riders", hi: "दुकानें और राइडर" } },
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
    q: { en: "Where does Deligro deliver?", hi: "Deligro कहाँ डिलीवर करता है?" },
    a:
      s.deliveryRadiusKm > 0
        ? {
            en: `Within ${s.deliveryRadiusKm} km of Bemetara town. At checkout you drop a pin on the map, and the app tells you straight away if it is in range.`,
            hi: `बेमेतरा शहर से ${s.deliveryRadiusKm} किमी के अंदर। ऑर्डर करते समय नक्शे पर पिन लगाएं, ऐप तुरंत बता देगा कि पता दायरे में है या नहीं।`,
          }
        : {
            en: "In and around Bemetara. At checkout you drop a pin on the map for your address.",
            hi: "बेमेतरा और आसपास। ऑर्डर करते समय नक्शे पर अपने पते का पिन लगाएं।",
          },
  });
  add({
    id: "what",
    topic: "start",
    q: { en: "What can I order?", hi: "मैं क्या ऑर्डर कर सकता हूँ?" },
    a: s.featureGrocery
      ? {
          en: "Food from local kitchens, and groceries and dairy from local shops.",
          hi: "लोकल रसोई से खाना, और लोकल दुकानों से किराना और डेयरी।",
        }
      : { en: "Food from local kitchens.", hi: "लोकल रसोई से खाना।" },
  });
  add({
    id: "account",
    topic: "start",
    q: { en: "Do I need an account?", hi: "क्या अकाउंट चाहिए?" },
    a: {
      en: "You can look around as a guest. To order, sign in with your Indian mobile number and a 6-digit code we send by SMS.",
      hi: "आप गेस्ट की तरह देख सकते हैं। ऑर्डर के लिए अपने भारतीय मोबाइल नंबर और SMS से आए 6 अंकों के कोड से लॉग इन करें।",
    },
  });
  add({
    id: "code",
    topic: "start",
    q: { en: "I didn't get the code.", hi: "मुझे कोड नहीं मिला।" },
    a: {
      en: `Wait ${OTP_LIMITS.cooldownMs / 1000} seconds and ask again. One number can ask ${OTP_LIMITS.perHour} times an hour and ${OTP_LIMITS.perDay} times a day; the sign-in screen tells you when you can try next. A code works for 5 minutes.`,
      hi: `${OTP_LIMITS.cooldownMs / 1000} सेकंड रुककर दोबारा मांगें। एक नंबर पर घंटे में ${OTP_LIMITS.perHour} बार और दिन में ${OTP_LIMITS.perDay} बार कोड मांगा जा सकता है; लॉग इन स्क्रीन बता देगी कि अगली बार कब। कोड 5 मिनट तक चलता है।`,
    },
  });

  // ---- Paying ----
  add({
    id: "pay",
    topic: "pay",
    q: { en: "How do I pay?", hi: "पेमेंट कैसे करें?" },
    a:
      onlinePayments && cashOn
        ? {
            en: "Cash to the rider when the order arrives, or online by UPI, card or netbanking at checkout.",
            hi: "ऑर्डर आने पर राइडर को नकद, या ऑर्डर करते समय UPI, कार्ड या नेटबैंकिंग से ऑनलाइन।",
          }
        : onlinePayments
          ? {
              en: "Online by UPI, card or netbanking at checkout.",
              hi: "ऑर्डर करते समय UPI, कार्ड या नेटबैंकिंग से ऑनलाइन।",
            }
          : {
              en: "Cash to the rider when your order arrives. Online payment isn't available yet.",
              hi: "ऑर्डर आने पर राइडर को नकद। ऑनलाइन पेमेंट अभी उपलब्ध नहीं है।",
            },
  });
  add(
    cashOn &&
      onlinePayments && {
        id: "cash-limit",
        topic: "pay",
        q: { en: "Is there a limit on cash orders?", hi: "क्या नकद ऑर्डर की कोई सीमा है?" },
        a:
          s.cashLimitPerOrder > 0
            ? {
                en: `Orders above ${rupees(s.cashLimitPerOrder)} are paid online. Some shops set a lower limit; checkout tells you.`,
                hi: `${rupees(s.cashLimitPerOrder)} से ऊपर के ऑर्डर ऑनलाइन ही चुकाए जाते हैं। कुछ दुकानों की सीमा कम होती है; ऑर्डर करते समय बता दिया जाएगा।`,
              }
            : {
                en: "Some shops set one. Above it the order is paid online; checkout tells you.",
                hi: "कुछ दुकानें सीमा रखती हैं। उससे ऊपर ऑर्डर ऑनलाइन चुकाया जाता है; ऑर्डर करते समय बता दिया जाएगा।",
              },
      },
  );
  add({
    id: "delivery-fee",
    topic: "pay",
    q: { en: "What does delivery cost?", hi: "डिलीवरी का कितना लगता है?" },
    a:
      s.deliveryFee <= 0
        ? { en: "Delivery is free.", hi: "डिलीवरी मुफ़्त है।" }
        : s.freeDeliveryThreshold > 0
          ? {
              en: `${rupees(s.deliveryFee)} an order, and free on orders of ${rupees(s.freeDeliveryThreshold)} or more.`,
              hi: `हर ऑर्डर पर ${rupees(s.deliveryFee)}, और ${rupees(s.freeDeliveryThreshold)} या उससे ज़्यादा के ऑर्डर पर मुफ़्त।`,
            }
          : {
              en: `${rupees(s.deliveryFee)} an order. Checkout shows it before you place the order.`,
              hi: `हर ऑर्डर पर ${rupees(s.deliveryFee)}। ऑर्डर देने से पहले बिल में दिख जाता है।`,
            },
  });
  add(
    s.minOrder > 0 && {
      id: "min-order",
      topic: "pay",
      q: { en: "Is there a minimum order?", hi: "क्या कम से कम ऑर्डर की कोई रकम है?" },
      a: {
        en: `Yes, ${rupees(s.minOrder)} of items.`,
        hi: `हाँ, ${rupees(s.minOrder)} का सामान।`,
      },
    },
  );
  add(
    s.taxRate > 0 && {
      id: "tax",
      topic: "pay",
      q: { en: "Why is there tax on my bill?", hi: "मेरे बिल पर टैक्स क्यों है?" },
      a: {
        en: `${percent(s.taxRate)} GST on the price of the items, which goes to the government. It is shown on the bill before you order.`,
        hi: `सामान की कीमत पर ${percent(s.taxRate)} GST, जो सरकार को जाता है। ऑर्डर से पहले बिल में दिख जाता है।`,
      },
    },
  );
  add(tips && {
    id: "tip",
    topic: "pay",
    q: { en: "Can I tip the rider?", hi: "क्या मैं राइडर को टिप दे सकता हूँ?" },
    a: {
      en: `Yes, at checkout (${TIP_OPTIONS.filter((n) => n > 0).map(rupees).join(", ")}), or no tip. The tip is your rider's.`,
      hi: `हाँ, ऑर्डर करते समय (${TIP_OPTIONS.filter((n) => n > 0).map(rupees).join(", ")}), या बिना टिप। टिप आपके राइडर की होती है।`,
    },
  });
  add({
    id: "promo",
    topic: "pay",
    q: { en: "How do I use a promo code?", hi: "प्रोमो कोड कैसे लगाएं?" },
    a: {
      en: "Enter it at checkout. Each code has its own minimum order and end date.",
      hi: "ऑर्डर करते समय डालें। हर कोड का अपना कम से कम ऑर्डर और आख़िरी तारीख होती है।",
    },
  });

  // ---- Your order ----
  add({
    id: "track",
    topic: "order",
    q: { en: "Where is my order?", hi: "मेरा ऑर्डर कहाँ है?" },
    a: {
      en: "Open Orders and tap the order to follow each step live, from the kitchen to your door.",
      hi: "ऑर्डर पेज खोलें और ऑर्डर पर दबाएं: रसोई से आपके दरवाज़े तक हर कदम लाइव देखें।",
    },
  });
  add({
    id: "cancel",
    topic: "order",
    q: { en: "Can I cancel?", hi: "क्या मैं ऑर्डर रद्द कर सकता हूँ?" },
    a:
      cancelSeconds > 0
        ? {
            en: `Yes, within ${cancelSeconds} seconds of placing the order, from the order screen while the countdown shows. After that the order is made and delivered.`,
            hi: `हाँ, ऑर्डर देने के ${cancelSeconds} सेकंड के अंदर, ऑर्डर पेज से जब तक काउंटडाउन दिख रहा है। उसके बाद ऑर्डर बनाकर डिलीवर किया जाता है।`,
          }
        : {
            en: "No. Once placed, the order is made and delivered.",
            hi: "नहीं। ऑर्डर देने के बाद उसे बनाकर डिलीवर किया जाता है।",
          },
  });
  add({
    id: "refund",
    topic: "order",
    q: { en: "Can I get a refund?", hi: "क्या पैसा वापस मिल सकता है?" },
    a: {
      en: "No, Deligro does not give refunds. If something was wrong with your order, tell support and we will record it with the shop.",
      hi: "नहीं, Deligro पैसा वापस नहीं करता। अगर ऑर्डर में कुछ गलत था तो सहायता को बताएं, हम उसे दुकान के रिकॉर्ड में दर्ज करेंगे।",
    },
  });
  add({
    id: "cant-make",
    topic: "order",
    q: { en: "What if the shop can't make my order?", hi: "अगर दुकान ऑर्डर न बना पाए तो?" },
    a: {
      en: "If the shop says no, is closed, or no rider is free, someone from our team contacts you and sorts it out.",
      hi: "अगर दुकान मना करे, बंद हो, या कोई राइडर खाली न हो, तो हमारी टीम का कोई आपसे संपर्क करके हल निकालेगा।",
    },
  });
  add({
    id: "rate",
    topic: "order",
    q: { en: "How do I rate my order?", hi: "ऑर्डर को रेटिंग कैसे दें?" },
    a: {
      en: `From the order in Orders, within ${s.reviewWindowDays} days of delivery. You can rate the food and the rider.`,
      hi: `ऑर्डर पेज में उस ऑर्डर से, डिलीवरी के ${s.reviewWindowDays} दिन के अंदर। खाने और राइडर दोनों को रेटिंग दे सकते हैं।`,
    },
  });

  // ---- Wallet ----
  if (s.featureWallet) {
    add({
      id: "change",
      topic: "wallet",
      q: { en: "The rider had no change.", hi: "राइडर के पास छुट्टे नहीं थे।" },
      a: {
        en: "The rider can put the change in your Deligro wallet as points. Your app shows a code; tell it to the rider, who types it in. No code, no points.",
        hi: "राइडर छुट्टे पैसे आपके Deligro वॉलेट में पॉइंट के रूप में डाल सकता है। आपके ऐप में एक कोड दिखेगा; राइडर को बताएं, वह उसे डालेगा। बिना कोड पॉइंट नहीं जुड़ते।",
      },
    });
    add({
      id: "points",
      topic: "wallet",
      q: { en: "How do wallet points work?", hi: "वॉलेट पॉइंट कैसे काम करते हैं?" },
      a: {
        en: "1 point = ₹1. Use them at checkout for part of an order or all of it. They never expire and can't be taken out as cash. If an order paid with points is cancelled, the points come back.",
        hi: "1 पॉइंट = ₹1। ऑर्डर करते समय पूरे या कुछ हिस्से के लिए इस्तेमाल करें। ये कभी ख़त्म नहीं होते और नकद नहीं निकाले जा सकते। पॉइंट से चुकाया ऑर्डर रद्द हो तो पॉइंट वापस आ जाते हैं।",
      },
    });
  }

  // ---- The app ----
  add({
    id: "app",
    topic: "app",
    q: { en: "Is there an app?", hi: "क्या कोई ऐप है?" },
    a: s.customerApkUrl
      ? {
          en: "On Android, download it from the link on this page. On iPhone, open this website in Safari and choose Share → Add to Home Screen.",
          hi: "Android पर इस पेज के लिंक से डाउनलोड करें। iPhone पर यह वेबसाइट Safari में खोलें और Share → Add to Home Screen चुनें।",
        }
      : {
          en: "Open this website on your phone and add it to your home screen: it works like an app.",
          hi: "यह वेबसाइट फ़ोन पर खोलें और होम स्क्रीन पर जोड़ें: यह ऐप की तरह चलती है।",
        },
  });
  add({
    id: "updates",
    topic: "app",
    q: { en: "How do I get order updates?", hi: "ऑर्डर की जानकारी कैसे मिले?" },
    a: {
      en: "Turn on notifications in Profile → Notifications. We send one when the shop accepts, when the rider picks up and when it arrives.",
      hi: "प्रोफ़ाइल → नोटिफ़िकेशन में चालू करें। दुकान के मानने, राइडर के उठाने और पहुँचने पर हम सूचना भेजते हैं।",
    },
  });

  // ---- Shops and riders ----
  add({
    id: "shop-join",
    topic: "join",
    q: { en: "How do I put my shop on Deligro?", hi: "अपनी दुकान Deligro पर कैसे लाएं?" },
    a: {
      en: "Contact us. Our team adds shops and sets them up with you; there is no self sign-up.",
      hi: "हमसे संपर्क करें। हमारी टीम दुकान जोड़ती है और आपके साथ सेट करती है; ख़ुद से साइन अप नहीं होता।",
    },
  });
  add({
    id: "rider-join",
    topic: "join",
    q: { en: "How do I become a rider?", hi: "राइडर कैसे बनें?" },
    a: {
      en: "Contact us. Deligro riders are on a monthly salary.",
      hi: "हमसे संपर्क करें। Deligro के राइडर मासिक वेतन पर होते हैं।",
    },
  });

  return out;
}

/** The short list on /welcome, in this order. */
export const WELCOME_FAQ_IDS = ["account", "area", "pay", "delivery-fee", "cancel", "track"] as const;

export function pickFaq(all: FaqEntry[], ids: readonly string[]): FaqEntry[] {
  const byId = new Map(all.map((e) => [e.id, e]));
  return ids.map((id) => byId.get(id)).filter((e): e is FaqEntry => !!e);
}
