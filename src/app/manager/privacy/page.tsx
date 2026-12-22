import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { PrivacyCenter } from "@/components/privacy/privacy-center";
import { requireRole } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ManagerPrivacyPage() {
  const profile = await requireRole(["manager", "admin"]);
  return (
    <div className="mx-auto max-w-2xl">
      <header className="mb-4 flex items-center gap-3">
        <Link href="/manager" aria-label="Back to orders" className="press grid size-11 place-items-center rounded-full border border-line bg-surface">
          <ChevronLeft className="size-5" />
        </Link>
        <h1 className="text-lg font-extrabold tracking-tight">Privacy &amp; security</h1>
      </header>
      <PrivacyCenter profile={profile} surface="manager" />
    </div>
  );
}
