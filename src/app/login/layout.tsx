import type { Metadata } from "next";

// robots.txt already disallows /login, but a disallowed page can still be listed
// as a bare URL; noindex is what actually keeps the sign-in door out of results.
export const metadata: Metadata = { robots: { index: false, follow: true } };

export default function LoginLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
