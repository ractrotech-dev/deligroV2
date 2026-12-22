import { PrivacyCenter } from "@/components/privacy/privacy-center";
import { VendorHero } from "@/components/vendor/vendor-ui";
import { requireVendorAccess } from "@/lib/auth/vendor-access";

export const dynamic = "force-dynamic";

export default async function VendorPrivacyPage() {
  const profile = await requireVendorAccess();
  return (
    <>
      <VendorHero title="Privacy & security" subtitle="What the app may ask for, who receives it, and your own information." />
      <div className="max-w-2xl">
        <PrivacyCenter profile={profile} surface="vendor" />
      </div>
    </>
  );
}
