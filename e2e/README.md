# End-to-end tests across all five roles

Playwright tests that act as a customer, a shop, a rider, a manager and an admin on the same orders.

**They write to the database in `.env.local`.** Everything they make belongs to five `pw-test`
accounts and one shop, `pw-test Kitchen`. Do not run them once real customers are ordering:
the shop is public while a run lasts, and its orders count in the day's totals.

## Run

```bash
npx playwright install chromium            # once
npx tsx e2e/seed.mts                       # once: accounts, shop, dishes (password in e2e/.e2e-env)

# Terminal 1. The three blanks matter: no SMS or push leaves the machine, and in
# `next dev` only, the sign-in code comes back on screen instead of by SMS.
RENFLAIR_API_KEY= ONESIGNAL_REST_API_KEY= ORDER_SMS_URL= npx next dev -H 127.0.0.1 -p 3005

# Terminal 2
npx playwright test --project=setup        # sign in once, needs `next dev`
npx playwright test --no-deps              # everything else
```

A production build (`next build && next start`) is faster and steadier for the second command. It
never shows sign-in codes, so do the `setup` step on `next dev` first. Always bind to `127.0.0.1`:
a dev server that returns codes must not be reachable from the network.

| File | What it proves |
| --- | --- |
| `tests/lifecycle.spec.ts` | One order seen by all roles at every step; cancels, rejects, refusals |
| `tests/fixes.spec.ts` | The main bugs found in the December 2026 test |
| `tests/screens.spec.ts` | Smaller fixes on screen, and the rider board on a slow connection |
| `tests/access.spec.ts` | Each role is refused the others' pages and APIs |
| `tests/pages/*.spec.ts` | Every page opens with no crash, 5xx or sideways scroll |

`fixes.spec.ts` ("second"), `lifecycle.spec.ts` ("full delivery") and `screens.spec.ts` (the two
rider tests) share the one test rider, so run them one after the other, not together.

## Clean up

```bash
npx tsx e2e/cleanup.mts          # says what it would do
npx tsx e2e/cleanup.mts --yes    # cancels open test orders, hides the shop, takes the rider offline, bans the logins
```

It does not delete orders, wallet entries, cash records or audit rows: the money history is kept whole.
