import type { Metadata } from "next";
import Link from "next/link";
import { getSettings } from "@/lib/settings";
import { waMeNumber } from "@/lib/utils/phone";
import { digits, LandingFooter, LandingNav } from "../welcome/landing-chrome";
import "../welcome/landing.css";

/** How to close an account, without having to sign in to read it. Google Play links here. */
export const metadata: Metadata = {
  title: "Close your Deligro account",
  description: "How to close your Deligro account, what is erased and what is kept.",
  alternates: { canonical: "/delete-account" },
};

export default async function DeleteAccountPage() {
  const s = await getSettings();
  return (
    <div className="landing">
      <a className="landing-skip" href="#main">
        Skip to content
      </a>
      <LandingNav current="privacy" />
      <main id="main">
        <section className="landing-section" aria-labelledby="close-title" style={{ paddingTop: "7rem" }}>
          <div className="landing-container">
            <h1 id="close-title">Close your Deligro account</h1>
            <p className="landing-lead">
              In any Deligro app or on this website: open Profile, then Privacy &amp; security, then Close my account.
            </p>
            <p>
              <Link href="/login?next=/profile/privacy" className="landing-btn landing-btn--primary">
                Sign in to close it
              </Link>
            </p>
          </div>
        </section>
        <section className="landing-section" aria-labelledby="what-title">
          <div className="landing-container">
            <h2 id="what-title">What happens</h2>
            <dl className="landing-faq">
              <div>
                <dt>Customers</dt>
                <dd>
                  After a waiting time, in which you can change your mind, Deligro erases your name, phone number, photo,
                  saved addresses, inbox, support messages and choices, and signs you out everywhere. If you have wallet
                  points, Deligro contacts you about them first.
                </dd>
              </div>
              <div>
                <dt>Restaurants, delivery partners and staff</dt>
                <dd>Deligro settles open money and cash with you first, then closes the account.</dd>
              </div>
              <div>
                <dt>What is kept</dt>
                <dd>
                  Orders, payments and settlements stay as business records. Yours no longer carry your name, number,
                  address or map pin. A review you wrote stays without your name.
                </dd>
              </div>
              {s.supportPhone || s.supportWhatsapp || s.supportEmail ? (
                <div>
                  <dt>Can&apos;t sign in?</dt>
                  <dd>
                    Ask Deligro support, from the number or email of your account:{" "}
                    {s.supportPhone ? <a className="landing-link" href={`tel:${digits(s.supportPhone)}`}>{s.supportPhone}</a> : null}{" "}
                    {s.supportWhatsapp ? (
                      <a className="landing-link" href={`https://wa.me/${waMeNumber(s.supportWhatsapp) ?? digits(s.supportWhatsapp)}`}>
                        WhatsApp {s.supportWhatsapp}
                      </a>
                    ) : null}{" "}
                    {s.supportEmail ? <a className="landing-link" href={`mailto:${s.supportEmail}`}>{s.supportEmail}</a> : null}
                  </dd>
                </div>
              ) : null}
            </dl>
          </div>
        </section>
      </main>
      <LandingFooter settings={s} />
    </div>
  );
}
