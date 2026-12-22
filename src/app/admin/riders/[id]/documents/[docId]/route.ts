import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { logOpsAction } from "@/lib/data-access/ops-audit";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { adminDocumentUrl } from "@/lib/data-access/admin-rider-profile";

/**
 * GET /admin/riders/:id/documents/:docId — open one of the rider's documents
 * (history included) through a fresh 10-minute signed link.
 *
 * The Documents tab shows images inline from links made when the page
 * rendered; this is the "Open" button, so a page left open past ten minutes
 * still works. PDFs open here in the browser's own viewer: the console's CSP
 * (`frame-src`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`) does not let
 * a storage URL be framed inside the page, and widening it for this is not
 * worth what it would open.
 *
 * Admin only (the role check is the first statement), 60 opens a minute per
 * admin; a document that is not
 * this rider's answers 404 like one that does not exist. The redirect is never
 * cached and sends no referrer.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const admin = await requireRole("admin");
  // Each open signs a storage URL: 60 a minute is browsing, not harvesting.
  const limit = await rateLimit(`rider-doc-view:${admin.id}`, 60, 60_000);
  if (!limit.ok) return tooManyRequests(limit);
  const { id, docId } = await params;
  const url = isSupabaseConfigured ? await adminDocumentUrl(id, docId) : null;
  // Recorded before it opens: a failed record stops the redirect.
  if (url) await logOpsAction({ action: "rider.document_view", actorId: admin.id, entityType: "rider", entityId: id, after: { documentId: docId } });
  if (!url) return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return NextResponse.redirect(url, {
    status: 303,
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
