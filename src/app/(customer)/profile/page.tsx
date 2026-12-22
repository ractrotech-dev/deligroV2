import Link from "next/link";
import {
  MapPin,
  Wallet,
  Heart,
  Bell,
  CircleHelp,
  Info,
  ChevronRight,
  LogOut,
  LogIn,
  ShieldCheck,
  Code2,
} from "lucide-react";
import { USER, ADDRESSES } from "@/lib/data";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { requireUser } from "@/lib/auth";
import {
  getProfileSummary,
  type ProfileSummary,
} from "@/lib/data-access/profile";
import { AppearanceRow } from "@/components/profile/appearance-row";
import { ProfileAccountRows } from "@/components/profile/profile-account-rows";
import { ProfileAvatar } from "@/components/profile/profile-avatar";
import { SurfaceRows } from "@/components/shared/surface-switch";
import { operatorSurfaces, surfacesForRole } from "@/lib/auth/surfaces";
import { customerFeatures } from "@/lib/features/guards.server";
import { readWalletBalance } from "@/lib/data-access/wallet";

// Per-request: reads the auth cookie to show the signed-in user's own data.
export const dynamic = "force-dynamic";

/** Toned icon chips, matching the admin section and the bottom nav. */
const ICON_TONE = {
  accent: "bg-accent/12 text-accent",
  green: "bg-green/12 text-green",
  blue: "bg-blue/12 text-blue",
  deal: "bg-deal/12 text-deal",
  violet: "bg-violet/15 text-violet",
} as const;

type IconTone = keyof typeof ICON_TONE;

const OTHER: {
  icon: typeof MapPin;
  label: string;
  href: string;
  tone: IconTone;
}[] = [
  {
    icon: MapPin,
    label: "Saved addresses",
    href: "/profile/addresses",
    tone: "blue",
  },
  {
    icon: Bell,
    label: "Notifications",
    href: "/profile/notifications",
    tone: "accent",
  },
  {
    icon: CircleHelp,
    label: "Help & support",
    href: "/profile/help",
    tone: "green",
  },
  // Pointed at /profile/help until now — the same destination as the row above
  // it. Two labels, two icons, one screen, and the one that arrived was the
  // support FAQ, which says nothing about either privacy or security.
  {
    icon: ShieldCheck,
    label: "Privacy & security",
    href: "/profile/privacy",
    tone: "violet",
  },
  {
    icon: Info,
    label: "About Deligro",
    href: "/profile/about",
    tone: "blue",
  },
];

// Change this to the developers' inbox. Powers the "Contact developers" row.
const DEVELOPER_EMAIL = "gauravm7722@gmail.com";

export default async function ProfilePage() {
  // Profile is per-account — guests are bounced to /login by the proxy; this
  // backstops it server-side.
  const user = await requireUser();
  // A failed read shows 0 here, and the wallet screen itself says what went wrong.
  const walletBalance = isSupabaseConfigured
    ? Math.floor(await readWalletBalance(user.id).catch(() => 0))
    : 0;
  // Admin → App features: what this person has no row for here.
  const features = await customerFeatures();

  // Live data when signed in; the mock demo profile when Supabase isn't set up.
  const summary: ProfileSummary | null = isSupabaseConfigured
    ? await getProfileSummary()
    : {
        name: USER.name,
        phone: USER.phone,
        initials: USER.initials,
        avatarUrl: null,
        memberSince: USER.memberSince,
        orders: USER.orders,
        addresses: ADDRESSES.length,
        favorites: 0,
        isDeveloper: false,
        role: "customer",
        ownsRestaurant: false,
      };

  if (!summary) {
    return (
      <div className="px-4 pt-8">
        <section className="card flex flex-col items-center gap-3 p-8 text-center">
          <span className="grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent-ink">
            <LogIn className="size-7" />
          </span>
          <div>
            <h2 className="text-lg font-extrabold">
              {"You're not signed in"}
            </h2>
            <p className="mt-1 text-sm text-muted">
              Sign in to see your orders, saved addresses, and profile.
            </p>
          </div>
          <Link
            href="/login?next=/profile"
            className="press mt-1 flex items-center justify-center gap-2 rounded-full bg-accent px-6 py-3 text-sm font-bold text-[var(--on-accent)] shadow-[var(--glow-accent)]"
          >
            <LogIn className="size-4" /> Sign in
          </Link>
        </section>
      </div>
    );
  }

  const firstName = summary.name.split(" ")[0];
  const favouritesNoun = summary.favorites === 1 ? "restaurant" : "restaurants";

  // The other Deligros this account opens. Empty for an ordinary customer, so
  // the section below simply isn't rendered — and these are links, not access:
  // each portal's layout still runs its own role check.
  const consoles = operatorSurfaces(
    surfacesForRole(summary.role, { vendorAccess: summary.ownsRestaurant }),
  );

  return (
    <div className="px-4 pb-4 pt-5">
      <h1 className="text-[24px] font-extrabold leading-tight tracking-tight">
        Account
      </h1>

      <div className="mt-4 flex items-center gap-4">
        <ProfileAvatar
          name={summary.name}
          initials={summary.initials}
          avatarUrl={summary.avatarUrl}
          developer={summary.isDeveloper}
          readOnly={!features["customer.profile_edit"]}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-[17px] font-extrabold leading-tight">
              {`Hello, ${firstName}`}
            </p>
            {summary.isDeveloper ? (
              <span
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-pop px-2 py-0.5 text-[12px] font-bold text-pop-ink"
              >
                <Code2 className="size-3" />
                Developer
              </span>
            ) : null}
          </div>
          <p className="mt-1 truncate text-[13px] font-medium text-muted">
            {summary.phone ??
              "Add a phone number below"}
          </p>
        </div>
      </div>

      {/* Consoles — only for accounts that hold one. This is the way back out of
          the customer app for an operator (the owner's phone is both), so it
          sits above the shopping rows rather than at the bottom of "Other". */}
      {consoles.length ? (
        <>
          <SectionHead title="Switch app" />
          <SurfaceRows surfaces={consoles} />
        </>
      ) : null}

      {/* Favourites */}
      {features["customer.favorites"] ? (
      <>
      <SectionHead title="Favourites" />
      <Link
        href="/profile/favorites"
        className="press flex items-center gap-4 rounded-2xl border border-line bg-surface p-4"
      >
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold">
            {summary.favorites
              ? `${summary.favorites} ${favouritesNoun} saved`
              : "No favourites added"}
          </p>
          <p className="mt-0.5 text-sm text-muted">
            {summary.favorites
              ? "Tap to view all your saved restaurants."
              : "Save all your favourites in one place using the heart icon."}
          </p>
        </div>
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-deal-soft text-deal">
          <Heart className="size-6 fill-current" />
        </span>
        <ChevronRight className="size-5 shrink-0 text-muted" />
      </Link>
      </>
      ) : null}

      {/* The wallet: balance and history on their own screen. */}
      {features["customer.wallet"] ? (
        <>
      <SectionHead title="Wallet" />
      <Link
        href="/profile/wallet"
        className="press flex items-center gap-4 rounded-2xl border border-line bg-surface p-4"
      >
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold">
            {`${walletBalance} points`}
          </p>
          <p className="mt-0.5 text-[13px] text-muted">
            Change from cash orders. 1 point = ₹1.
          </p>
        </div>
        <ChevronRight className="size-5 shrink-0 text-muted" />
      </Link>
        </>
      ) : null}

      {/* Payment. "Edit" and "Change" used to sit here as affordances for a
          picker that doesn't exist — Cash on Delivery is the only method, so the
          row states it rather than inviting a tap that does nothing. */}
      <SectionHead title="Payment" />
      <div className="flex items-center gap-3 border-b border-line pb-4">
        <span className="grid size-9 place-items-center rounded-lg bg-green/12 text-green">
          <Wallet className="size-[18px]" />
        </span>
        <span className="flex-1 text-[15px] font-semibold">
          Cash on Delivery
        </span>
        <span className="text-sm text-muted">
          Only method for now
        </span>
      </div>

      {/* Profile */}
      <SectionHead title="Profile" />
      <div className="relative">
        <ProfileAccountRows summary={summary} readOnly={!features["customer.profile_edit"]} />
      </div>
      <p className="mt-3 text-xs text-muted">
        {`Member since ${summary.memberSince} · ${summary.orders} ${summary.orders === 1 ? "order" : "orders"}`}
      </p>

      {/* Theme */}
      <SectionHead title="Theme" />
      <AppearanceRow />

      {/* Other */}
      <SectionHead title="Other" />
      <div className="divide-y divide-line">
        {OTHER.filter((item) => item.href !== "/profile/addresses" || features["customer.saved_addresses"]).map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className="press flex w-full items-center gap-3 py-3 text-left"
            >
              <span
                className={`grid size-9 shrink-0 place-items-center rounded-xl ${ICON_TONE[item.tone]}`}
              >
                <Icon className="size-[18px]" />
              </span>
              <span className="flex-1 text-[15px] font-medium">
                {item.label}
              </span>
              <ChevronRight className="size-5 shrink-0 text-muted" />
            </Link>
          );
        })}
        <a
          href={`mailto:${DEVELOPER_EMAIL}?subject=${encodeURIComponent("Deligro app feedback")}`}
          className="press flex w-full items-center gap-3 py-3 text-left"
        >
          <span
            className={`grid size-9 shrink-0 place-items-center rounded-xl ${ICON_TONE.deal}`}
          >
            <Code2 className="size-[18px]" />
          </span>
          <span className="flex-1 text-[15px] font-medium">
            Contact developers
          </span>
          <ChevronRight className="size-5 shrink-0 text-muted" />
        </a>
      </div>

      {/* Sign out — native form POST, clears the session server-side. */}
      <form action="/auth/signout" method="post" className="mt-6">
        <button
          type="submit"
          className="press flex w-full items-center justify-center gap-2 rounded-full border border-line bg-surface py-3.5 text-sm font-bold text-deal"
        >
          <LogOut className="size-4" /> Sign out
        </button>
      </form>

      <p className="pb-2 pt-6 text-center text-xs text-muted">
        Deligro · Phoxera Solutions Private Limited
      </p>
    </div>
  );
}

function SectionHead({ title, action }: Readonly<{ title: string; action?: string }>) {
  return (
    <div className="mb-2 mt-7 flex items-end justify-between">
      <h2 className="text-[15px] font-bold text-ink">
        {title}
      </h2>
      {action ? (
        <span className="bolt-section-link text-[13px]">
          {action} <ChevronRight className="size-3.5" />
        </span>
      ) : null}
    </div>
  );
}
