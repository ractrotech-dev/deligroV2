import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { PrivacyCenter } from "@/components/privacy/privacy-center";
import { requireRole } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function RiderPrivacyPage() {
  const profile = await requireRole("driver");
  return (
    <>
      <header className="mb-4 flex items-center gap-3">
        <Link href="/driver/profile" aria-label="Back to profile" className="press grid size-11 place-items-center rounded-full border border-line bg-surface">
          <ChevronLeft className="size-5" />
        </Link>
        <h1 className="text-lg font-extrabold tracking-tight">Privacy &amp; security</h1>
      </header>
      <PrivacyCenter profile={profile} />
    </>
  );
}
