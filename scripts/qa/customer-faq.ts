/**
 * QA — the customer help library (src/lib/help/customer-faq.ts) against the
 * rule book and the settings it answers from, plus the pages that use it.
 * Usage: npx tsx scripts/qa/customer-faq.ts
 */
import { readFileSync } from "node:fs";
import { DEFAULT_SETTINGS } from "../../src/lib/settings-defaults";
import { customerFaq, pickFaq, WELCOME_FAQ_IDS, FAQ_TOPICS } from "../../src/lib/help/customer-faq";
import { httpsOnly } from "../../src/lib/legal-links";

let fails = 0;
const ok = (c: boolean, m: string, extra = "") => {
  if (c) console.log(`ok   ${m}`);
  else {
    fails++;
    console.log(`FAIL ${m}${extra ? " — " + extra : ""}`);
  }
};
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const answer = (list: ReturnType<typeof customerFaq>, id: string) =>
  list.find((e) => e.id === id)?.a.en ?? "";

const base = { ...DEFAULT_SETTINGS, featureWallet: true };
const cashOnly = customerFaq({ settings: base, onlinePayments: false });
const withOnline = customerFaq({ settings: { ...base, cashLimitPerOrder: 800 }, onlinePayments: true });

// Rule book, "Payment methods": cash only until online payment is really on.
ok(/cash/i.test(answer(cashOnly, "pay")), "cash-only answer says cash");
ok(!/UPI|card|online by/i.test(answer(cashOnly, "pay")), "cash-only answer offers no online method");
ok(/UPI/.test(answer(withOnline, "pay")), "online answer names UPI once it is on");
ok(!cashOnly.some((e) => e.id === "cash-limit"), "no cash-limit question while cash is the only method");
ok(answer(withOnline, "cash-limit").includes("₹800"), "cash limit quotes the platform setting");

// Cancelling: the setting, not a constant.
ok(answer(cashOnly, "cancel").includes("20 seconds"), "cancel window is the rule book's 20 seconds by default");
ok(
  answer(customerFaq({ settings: { ...base, customerCancelSeconds: 45 }, onlinePayments: false }), "cancel").includes("45 seconds"),
  "cancel window follows the admin setting",
);

// Refunds: none.
ok(/does not give refunds/.test(answer(cashOnly, "refund")), "refund answer says no refunds");

// Money figures come from settings.
ok(answer(cashOnly, "delivery-fee").includes(`₹${DEFAULT_SETTINGS.deliveryFee}`), "delivery fee from settings");
ok(
  answer(customerFaq({ settings: { ...base, freeDeliveryThreshold: 499 }, onlinePayments: false }), "delivery-fee").includes("₹499"),
  "free-delivery threshold appears when set",
);
ok(answer(cashOnly, "tax").includes("5%"), "tax rate printed as a percent");
ok(answer(cashOnly, "area").includes(`${DEFAULT_SETTINGS.deliveryRadiusKm} km`), "radius from settings");
ok(answer(cashOnly, "rate").includes(`${DEFAULT_SETTINGS.reviewWindowDays} days`), "rating window from settings");

// Wallet: rule book wording, and hidden when the wallet is off.
ok(/never expire/.test(answer(cashOnly, "points")) && /can't be taken out as cash/.test(answer(cashOnly, "points")), "wallet rules");
ok(
  !customerFaq({ settings: { ...base, featureWallet: false }, onlinePayments: false }).some((e) => e.topic === "wallet"),
  "no wallet answers while the wallet is off",
);

// Tips: only while the switch is on.
ok(!cashOnly.some((e) => e.id === "tip"), "no tip answer while tips are off");
ok(
  customerFaq({ settings: base, onlinePayments: false, tips: true }).some((e) => e.id === "tip"),
  "tip answer comes back when tips are on",
);
ok(read("src/app/help/page.tsx").includes('tips: features["customer.tips"]'), "/help follows the tips switch");

// Shape.
const ids = cashOnly.map((e) => e.id);
ok(new Set(ids).size === ids.length, "ids are unique");
ok(cashOnly.every((e) => e.q.en && e.a.en && e.q.hi && e.a.hi), "every entry has English and Hindi");
ok(cashOnly.every((e) => FAQ_TOPICS.some((t) => t.id === e.topic)), "every entry has a listed topic");
ok(pickFaq(cashOnly, WELCOME_FAQ_IDS).length === WELCOME_FAQ_IDS.length, "every /welcome question exists");

// Legal links: https only.
ok(httpsOnly("https://deligro.in/terms") === "https://deligro.in/terms", "https link kept");
ok(httpsOnly("http://x.in") === null && httpsOnly("javascript:alert(1)") === null && httpsOnly("") === null, "anything else dropped");

// The pages read the library, and nothing hard-codes the old promises.
const welcome = read("src/app/welcome/page.tsx");
ok(welcome.includes("customerFaq(") && !/Pay online/.test(welcome), "/welcome answers from the library");
ok(read("src/app/(customer)/profile/help/page.tsx").includes("customerFaq("), "Profile → Help answers from the library");
ok(read("src/app/help/page.tsx").includes("customerFaq("), "/help answers from the library");
ok(/"\/help"/.test(read("src/proxy.ts")), "/help is public in the proxy");
ok(read("src/app/sitemap.ts").includes("/help") && read("src/app/sitemap.ts").includes("/welcome"), "sitemap lists /welcome and /help");
const login = read("src/components/auth/otp-login.tsx");
ok(
  !login.includes("By continuing you agree to Deligro's Terms & Conditions and Privacy Policy."),
  "sign-in no longer claims agreement to unpublished documents",
);

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
