import { getSettings } from "@/lib/settings";
import { httpsOnly } from "@/lib/legal-links";
import { LoginView } from "./login-view";

/**
 * The customer front door (see login-view.tsx). This server half reads only the
 * published terms and privacy links (anon-readable since 0081), so the sign-in
 * line can link them — and claims no agreement to documents that don't exist.
 * An unreadable settings row reads as "none published", never as a link.
 */
export default async function LoginPage() {
  const s = await getSettings();
  return (
    <LoginView
      legal={{ termsUrl: httpsOnly(s.termsUrl), privacyUrl: httpsOnly(s.privacyPolicyUrl) }}
    />
  );
}
