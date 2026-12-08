"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ChevronLeft, ChevronDown, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils/cn";
import { focusOnMount } from "@/lib/utils/focus";
import { useT } from "@/components/providers/lang-provider";
import { clearLocationCache } from "@/stores/location-store";
import type { T } from "@/lib/i18n/lang";

type Step = "phone" | "code";
type Variant = "card" | "onboarding";
const CODE_LEN = 6;

/**
 * Phone-OTP login. Requests a code (Renflair SMS via our API), then verifies it
 * and exchanges the returned magic-link token for a real Supabase session.
 *
 * `next` is where a successful sign-in lands — the caller decides that (the
 * customer door sends you into the app, the vendor door into /vendor). This
 * component never re-routes on role.
 *
 * Two layouts share one logic core:
 *   - "card"        centred block, button under the input
 *   - "onboarding"  full-height screen with the primary CTA pinned to the
 *                   bottom and a country prefix beside the field — the
 *                   standard mobile sign-up shape used in the entry flow.
 */
export function OtpLogin({
  next = "/",
  heading: headingProp,
  sub: subProp,
  variant = "card",
  footer,
  legal,
}: Readonly<{
  next?: string;
  heading?: string;
  sub?: string;
  variant?: Variant;
  /** Optional node under the primary CTA (onboarding variant), e.g. a partner link. */
  footer?: React.ReactNode;
  /** Published terms and privacy links (Admin → Settings), https only, or null. */
  legal?: LegalLinks;
}>) {
  const router = useRouter();
  // Customer screens sit inside LangProvider; operator screens don't, and get
  // English from the context default.
  const t = useT();
  const heading =
    headingProp ?? t("Log in to continue", "जारी रखने के लिए लॉग इन करें");
  const sub =
    subProp ??
    t("We'll text you a one-time code.", "हम आपको एक ओटीपी भेजेंगे।");
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  // A send limit the server reported (hourly, daily, or per network). Unlike
  // the 30s cooldown it can last hours, so it is remembered across reloads —
  // closing and reopening the app must not make it look like sending works.
  const blockRaw = useSyncExternalStore(subscribeBlock, getBlockRaw, () => null);
  const now = useSyncExternalStore(subscribeBlock, getClock, () => 0);
  const block = useMemo(() => parseBlock(blockRaw), [blockRaw]);
  const [remainingToday, setRemainingToday] = useState<number | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const onboarding = variant === "onboarding";

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const blocked = activeBlock(block, now, phone);

  useEffect(() => {
    if (step === "code") codeRef.current?.focus();
  }, [step]);

  async function requestCode() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/auth/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        if (data.error === "cooldown") setCooldown(data.retryAfter ?? 30);
        if (isSendLimit(data.error) && data.retryAfter) {
          const next: SendBlock = {
            kind: data.error,
            until: Date.now() + data.retryAfter * 1000,
            phone: data.error === "rate_limited" ? null : phone,
          };
          saveBlock(next);
          setError(null);
          return;
        }
        setError(errorText(t, data.error));
        return;
      }
      setDevCode(data.devCode ?? null);
      setRemainingToday(
        typeof data.remainingToday === "number" ? data.remainingToday : null,
      );
      setCooldown(30);
      setStep("code");
    } catch {
      setError(
        t(
          "Network error — please try again.",
          "नेटवर्क में दिक्कत है — फिर से कोशिश करें।",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/auth/otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, code }),
      });
      const data = await readJson(res);
      if (!res.ok || !data.tokenHash) {
        setError(errorText(t, data.error));
        return;
      }

      const supabase = createClient();
      const { error: sErr } = await supabase.auth.verifyOtp({
        token_hash: data.tokenHash,
        type: "email",
      });
      if (sErr) {
        setError(
          t(
            "Could not sign you in. Try again.",
            "लॉग इन नहीं हो पाया। फिर से कोशिश करें।",
          ),
        );
        return;
      }

      // Go where this door leads — the caller already resolved that. This used
      // to look the account's role up and reroute, which is exactly how a
      // customer sign-in could end up on the admin console.
      // A new session on this device: do not carry the previous one's place in.
      clearLocationCache();
      router.push(next);
      router.refresh();
    } catch {
      setError(
        t(
          "Network error — please try again.",
          "नेटवर्क में दिक्कत है — फिर से कोशिश करें।",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  const ctaClass =
    "press flex h-12 w-full items-center justify-center gap-2 rounded-full bg-accent text-[16px] font-bold text-[var(--on-accent)] shadow-[var(--glow-accent)] disabled:opacity-50";

  const limitNotice = blocked ? (
    <LimitNotice>{limitText(t, blocked)}</LimitNotice>
  ) : null;
  const errorNotice = error ? <ValidationError>{error}</ValidationError> : null;
  const waitLabel = waitLabelText(t, blocked, now);

  // ---- Phone step ----
  if (step === "phone") {
    const field = (
      <PhoneField
        phone={phone}
        setPhone={setPhone}
        onSubmit={requestCode}
        autoFocus={onboarding}
        t={t}
      />
    );

    const terms = <Terms onboarding={onboarding} t={t} legal={legal} />;

    const continueLabel = blocked ? waitLabel : t("Continue", "आगे बढ़ें");
    const cta = (
      <button
        onClick={requestCode}
        disabled={busy || !phone || !!blocked}
        className={ctaClass}
      >
        {busy ? <Loader2 className="size-5 animate-spin" /> : continueLabel}
      </button>
    );

    if (onboarding) {
      return (
        <div className="flex min-h-full w-full flex-col">
          <div className="mt-2">
            <h1 className="text-[23px] font-extrabold tracking-tight">
              {heading}
            </h1>
            <p className="mt-1.5 text-sm text-muted">{sub}</p>
            <div className="mt-6">{field}</div>
            {limitNotice}
            {errorNotice}
          </div>
          <div className="mt-auto space-y-4 pt-8">
            {terms}
            {cta}
            {footer}
          </div>
        </div>
      );
    }

    return (
      <div key="phone" className="animate-fade-in w-full max-w-sm">
        <h1 className="text-center text-[23px] font-extrabold tracking-tight">
          {heading}
        </h1>
        <p className="mt-1.5 text-center text-sm text-muted">{sub}</p>
        <div className="mt-6">{field}</div>
        {limitNotice}
        {errorNotice}
        <div className="mt-4">{cta}</div>
        {terms}
      </div>
    );
  }

  // ---- Code step ----
  const codeHeading = t("Enter the OTP", "ओटीपी डालें");
  const codeSent = t(
    `We sent an OTP to +91 ${phone}`,
    `+91 ${phone} पर ओटीपी भेजा गया है`,
  );
  const codeBoxes = (
    <div className="relative mt-6">
      <input
        ref={codeRef}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={CODE_LEN}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
        onKeyDown={(e) =>
          e.key === "Enter" && code.length === CODE_LEN && verifyCode()
        }
        className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
        aria-label={t("Enter 6-digit OTP", "6 अंकों का ओटीपी डालें")}
      />
      <div className="flex gap-2">
        {Array.from({ length: CODE_LEN }).map((_, i) => {
          const active =
            i === code.length ||
            (i === CODE_LEN - 1 && code.length === CODE_LEN);
          return (
            <div
              key={i}
              className={cn(
                "grid h-12 flex-1 place-items-center rounded-xl text-xl font-extrabold tabular-nums transition-colors",
                code[i] ? "border border-line bg-surface" : "bg-surface-2",
                active && "border-2 border-ink bg-surface",
              )}
            >
              {code[i] ?? ""}
            </div>
          );
        })}
      </div>
    </div>
  );

  const back = (
    <button
      onClick={() => {
        setStep("phone");
        setCode("");
        setError(null);
      }}
      aria-label={t("Change number", "नंबर बदलें")}
      className="press -ml-1 mb-3 grid size-9 place-items-center rounded-full text-ink"
    >
      <ChevronLeft className="size-6" />
    </button>
  );

  const devHint = devCode ? (
    <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-center text-xs text-muted">
      {t("Dev mode — your code is", "डेव मोड — आपका ओटीपी है")}{" "}
      <span className="text-data font-bold text-ink">{devCode}</span>
    </p>
  ) : null;

  const resendLabel = blocked ? waitLabel : resendText(t, cooldown);
  const resend = (
    <div className="mt-4 text-center text-sm">
      <button
        className="font-bold text-accent-ink disabled:text-muted"
        disabled={cooldown > 0 || busy || !!blocked}
        onClick={requestCode}
      >
        {resendLabel}
      </button>
    </div>
  );

  // Heads-up before the daily cap bites, so the last few sends aren't wasted
  // on impatient taps. Hidden once the cap is hit — the red notice says it all.
  const remainingHint =
    !blocked && remainingToday !== null && remainingToday <= 2 ? (
      <p className="mt-3 rounded-xl bg-pop/20 px-3 py-2 text-center text-[13px] font-semibold text-pop-ink">
        {remainingText(t, remainingToday)}
      </p>
    ) : null;

  const verifyCta = (
    <button
      onClick={verifyCode}
      disabled={busy || code.length !== CODE_LEN}
      className={ctaClass}
    >
      {busy ? (
        <Loader2 className="size-5 animate-spin" />
      ) : (
        t("Verify & continue", "जाँचें और आगे बढ़ें")
      )}
    </button>
  );

  if (onboarding) {
    return (
      <div className="flex min-h-full w-full flex-col">
        <div className="mt-2">
          {back}
          <h1 className="text-[23px] font-extrabold tracking-tight">
            {codeHeading}
          </h1>
          <p className="mt-1.5 text-sm text-muted">{codeSent}</p>
          {codeBoxes}
          {devHint}
          {remainingHint}
          {limitNotice}
          {errorNotice}
        </div>
        <div className="mt-auto space-y-1 pt-8">
          {verifyCta}
          {resend}
          {footer}
        </div>
      </div>
    );
  }

  return (
    <div key="code" className="animate-slide-up w-full max-w-sm">
      {back}
      <h1 className="text-[23px] font-extrabold tracking-tight">
        {codeHeading}
      </h1>
      <p className="mt-1.5 text-sm text-muted">{codeSent}</p>
      {codeBoxes}
      {devHint}
      {remainingHint}
      {limitNotice}
      {errorNotice}
      <div className="mt-4">{verifyCta}</div>
      {resend}
    </div>
  );
}

/** The mobile-number field, with its fixed +91 prefix. */
function PhoneField({
  phone,
  setPhone,
  onSubmit,
  autoFocus,
  t,
}: Readonly<{
  phone: string;
  setPhone: (phone: string) => void;
  onSubmit: () => void;
  autoFocus: boolean;
  t: T;
}>) {
  return (
    <div className="flex w-full gap-2">
      {/* Country prefix — India-only for now, styled as a selector to match
          the two-field sign-up shape. */}
      <span className="flex h-12 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-2 px-3 text-[14px] font-bold">
        🇮🇳 +91 <ChevronDown className="size-4 text-muted" />
      </span>
      <input
        type="tel"
        inputMode="numeric"
        autoComplete="tel"
        value={phone}
        onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
        onKeyDown={(e) => e.key === "Enter" && phone && onSubmit()}
        className="h-12 min-w-0 flex-1 rounded-xl border border-line bg-surface-2 px-3.5 text-[14px] font-semibold outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
        placeholder={t("Mobile number", "मोबाइल नंबर")}
        ref={autoFocus ? focusOnMount : undefined}
      />
    </div>
  );
}

export type LegalLinks = { termsUrl: string | null; privacyUrl: string | null };

/**
 * The line under the phone field. It used to say "By continuing you agree to
 * Deligro's Terms & Conditions and Privacy Policy" with no links, while neither
 * document existed. Now the agreement is claimed only for documents an admin
 * has published (Admin → Settings → legal links), and each one is a link.
 */
function Terms({
  onboarding,
  t,
  legal,
}: Readonly<{ onboarding: boolean; t: T; legal?: LegalLinks }>) {
  const link = "font-semibold text-ink underline underline-offset-2";
  const terms = legal?.termsUrl ? (
    <a href={legal.termsUrl} target="_blank" rel="noopener noreferrer" className={link}>
      {t("Terms", "शर्तें")}
    </a>
  ) : null;
  const privacy = legal?.privacyUrl ? (
    <a href={legal.privacyUrl} target="_blank" rel="noopener noreferrer" className={link}>
      {t("Privacy Policy", "प्राइवेसी पॉलिसी")}
    </a>
  ) : null;
  return (
    <p
      className={cn(
        "text-xs leading-relaxed text-muted",
        onboarding ? "text-left" : "mt-5 text-center",
      )}
    >
      {terms || privacy ? (
        <>
          {t("By continuing you agree to Deligro's", "आगे बढ़ने पर आप Deligro की")}{" "}
          {terms}
          {terms && privacy ? ` ${t("and", "और")} ` : null}
          {privacy}
          {t(".", " मानते हैं।")}{" "}
        </>
      ) : null}
      {t("We'll text you a one-time code.", "हम आपको एक ओटीपी भेजेंगे।")}
    </p>
  );
}

/** Shared Bolt-style validation message (red pill). */
function ValidationError({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <p className="mt-3 rounded-xl bg-deal-soft px-3 py-2.5 text-center text-sm font-medium text-deal">
      {children}
    </p>
  );
}

/**
 * A send limit reached — red, with an icon, and louder than a typo message:
 * this one means "stop pressing the button", not "fix the field".
 */
function LimitNotice({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <p
      role="alert"
      className="mt-3 flex items-start gap-2 rounded-xl border border-deal/40 bg-deal-soft px-3 py-2.5 text-left text-sm font-semibold text-deal"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

type SendLimit = "too_many" | "daily_limit" | "rate_limited";

interface SendBlock {
  kind: SendLimit;
  /** Epoch ms when sending is allowed again. */
  until: number;
  /** The number it binds, or null for the per-network limit. */
  phone: string | null;
}

function isSendLimit(code?: string): code is SendLimit {
  return code === "too_many" || code === "daily_limit" || code === "rate_limited";
}

/**
 * The block that applies to this number now, if any. Per-number limits only
 * bind the number they were hit on; the per-network one binds every number
 * typed on this device.
 */
function activeBlock(
  block: SendBlock | null,
  now: number,
  phone: string,
): SendBlock | null {
  return block && block.until > now && (block.phone === null || block.phone === phone)
    ? block
    : null;
}

/* ------------------------------------------------------------
   The remembered block, as an external store.

   `useSyncExternalStore` rather than state set inside an effect — the same
   choice, for the same reasons, as the console's `Ago` clock: localStorage is
   an external source, the server has no answer (so it renders "not blocked"
   and hydration matches), and the countdown needs a clock that ticks.
   ------------------------------------------------------------ */

const BLOCK_KEY = "deligro.otp-block";
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
/** undefined = storage not read yet this page load. */
let blockRaw: string | null | undefined;
let clock = 0;

function parseBlock(raw: string | null): SendBlock | null {
  if (!raw) return null;
  try {
    const b = JSON.parse(raw) as SendBlock;
    return isSendLimit(b.kind) && typeof b.until === "number" ? b : null;
  } catch {
    return null;
  }
}

function notify(): void {
  for (const listener of listeners) listener();
}

function getBlockRaw(): string | null {
  if (blockRaw === undefined) {
    try {
      blockRaw = localStorage.getItem(BLOCK_KEY);
    } catch {
      blockRaw = null;
    }
    clock = Date.now();
    // Drop one that ran out while the app was closed.
    const b = parseBlock(blockRaw);
    if (blockRaw && (!b || b.until <= clock)) {
      blockRaw = null;
      try {
        localStorage.removeItem(BLOCK_KEY);
      } catch {}
    }
  }
  return blockRaw;
}

function getClock(): number {
  getBlockRaw();
  return clock;
}

function subscribeBlock(onChange: () => void): () => void {
  listeners.add(onChange);
  if (!timer) {
    // Moves only while a block is live, so an unblocked login screen does not
    // re-render every second for nothing.
    timer = setInterval(() => {
      if (!blockRaw) return;
      clock = Date.now();
      const b = parseBlock(blockRaw);
      if (!b || b.until <= clock) saveBlock(null);
      else notify();
    }, 1000);
  }
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

function saveBlock(block: SendBlock | null): void {
  blockRaw = block ? JSON.stringify(block) : null;
  clock = Date.now();
  try {
    if (blockRaw) localStorage.setItem(BLOCK_KEY, blockRaw);
    else localStorage.removeItem(BLOCK_KEY);
  } catch {
    // Private mode / storage off: the block still holds for this visit, and the
    // server enforces it regardless.
  }
  notify();
}

/** "4:30 pm" in India time — the clock the user's phone is showing. */
function clockText(epochMs: number): string {
  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  }).format(epochMs);
}

/** A short wait for the button: "35s", "12 min", "1 h 20 min". */
function waitText(totalSeconds: number, lang: "en" | "hi"): string {
  const s = Math.max(0, totalSeconds);
  if (s < 60) return lang === "hi" ? `${s} सेकंड` : `${s}s`;
  const mins = Math.ceil(s / 60);
  if (mins < 60) return lang === "hi" ? `${mins} मिनट` : `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (lang === "hi") return m ? `${h} घंटे ${m} मिनट` : `${h} घंटे`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** The resend link while no send limit is in force. */
function resendText(t: T, cooldown: number): string {
  if (cooldown > 0) {
    return t(
      `Resend OTP in ${cooldown}s`,
      `${cooldown} सेकंड में दोबारा भेजें`,
    );
  }
  return t("Resend OTP", "ओटीपी दोबारा भेजें");
}

/** Heads-up as the daily cap approaches. */
function remainingText(t: T, remainingToday: number): string {
  if (remainingToday === 0) {
    return t(
      "That was your last OTP for today.",
      "यह आज का आपका आख़िरी ओटीपी था।",
    );
  }
  const requestsWord = remainingToday === 1 ? "request" : "requests";
  return t(
    `${remainingToday} more OTP ${requestsWord} left today.`,
    `आज आप ${remainingToday} और ओटीपी माँग सकते हैं।`,
  );
}

/** "Try again in 12 min" — what the send buttons say while a block holds. */
function waitLabelText(t: T, blocked: SendBlock | null, now: number): string {
  const waitLeft = blocked ? Math.ceil((blocked.until - now) / 1000) : 0;
  return t(
    `Try again in ${waitText(waitLeft, "en")}`,
    `${waitText(waitLeft, "hi")} बाद कोशिश करें`,
  );
}

function limitText(t: T, block: SendBlock): string {
  if (block.kind === "daily_limit") {
    return t(
      "You've reached today's OTP limit. Please try again tomorrow.",
      "आज के ओटीपी की सीमा पूरी हो गई। कल फिर से कोशिश करें।",
    );
  }
  const at = clockText(block.until);
  return t(
    `Too many OTP requests. Please try again after ${at}.`,
    `बहुत ज़्यादा ओटीपी माँगे गए। ${at} के बाद फिर से कोशिश करें।`,
  );
}

interface OtpResponse {
  error?: string;
  retryAfter?: number;
  devCode?: string;
  tokenHash?: string;
  remainingToday?: number;
}

async function readJson(res: Response): Promise<OtpResponse> {
  const text = await res.text();
  if (!text) return { error: res.ok ? undefined : "server_error" };
  try {
    return JSON.parse(text) as OtpResponse;
  } catch {
    return { error: "server_error" };
  }
}

function errorText(t: T, code?: string): string {
  switch (code) {
    case "invalid_phone":
      return t("Enter a valid mobile number.", "सही मोबाइल नंबर डालें।");
    case "account_suspended":
      return t(
        "This account has been suspended. Contact Deligro support for help.",
        "यह अकाउंट निलंबित है। मदद के लिए Deligro सहायता से संपर्क करें।",
      );
    case "invalid":
      return t(
        "That OTP isn't right. Try again.",
        "ओटीपी गलत है। फिर से डालें।",
      );
    case "expired":
      return t(
        "OTP expired — request a new one.",
        "ओटीपी की समय सीमा खत्म हो गई — नया ओटीपी मँगाएँ।",
      );
    case "locked":
      return t(
        "Too many tries. Request a new OTP.",
        "बहुत बार गलत ओटीपी डाला गया। नया ओटीपी मँगाएँ।",
      );
    case "cooldown":
      return t(
        "Please wait a moment before resending.",
        "दोबारा भेजने से पहले थोड़ा रुकें।",
      );
    case "daily_limit":
      return t(
        "You've reached today's OTP limit. Please try again tomorrow.",
        "आज के ओटीपी की सीमा पूरी हो गई। कल फिर से कोशिश करें।",
      );
    case "too_many":
    case "rate_limited":
      return t(
        "Too many requests. Try again later.",
        "बहुत ज़्यादा कोशिशें हो गईं। थोड़ी देर बाद कोशिश करें।",
      );
    case "sms_unavailable":
    case "otp_misconfigured":
    case "backend_not_configured":
      return t(
        "Sign-in is temporarily unavailable. Please try again later.",
        "अभी लॉग इन नहीं हो पा रहा। थोड़ी देर बाद कोशिश करें।",
      );
    case "server_error":
      return t(
        "Server error — please try again.",
        "सर्वर में दिक्कत है — फिर से कोशिश करें।",
      );
    default:
      return t(
        "Something went wrong. Please try again.",
        "कुछ गड़बड़ हो गई। फिर से कोशिश करें।",
      );
  }
}
