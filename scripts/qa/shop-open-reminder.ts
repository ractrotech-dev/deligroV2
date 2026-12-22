import assert from "node:assert/strict";
import { minutesSinceOpening, reminderDue, reminderText, type ReminderShop } from "../../src/lib/orders/shop-open-reminder";

const ist = (hhmm: string) => new Date(`2026-12-23T${hhmm}:00+05:30`);
const shop = (over: Partial<ReminderShop> = {}): ReminderShop => ({
  id: "s", approved: true, isOpen: false, openingTime: "09:00:00", scheduledOpen: true, closedMinutes: 600, ...over,
});

assert.equal(minutesSinceOpening("09:00", ist("09:20")), 20);
assert.equal(minutesSinceOpening("18:00", ist("01:00")), 420, "open past midnight");

assert.equal(reminderDue(shop(), ist("09:14")), false, "not in the first 15 minutes");
assert.equal(reminderDue(shop(), ist("09:15")), true);
assert.equal(reminderDue(shop({ closedMinutes: 5 }), ist("13:00")), false, "only just switched off");
assert.equal(reminderDue(shop({ closedMinutes: 15 }), ist("13:00")), true);
assert.equal(reminderDue(shop({ isOpen: true }), ist("13:00")), false, "on, or closed for a while");
assert.equal(reminderDue(shop({ scheduledOpen: false }), ist("13:00")), false, "holiday, weekly off, outside hours");
assert.equal(reminderDue(shop({ approved: false }), ist("13:00")), false, "switched off by Deligro");
assert.equal(reminderDue(shop({ openingTime: null }), ist("13:00")), false, "no hours");
assert.equal(reminderDue(shop({ closedMinutes: null }), ist("13:00")), false, "unknown is not a reminder");
assert.match(reminderText("Cafe", "09:30:00").body, /^Cafe opens at 9:30 AM /);
assert.match(reminderText("Cafe", "12:00:00").body, /12:00 PM/);
console.log("PASS shop open reminder");
