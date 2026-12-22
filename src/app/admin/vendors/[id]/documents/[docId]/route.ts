import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { logOpsAction } from "@/lib/data-access/ops-audit";
import { signedDocumentUrl, vendorDocumentPath } from "@/lib/data-access/vendor-documents";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { isSupabaseConfigured } from "@/lib/supabase/config";

/**
 * GET /admin/vendors/:id/documents/:docId: open one of the shop's legal documents.
 *
 * Who opened it is written to the audit log first; if that fails, nothing opens. The link
 * lasts a minute, is never cached and sends no referrer.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const admin = await requireRole("admin");
  const limit = await rateLimit(`vendor-doc-view:${admin.id}`, 60, 60_000);
  if (!limit.ok) return tooManyRequests(limit);
  const { id, docId } = await params;
  const path = isSupabaseConfigured ? await vendorDocumentPath(id, docId) : null;
  if (!path) return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  await logOpsAction({ action: "vendor.document_view", actorId: admin.id, entityType: "vendor", entityId: id, after: { documentId: docId } });
  const url = await signedDocumentUrl(path, 60);
  if (!url) return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return NextResponse.redirect(url, {
    status: 303,
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
