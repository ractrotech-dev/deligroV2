# Deligro rule book

How the business works, as decided by the owner. The website, admin panel and all
four apps must follow these rules. If code disagrees with this page, the code is
wrong. Add new rules here as the owner decides them.

## Money

- **Deligro receives all customer money.** The rider takes no money from the shop at
  pickup. The customer pays Deligro: cash to the rider, or online once online payment
  is switched on.
- **Deligro pays the shop** on the shop's weekly or monthly settlement.
- **What a shop gets for each order:** customer paid, less delivery, tax and tip, less
  Deligro's cut (commission, GST on commission, other charges).
- **The Shop app shows only the shop's own amount:** its dishes less its own discount. Delivery charges, taxes,
  tips and what the customer pays are not shown on orders, alerts, messages or bills. (Client, 2026-12-24.)
- **Commission is exact:** the percentage is worked out in whole numbers and half a rupee goes up. ₹50 at
  29% is ₹14.50, so ₹15. (2026-12-23, see "Decided for the owner".)
- **No GST is added on commission:** it stays 0% until Deligro has a GST registration. Then the owner sets
  the rate in Admin → Settings. (2026-12-23.)
- **A shop's week is the orders delivered in it,** by India time. An order placed on Sunday night and
  delivered after midnight is in the next week. An order with no delivery time kept counts on the day it was
  placed. (2026-12-23.)
- **The owner alone can approve payments** to shops and riders. The app records who
  approved and why. Managers keep the permissions they are given.
- **Riders get a fixed salary only,** paid outside the app and recorded in it. No
  incentives, bonuses, targets or extra pay, and riders don't see those features.
  Riders don't see a Salary section either (switched off 2026-12-22, Admin → App
  features → Riders); it is kept under rider management. What they see is orders
  delivered today, cash collected and cash to submit.

## The customer's bill

Decided on 2026-12-23, see "Decided for the owner".

- **Tax is on the food after the discount,** never below 0. ₹480 of food with ₹50 off is taxed on ₹430.
  Free delivery and the smallest order still look at the food before the discount. Orders placed before
  this rule keep the tax they were charged.
- **One smallest order for every shop,** set in Admin → Settings. A shop has no minimum of its own.
- **Phone orders follow the app's rules:** the address needs a pin on the map, it must be inside the
  delivery area (25 km now), and the food must reach the smallest order.
- **An item that turns out to be unavailable:** if the order is cash, not paid and not delivered, staff take
  it off and the bill goes down. Tax and discount are worked out again and never go up; delivery, platform
  fee and tip stay. The rider collects the new amount and the shop is paid on it. If the order is paid,
  covered by wallet points or delivered, it is only recorded and the bill stays, because there are no
  refunds. If it is the only item left, staff cancel the order instead.

## Customer wallet

For when a rider has no change, for example an order of ₹150 paid with a ₹200 note.

- **Adding:** the rider adds the ₹50 to the customer's wallet as points. 1 point = ₹1.
- **Proof:** the customer's app shows a code and the customer tells the rider. The rider
  types it in. Without the right code, no points are added.
- **Limit:** the admin panel sets the most a rider can add on one order.
- **Using:** at checkout the customer chooses to use the wallet, for any amount. Points
  can cover part of an order or all of it. If they cover all of it, the rider collects no
  cash.
- If an order paid with points is cancelled, the points go back automatically, once. No
  money moved, so this is not a refund.
- **Points never expire** and can't be taken out as cash. Only an admin can correct a
  balance, with a written reason.
- **The money:** the rider hands over all the cash received, ₹200 in this example. Deligro
  holds the ₹50 for the customer.
- **Shops are not affected:** when a customer pays with points, Deligro still pays the shop
  its normal amount.
- Every point added, used or corrected is recorded with who, when and which order.

## Adding vendors

- **Only the admin panel and managers can add a vendor.** Vendors and customers cannot
  create a vendor account or sign themselves up.
- **There is no review or approval step.** A shop is live as soon as it is added.
- **A shop needs a map pin to go live.** Without one it stays off until someone pins it
  and switches it on, because the app cannot check its delivery area.
- Vendor documents are kept on file. Nobody verifies or rejects them.
- **Riders see no verification either** (2026-12-23): only Deligro creates accounts. Their
  documents are kept on file, with expiry dates. A change to a rider's name, licence, vehicle
  or payout account still needs Deligro's approval.
- **Arriving at the shop is automatic** (2026-12-23): within 100 metres of the shop the rider is
  marked as arrived and the shop is told once. The button stays for doing it by hand.
- **A shop with opening hours opens and closes by itself** (2026-12-23). Saving the hours switches
  the shop on. The shop can still close early: until its next opening time, for a few hours, or
  until it switches itself on again.
- **A shop left switched off in its opening hours is asked if it forgot** (2026-12-23): after 15
  minutes, then at most every 3 hours and 3 times a day. Not on its weekly off, on a holiday, during
  a timed closing, or when it has no opening hours.

## Language

- **English only, everywhere:** the website, all four apps, notifications and messages. There is
  no Hindi text and no language switch. (Owner, 2026-12-22.) What customers type themselves, such as
  names, addresses and notes, can be in any language and is kept as typed.

## Controlling features

The admin panel decides which features customers, shops, riders and managers can use,
for everyone or for one person or shop.

## Payment methods

- **Cash only for now.** Razorpay online payment comes later.
- **The admin panel controls this:** whether online payment is on, and the cash limit.
  Above the cash limit, the order can only be paid online.

## Riders are active by default

- Opening the rider app or the rider website puts the rider online by itself. A rider
  who switches off stays off until 4 am the next day, or until they switch on again.
- **A rider can accept another order while carrying one.** There is no limit on how many. The app shows the
  food already collected first, and the rider can switch between orders. (Client, 2026-12-24.)

## Alerts and ringing

- **Opening the app stops the ring** in the Shop, Rider and Manager apps, and so does touching the screen. Orders
  that were waiting don't ring again; the next new one does. (Client, 2026-12-24.)
- **Managers hear about every new order** in their area, and so does the admin panel's staff. It rings until the
  shop answers, 1 minute at most. A manager can switch it off under notifications.
- A rider's "food is being cooked" notice is an ordinary notification. The ring is for an order they can accept.

## Rider cash

- Cash can go from the rider to a manager and then to the owner, or from the rider
  directly to the owner.
- A manager or the owner confirms they received it. One confirmation is enough.
- The app always records who confirmed it.

## Cancelling

- **Customer:** can cancel only within 20 seconds of placing the order. After that the
  order will be delivered.
- **Shop:** cannot cancel. It also cannot accept an order until the customer's 20 seconds
  are over, so accepting fast never takes away the customer's chance to cancel. Its Accept
  button counts down. If the customer can't cancel (switched off), there is no wait.
  (Owner, 2026-12-21.)
- **Admin and managers:** can cancel until the cash is collected, with a written reason. The app
  records who did it.
- **After the cash is collected nobody can cancel,** because there are no refunds. The screen says so and
  how much was collected. (2026-12-23, see "Decided for the owner".)

## When an order can't be delivered

If the shop rejects it, the shop is closed, or there is no rider, a manager or admin
contacts the customer and decides each time.

## Refunds and complaints

- **No refunds for customers or vendors.** Refund screens and buttons are removed from
  every app and from the panel. Old refund records stay in the database and in reports.
- **Complaints after delivery** (cold food, missing item, wrong order): support talks to
  the customer and records it. No compensation is given.

## Self-pickup

- Self-pickup stays switched off until the question below is decided.
- A customer can choose to collect the order from the shop.
- The customer pays Deligro, then collects. The shop does not take the money.

## Privacy

- Every phone permission is explained in Deligro's own words before the phone asks, and "Not now"
  is always a choice. Nothing is asked when an app is opened or installed.
- Offers show a rider only the area. The full address, name and note come after accepting.
- When an order is finished, the shop no longer sees the customer's phone and address.
- A customer sees the rider's position only while that rider has their order.
- Opening a shop's password, or a rider's or shop's documents, is recorded with who did it.
- **Set by the developer, waiting for the owner's yes:** a customer's account is erased 7 days after
  they ask; a shop sees the customer's name for 31 days; positions and delivery photos are kept 90 days.
  These can be changed in Admin → Settings → Privacy, except delivery photos.

## Decided for the owner

On 2026-12-23 the owner delegated the open decisions of the launch check. These rules were decided that way,
and the owner can change any of them: tax after the discount, one smallest order, the area and minimum for
phone orders, unavailable items, no cancelling after the cash is collected, exact commission, shop weeks by
delivery time, and 0% GST on commission until there is a GST registration.

## Still to decide

- A customer who closes their account still has wallet money. Is it paid out, or lost? Until this is
  decided, an admin handles each one.
- How long are orders, payments and staff documents kept? Needs a lawyer or accountant.

- While the app is cash only, how does a pickup customer pay Deligro?
- When online payment starts, what happens to online money on a 20-second cancel, or when
  staff cancel an order?
