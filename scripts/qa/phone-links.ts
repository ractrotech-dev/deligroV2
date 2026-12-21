/**
 * tel: and wa.me numbers (QA final test 2026-12-21).
 *
 * callablePhone() treated any number starting "91" as already carrying the
 * country code, so a real 10-digit mobile beginning with 91 came out as
 * "+91xxxxxxxx" with two digits missing. And every wa.me link was built from
 * the bare stored digits, so a 10-digit support number opened WhatsApp on a
 * number that does not exist. Run: npx tsx scripts/qa/phone-links.ts
 */
import { readFileSync } from "node:fs";
import { callablePhone, waMeNumber } from "../../src/lib/utils/phone";

let fail = 0;
const eq = (label: string, got: unknown, want: unknown) => {
  if (got !== want) {
    fail++;
    console.log(`FAIL ${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
};

eq("10 digits starting 91", callablePhone("9109175556"), "+919109175556");
eq("10 digits", callablePhone("8234888856"), "+918234888856");
eq("12 digits with 91", callablePhone("918234888856"), "+918234888856");
eq("+91 spaced", callablePhone("+91 82348 88856"), "+918234888856");
eq("leading 0", callablePhone("09109175556"), "+919109175556");
eq("too short", callablePhone("12345"), null);
eq("empty", callablePhone(""), null);
eq("wa.me 10 digits starting 91", waMeNumber("9109175556"), "919109175556");
eq("wa.me +91", waMeNumber("+91 82348 88856"), "918234888856");
eq("wa.me blank", waMeNumber(""), null);

// No wa.me link may be built from the raw digits any more.
const files = [
  "src/app/help/page.tsx",
  "src/app/(customer)/profile/help/page.tsx",
  "src/app/welcome/landing-chrome.tsx",
  "src/components/stores/grocery-list-hero.tsx",
];
for (const f of files) {
  const src = readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  if (/wa\.me\/\$\{digits\(/.test(src)) {
    fail++;
    console.log(`FAIL ${f} builds a wa.me link from bare digits`);
  }
  if (!src.includes("waMeNumber(")) {
    fail++;
    console.log(`FAIL ${f} does not use waMeNumber()`);
  }
}

if (fail) {
  console.log(`${fail} failure(s)`);
  process.exit(1);
}
console.log("phone-links: all checks passed");
