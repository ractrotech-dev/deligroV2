import Link from "next/link";
import { Phone, Mail, MessageCircle } from "lucide-react";
import { ProfileSubpage } from "@/components/profile/profile-subpage";
import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { onlinePaymentsEnabled } from "@/lib/payments/availability";
import { customerFaq, pickFaq } from "@/lib/help/customer-faq";
import { waMeNumber } from "@/lib/utils/phone";
import { shortOrderId } from "@/lib/utils/order-map";

const PROFILE_FAQ_IDS = ["track", "cancel", "pay", "refund", "cant-make", "change", "points", "code", "updates"] as const;

export const dynamic = "force-dynamic";

/** Strip a phone number down to digits for tel:/wa.me links. */
function digits(s: string) {
  return s.replace(/[^\d]/g, "");
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export default async function HelpPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ order?: string | string[] }>;
}>) {
  await requireUser();
  // From "Get help with this order": the code support asks for goes into the
  // message. Only an order id is accepted, so a link can't put words in it.
  const { order } = await searchParams;
  const about =
    typeof order === "string" && UUID.test(order)
      ? `Help with order ${shortOrderId(order)}`
      : null;
  // Same gate the checkout and /api/orders use, not the raw toggle: what the
  // customer can actually pay with depends on the admin switch AND the gateway
  // keys, and answering from the switch alone would promise a method the order
  // API would refuse.
  const [s, onlinePayments] = await Promise.all([
    getSettings(),
    onlinePaymentsEnabled(),
  ]);

  // One help library for this page, /help and /welcome (lib/help/customer-faq.ts),
  // answered from the live settings. The full list is on the public /help page;
  // here the questions people ask about an order come first.
  const faq = pickFaq(customerFaq({ settings: s, onlinePayments }), PROFILE_FAQ_IDS);

  const channels = [
    s.supportPhone && {
      icon: Phone,
      label: "Call us",
      value: s.supportPhone,
      href: `tel:${digits(s.supportPhone)}`,
      tone: "bg-blue/12 text-blue",
    },
    s.supportWhatsapp && {
      icon: MessageCircle,
      label: "WhatsApp",
      value: s.supportWhatsapp,
      href: `https://wa.me/${waMeNumber(s.supportWhatsapp) ?? digits(s.supportWhatsapp)}${about ? `?text=${encodeURIComponent(about)}` : ""}`,
      tone: "bg-green/12 text-green",
    },
    s.supportEmail && {
      icon: Mail,
      label: "Email",
      value: s.supportEmail,
      href: `mailto:${s.supportEmail}${about ? `?subject=${encodeURIComponent(about)}` : ""}`,
      tone: "bg-accent/12 text-accent",
    },
  ].filter(Boolean) as {
    icon: typeof Phone;
    label: string;
    value: string;
    href: string;
    tone: string;
  }[];

  return (
    <ProfileSubpage title={"Help & support"}>
      {about ? (
        <p className="mb-3 text-sm font-semibold">{about}</p>
      ) : null}
      <div className="space-y-3">
        {faq.map((item) => (
          <div key={item.q} className="card p-4">
            <h2 className="text-[15px] font-bold">{item.q}</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">{item.a}</p>
          </div>
        ))}
      </div>

      {channels.length ? (
        <div className="mt-6 space-y-2">
          <p className="text-[13px] font-semibold text-muted">
            {`Contact ${s.businessName} support`}
          </p>
          {channels.map((c) => {
            const Icon = c.icon;
            return (
              <a
                key={c.label}
                href={c.href}
                className="press flex items-center gap-3 rounded-xl border border-line bg-surface p-3.5"
              >
                <span
                  className={`grid size-9 shrink-0 place-items-center rounded-full ${c.tone}`}
                >
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs text-muted">{c.label}</span>
                  <span className="block truncate text-sm font-semibold">
                    {c.value}
                  </span>
                </span>
              </a>
            );
          })}
        </div>
      ) : (
        <p className="mt-6 text-center text-sm text-muted">
          Still need help? Reach us from the Orders screen.
        </p>
      )}

      <Link
        href="/help"
        className="press mt-4 flex w-full items-center justify-center rounded-full border border-line bg-surface py-3.5 text-sm font-bold"
      >
        All questions
      </Link>

      <Link
        href="/orders"
        className="press mt-4 flex w-full items-center justify-center rounded-full border border-line bg-surface py-3.5 text-sm font-bold"
      >
        View my orders
      </Link>
    </ProfileSubpage>
  );
}
