import type { Metadata } from "next";
import Link from "next/link";
import { listRetentionPolicies, type RetentionPolicy } from "@/lib/data-access/privacy";
import { CONSENTS } from "@/lib/privacy/consent";
import { NOT_REQUESTED, permissionsFor } from "@/lib/privacy/permissions";
import { RECIPIENTS, recipientNames } from "@/lib/privacy/recipients";
import { keptFor } from "@/lib/privacy/retention-text";
import { ORDER_SHARING, PAYMENT_PRIVACY, PRIVACY_PROMISE } from "@/lib/privacy/sharing";
import type { PrivacyRole } from "@/lib/privacy/types";
import { httpsOnly } from "@/lib/legal-links";
import { getSettings } from "@/lib/settings";
import { LandingFooter, LandingNav } from "../welcome/landing-chrome";
import "../welcome/landing.css";

/**
 * How Deligro uses information: public, for everyone who uses any of the apps, and the
 * address Google Play asks for. Written from the registry (lib/privacy), so it describes
 * what the software does. It is not a lawyer's policy: when an admin adds a link to one
 * (Settings → Legal), this page points to it.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "How Deligro uses your information",
  description: "What the Deligro apps ask for and why, who receives it, how long it is kept, and how to get a copy or close your account.",
  alternates: { canonical: "/privacy" },
};

const APPS: { role: PrivacyRole; title: string }[] = [
  { role: "customer", title: "If you order food" },
  { role: "vendor", title: "If you run a restaurant or shop" },
  { role: "rider", title: "If you deliver" },
  { role: "manager", title: "If you work for Deligro" },
];

export default async function PublicPrivacyPage() {
  const [settings, retention] = await Promise.all([
    getSettings(),
    listRetentionPolicies().catch((): RetentionPolicy[] => []),
  ]);
  const legal = httpsOnly(settings.privacyPolicyUrl);
  const companies = Object.values(RECIPIENTS).filter((r) => r.thirdParty);

  return (
    <div className="landing">
      <a className="landing-skip" href="#main">
        Skip to content
      </a>
      <LandingNav current="privacy" />
      <main id="main">
        <section className="landing-section" aria-labelledby="privacy-title" style={{ paddingTop: "7rem" }}>
          <div className="landing-container">
            <h1 id="privacy-title">How Deligro uses your information</h1>
            <p className="landing-lead">{PRIVACY_PROMISE}</p>
            {legal ? (
              <p>
                <a className="landing-link" href={legal}>
                  Read the privacy policy
                </a>
              </p>
            ) : null}
          </div>
        </section>

        <Part id="orders" title="When you order">
          <Row term="Sharing">
            {ORDER_SHARING} The restaurant sees your items, name and note, and your number and address while the order is
            open. The delivery partner sees your name, address, map pin, note and number after accepting it.
          </Row>
          <Row term="Following the delivery">
            You see where the delivery partner is only while they carry your order. Their position is erased when the
            delivery ends.
          </Row>
          <Row term="Paying">{PAYMENT_PRIVACY}</Row>
        </Part>

        {APPS.map((app) => (
          <Part key={app.role} id={app.role} title={app.title}>
            {permissionsFor(app.role).map((p) => (
              <Row key={p.id} term={`${p.feature}${p.optional ? " (optional)" : ""}`}>
                {p.disclosure.summary} {p.disclosure.why} {p.disclosure.when} {p.disclosure.sent}{" "}
                {p.disclosure.recipients.length ? `Received by: ${recipientNames(p.disclosure.recipients).join(", ")}. ` : ""}
                {p.disclosure.kept} {p.disclosure.ifDenied} {p.disclosure.alternative}
              </Row>
            ))}
          </Part>
        ))}

        <Part id="never" title="What Deligro never asks your phone for">
          {NOT_REQUESTED.map((n) => (
            <Row key={n.id} term={n.label}>
              {n.why}
            </Row>
          ))}
        </Part>

        <Part id="choices" title="Offers, advertising and measurement">
          {CONSENTS.map((c) => (
            <Row key={c.purpose} term={c.title}>
              {c.summary} {c.detail} {c.inUse ? "It is off until you switch it on in Privacy & security." : ""}
            </Row>
          ))}
        </Part>

        <Part id="companies" title="Companies that work for Deligro">
          {companies.map((r) => (
            <Row key={r.id} term={r.name}>
              {r.does}. Receives: {r.receives}.
            </Row>
          ))}
        </Part>

        {retention.length ? (
          <Part id="kept" title="How long it is kept">
            {retention.map((r) => (
              <Row key={r.key} term={r.label}>
                {keptFor(r)}
              </Row>
            ))}
          </Part>
        ) : null}

        <Part id="yours" title="Your information is yours">
          <Row term="See it and take a copy">Open Profile → Privacy &amp; security in your app, then Download my information.</Row>
          <Row term="Change your mind">Every permission and choice can be switched off there or in your phone&apos;s settings.</Row>
          <Row term="Close your account">
            <Link className="landing-link" href="/delete-account">
              How to close your account
            </Link>
          </Row>
        </Part>
      </main>
      <LandingFooter settings={settings} />
    </div>
  );
}

function Part({ id, title, children }: Readonly<{ id: string; title: string; children: React.ReactNode }>) {
  return (
    <section className="landing-section" aria-labelledby={`${id}-title`} id={id}>
      <div className="landing-container">
        <h2 id={`${id}-title`}>{title}</h2>
        <dl className="landing-faq">{children}</dl>
      </div>
    </section>
  );
}

function Row({ term, children }: Readonly<{ term: string; children: React.ReactNode }>) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}
