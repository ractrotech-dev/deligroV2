/**
 * QA — an online order left unpaid can be paid from the order screen.
 * Usage: npx tsx scripts/qa/pay-again.ts
 */
import { readFileSync } from "node:fs";

let fails = 0;
const ok = (c: boolean, m: string) => {
  console.log(`${c ? "ok  " : "FAIL"} ${m}`);
  if (!c) fails++;
};
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

const route = read("src/app/api/payments/razorpay/order/route.ts");
ok(/paymentStatus !== "pending" && order\.paymentStatus !== "failed"/.test(route), "a failed attempt can be paid again");
ok(/order\.status === "cancelled"/.test(route), "a cancelled order still can't be paid");
ok(/order\.paymentMethod !== "online"/.test(route), "a cash order still can't be paid online");
ok(/onlinePaymentsEnabled\(\)/.test(route), "still refused while online payment is off");

const reuse = read("src/lib/data-access/payments.ts");
ok(/findReusablePayment[\s\S]{0,600}\.eq\("status", "pending"\)/.test(reuse), "a failed attempt's Razorpay order is not reused");

const view = read("src/components/orders/tracking-view.tsx");
ok(/onlinePayments &&[\s\S]{0,200}!cancelled &&[\s\S]{0,120}order\.paymentMethod === "online"/.test(view), "Pay again shows only for an uncancelled online order while payments are on");
ok(/order\.paymentStatus === "pending" \|\| order\.paymentStatus === "failed"/.test(view), "...and only while it is unpaid");
ok(read("src/app/(customer)/orders/[id]/page.tsx").includes("onlinePaymentsEnabled()"), "the page asks the real gate, not the raw switch");

const checkout = read("src/components/checkout/checkout-view.tsx");
ok(checkout.includes('from "@/lib/payments/pay-for-order"') && !checkout.includes("openRazorpayCheckout("), "checkout uses the shared payment step");
const fail = checkout.slice(checkout.indexOf("if (!paid?.ok)"), checkout.indexOf("if (!paid?.ok)") + 900);
ok(/clear\(\);\s*router\.push\(`\/orders\/\$\{data\.order\.id\}`\)/.test(fail), "a failed payment goes to the order, cart cleared (no second order)");

console.log(fails ? `\n${fails} failed` : "\nall passed");
process.exit(fails ? 1 : 0);
