"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { GUEST_COOKIE, GUEST_MAX_AGE } from "./guest";
import { customerLanding } from "./portals";

/**
 * "Explore as guest" — latch the guest cookie and drop the visitor into the
 * main feed. httpOnly so only the server (proxy + server components) reads it;
 * the client never needs to.
 */
export async function continueAsGuest(form?: FormData) {
  // No role check (AGENTS.md rule 3): this is the door for people with no
  // account, and all it grants is the browse-only guest flag. The destination
  // is the page the proxy bounced them from, passed through customerLanding so
  // it can only be a same-origin customer page — never an open redirect, never
  // an operator portal.
  const raw = form?.get("next");
  const target = customerLanding(typeof raw === "string" ? raw : null);
  const store = await cookies();
  store.set(GUEST_COOKIE, "1", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: GUEST_MAX_AGE,
  });
  redirect(target);
}

