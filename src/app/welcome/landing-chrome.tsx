import Link from "next/link";
import type { ReactNode } from "react";
import type { PlatformSettings } from "@/types";
import { CUSTOMER_LOGIN } from "@/lib/auth/portals";
import { httpsOnly } from "@/lib/legal-links";
import { waMeNumber } from "@/lib/utils/phone";

/**
 * Header and footer of Deligro's public pages (/welcome, /help). Both are
 * outside the customer app shell and reachable without a session.
 *
 * The footer carries what a stranger needs to trust a marketplace: who runs it,
 * where, how to reach them, and the terms. Each item shows only once an admin
 * has filled it in (Admin → Settings); nothing is invented, and an empty
 * setting hides its line rather than printing a placeholder.
 */

export function digits(s: string) {
  return s.replace(/[^\d]/g, "");
}


type FooterSettings = Pick<
  PlatformSettings,
  | "businessName"
  | "businessAddress"
  | "supportPhone"
  | "supportWhatsapp"
  | "supportEmail"
  | "termsUrl"
  | "privacyPolicyUrl"
>;

export function LandingNav({ current }: Readonly<{ current: "welcome" | "help" | "privacy" }>) {
  return (
    <header className="landing-nav">
      <nav className="landing-nav__pill" aria-label="Main">
        <Link href="/welcome" className="landing-nav__brand">
          Deligro
        </Link>
        <ul className="landing-nav__links">
          {current === "welcome" ? (
            <li>
              <a href="#open">Open now</a>
            </li>
          ) : null}
          <li>
            <Link href="/help" aria-current={current === "help" ? "page" : undefined}>
              Help
            </Link>
          </li>
          <li>
            <Link href="/portals">Partners</Link>
          </li>
        </ul>
        <Link href={CUSTOMER_LOGIN} className="landing-btn landing-btn--primary landing-btn--small">
          Order food
        </Link>
      </nav>
    </header>
  );
}

export function LandingFooter({
  settings: s,
  credit,
}: Readonly<{ settings: FooterSettings; credit?: ReactNode }>) {
  const terms = httpsOnly(s.termsUrl);
  const privacy = httpsOnly(s.privacyPolicyUrl);
  const contacts = [
    s.supportPhone && { label: `Call ${s.supportPhone}`, href: `tel:${digits(s.supportPhone)}` },
    s.supportWhatsapp && {
      label: `WhatsApp ${s.supportWhatsapp}`,
      href: `https://wa.me/${waMeNumber(s.supportWhatsapp) ?? digits(s.supportWhatsapp)}`,
    },
    s.supportEmail && { label: s.supportEmail, href: `mailto:${s.supportEmail}` },
  ].filter(Boolean) as { label: string; href: string }[];

  return (
    <footer className="landing-footer">
      <div className="landing-container">
        <p className="landing-footer__statement">Deligro</p>
        <div className="landing-footer__row">
          <ul className="landing-footer__links">
            <li>
              <Link href={CUSTOMER_LOGIN}>Sign in</Link>
            </li>
            <li>
              <Link href="/help">Help</Link>
            </li>
            <li>
              <Link href="/portals">Partner sign-in</Link>
            </li>
            <li>
              <Link href="/privacy">Your information</Link>
            </li>
            <li>
              <Link href="/delete-account">Close your account</Link>
            </li>
            {terms ? (
              <li>
                <a href={terms}>Terms</a>
              </li>
            ) : null}
            {privacy ? (
              <li>
                <a href={privacy}>Privacy policy</a>
              </li>
            ) : null}
          </ul>
          {s.businessAddress || contacts.length ? (
            <address className="landing-footer__credit" style={{ fontStyle: "normal" }}>
              {s.businessName ? <strong>{s.businessName}</strong> : null}
              {s.businessAddress ? (
                <>
                  <br />
                  {/* Typed in Admin → Settings across several lines; without
                      pre-line the line breaks collapse into one run of text. */}
                  <span style={{ whiteSpace: "pre-line" }}>{s.businessAddress}</span>
                </>
              ) : null}
              {contacts.map((c) => (
                <span key={c.href}>
                  <br />
                  <a href={c.href}>{c.label}</a>
                </span>
              ))}
            </address>
          ) : null}
          {credit ? <p className="landing-footer__credit">{credit}</p> : null}
        </div>
      </div>
    </footer>
  );
}
