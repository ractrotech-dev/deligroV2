import type { Metadata } from "next";
import Link from "next/link";
import { getSettings } from "@/lib/settings";
import { onlinePaymentsEnabled } from "@/lib/payments/availability";
import { getFeatures } from "@/lib/features/flags.server";
import { customerFaq, FAQ_TOPICS } from "@/lib/help/customer-faq";
import { CUSTOMER_LOGIN } from "@/lib/auth/portals";
import { digits, LandingFooter, LandingNav } from "../welcome/landing-chrome";
import { waMeNumber } from "@/lib/utils/phone";
import "../welcome/landing.css";

/**
 * Public help: every customer question and answer, and how to reach a person.
 *
 * Reachable without a session (`/help` is in the proxy's PUBLIC_PATHS) because
 * the people who most need it — someone deciding whether to order, someone
 * whose phone code never came — are exactly the ones not signed in. Profile →
 * Help shows the same answers from the same library
 * (`lib/help/customer-faq.ts`).
 *
 * Reads only platform settings, through the columns 0081 and earlier grant to
 * anon. English only, like /welcome.
 */

export const metadata: Metadata = {
  title: "Help: ordering, paying and delivery",
  description:
    "Answers about ordering on Deligro in Bemetara: delivery area and fee, paying, cancelling, the wallet, and how to reach support.",
  alternates: { canonical: "/help" },
};

export default async function PublicHelpPage() {
  const [settings, onlinePayments, features] = await Promise.all([
    getSettings(),
    onlinePaymentsEnabled(),
    getFeatures("customer", null),
  ]);
  const faq = customerFaq({ settings, onlinePayments, tips: features["customer.tips"] });
  const s = settings;
  const contacts = [
    s.supportPhone && { label: "Call", value: s.supportPhone, href: `tel:${digits(s.supportPhone)}` },
    s.supportWhatsapp && {
      label: "WhatsApp",
      value: s.supportWhatsapp,
      href: `https://wa.me/${waMeNumber(s.supportWhatsapp) ?? digits(s.supportWhatsapp)}`,
    },
    s.supportEmail && { label: "Email", value: s.supportEmail, href: `mailto:${s.supportEmail}` },
  ].filter(Boolean) as { label: string; value: string; href: string }[];

  return (
    <div className="landing">
      <a className="landing-skip" href="#main">
        Skip to content
      </a>
      <LandingNav current="help" />

      <main id="main">
        <section className="landing-section" aria-labelledby="help-title" style={{ paddingTop: "7rem" }}>
          <div className="landing-container">
            <h1 id="help-title">Help</h1>
            <p className="landing-lead">Plain answers about ordering on Deligro, and how to reach us.</p>
          </div>
        </section>

        {/* Shown once an admin fills in a support channel (Admin → Settings).
            Nothing is printed in its place: a public page must not invent a
            way to reach a person. */}
        {contacts.length ? (
          <section className="landing-section" aria-labelledby="contact-title">
            <div className="landing-container">
              <h2 id="contact-title">Talk to us</h2>
              <dl className="landing-faq">
                {contacts.map((c) => (
                  <div key={c.label}>
                    <dt>{c.label}</dt>
                    <dd>
                      <a className="landing-link" href={c.href}>
                        {c.value}
                      </a>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>
        ) : null}

        {FAQ_TOPICS.map((topic) => {
          const items = faq.filter((f) => f.topic === topic.id);
          if (!items.length) return null;
          return (
            <section
              key={topic.id}
              className="landing-section"
              aria-labelledby={`topic-${topic.id}`}
            >
              <div className="landing-container">
                <h2 id={`topic-${topic.id}`}>{topic.title.en}</h2>
                <dl className="landing-faq">
                  {items.map((f) => (
                    <div key={f.id} id={f.id}>
                      <dt>{f.q.en}</dt>
                      <dd>{f.a.en}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </section>
          );
        })}

        <section className="landing-section landing-section--tight" aria-label="Order">
          <div className="landing-container landing-partners">
            <h2>Ready to order?</h2>
            <Link href={CUSTOMER_LOGIN} className="landing-btn landing-btn--primary">
              Order food
            </Link>
          </div>
        </section>
      </main>

      <LandingFooter settings={settings} />
    </div>
  );
}
