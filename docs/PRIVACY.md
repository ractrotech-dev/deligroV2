# Privacy, permissions and trust

How Deligro asks for permissions, records choices, shares order information and closes
accounts. For developers. The words shown to people live in code (`src/lib/privacy/`), not here.

## Asking for a permission

```
registry → explanation → Not now / Enable → system dialog → state checked → answer recorded
permissions.ts  permission-sheet.tsx   permission-service.ts   device.ts    /api/privacy/permissions/events
```

- `permissions.ts` lists every permission per role. An entry with an empty field fails `npm run test:privacy-registry`.
- Components call `askPermission(id)`. Only `src/lib/privacy/device.ts` may touch the browser's own API; the same test enforces it.
- "Not now" is remembered. After it, only the person's own tap brings the question back (`permission-step.ts`).
- Changing the wording: raise `version`. People who agreed to the old text see the new one.
- The phone apps carry a generated copy. Run `npm run privacy:generate` after any change here.

**Adding a permission:** add the registry entry, run `privacy:generate`, add the manifest line, call `askPermission`. In any other order the test fails. If it is in `NOT_REQUESTED`, that decision has to be changed first.

## Optional uses

`consent.ts` defines them. They are off until someone says yes, a yes to old wording doesn't count, and a failure to read the answer counts as no (`hasConsent`). Receipts in `privacy_consent_receipts` can't be changed or deleted.

| Use | Today |
|---|---|
| Offers and news | Can be switched on |
| Linking a tapped offer to an order | Can be switched on. Without it, taps are counted without the account |
| Usage analytics | Not used by Deligro. Can't be switched on |
| Personalised advertising | Not used by Deligro. Can't be switched on |

## Who sees what in an order

| | Before accepting | During | After |
|---|---|---|---|
| Rider | Area and a pin rounded to about 1 km | Name, address, note, phone | Order record |
| Shop | – | Name, phone, address, items | Name for 31 days; no phone or address |
| Customer | – | Rider's name, phone and live position while the rider holds the order | Rider's name, no position |

The rider's position is one value that the next one replaces. No position history is kept. Positions noted at delivery steps are erased after 90 days.

**Known gap:** the website and apps hide a finished order's address from the shop, but a shop using its own login directly against the database can still read `orders.address` on its own orders. Closing it means moving that column behind a function, which touches every order screen.

## Closing an account

A customer's account is erased after a waiting time (7 days unless changed). Orders and payments stay, without name, phone, address or note. A wallet balance, or owning a shop, sends the request to an admin. Riders, shops and managers always go to an admin, because cash and payouts have to be settled first. The request is refused while an order is open.

The hourly dispatch job runs `runPrivacyRetention`: it erases accounts that are due, removes their pictures and push identity, and applies the retention periods in Admin → Settings → Privacy. A blank period means nothing is erased.

## Staff access that is recorded

Written to the audit log before anything is shown; if that fails, nothing opens: a shop's stored password, a shop document, a rider document, and a rider's details page (once an hour per admin and rider).

## Names in the original brief, and what does the job here

| Brief | Here |
|---|---|
| Location session | `rider_shifts`, `rider_status`, and the rider availability and location endpoints |
| Sensitive access log | `ops_audit_log` |
| Advertising preferences API | `/api/privacy/consent` |
| Capacitor adapters | The apps are Flutter: `apps/customer/third_party/deligro_privacy` |

## Checks

`test:privacy-registry`, `test:privacy-api`, `test:permission-gate`, `test:migration-0208`, `test:location-privacy`. All run in CI without a database.
