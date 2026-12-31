import { attachmentDownload } from "@/lib/attachment-download";

export const dynamic = "force-dynamic";

/** One finance document (a signed agreement, a lease, a policy schedule), for an owner or a manager of its farm (20261028110200). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return attachmentDownload(id, {
    parents: ["finance_agreement", "asset_contract"], bucket: "finance-docs", where: "finance:document", name: "finance-document",
  });
}
