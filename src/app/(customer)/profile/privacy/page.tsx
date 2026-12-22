import { ProfileSubpage } from "@/components/profile/profile-subpage";
import { PrivacyCenter } from "@/components/privacy/privacy-center";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Privacy & security. What it says comes from lib/privacy; see PrivacyCenter. */
export default async function PrivacyPage() {
  const profile = await requireUser();
  return (
    <ProfileSubpage title="Privacy & security">
      <section className="mb-6">
        <h2 className="mb-2 px-1 text-[15px] font-bold text-ink">How you sign in</h2>
        <p className="card p-4 text-[13px] leading-relaxed text-muted">
          With a one-time code sent to your phone, never a password. Keep your number current: whoever receives its
          messages can sign in.
        </p>
      </section>
      <PrivacyCenter profile={profile} />
    </ProfileSubpage>
  );
}
