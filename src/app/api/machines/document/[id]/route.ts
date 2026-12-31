import { attachmentDownload } from "@/lib/attachment-download";

export const dynamic = "force-dynamic";

/** One of a vehicle's manuals. It could be uploaded and read by the assistant, and never opened again (31 Dec 2026). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return attachmentDownload(id, { parents: ["machine"], kind: "doc", bucket: "machine-docs", where: "machines:document", name: "manual" });
}
