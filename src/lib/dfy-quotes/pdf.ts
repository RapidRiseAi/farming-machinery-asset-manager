import { Pdf } from "@/lib/pdf/doc";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { calculateQuote, type QuoteDraft } from "./model";
import { decimal, lineDetail, taxLabel, totals } from "./presentation";

export async function quotePdf(q: QuoteDraft, locale: Lang, issued: string) {
  const r = calculateQuote(q);
  const label = (key: string) => t("dfy." + key, locale);
  const doc = await Pdf.create(label("pdfTitle"));
  const safe = (s: string) => s.replace(/\S{34}/gu, "$& ");
  doc.header(
    [issued, q.validUntil ? `${label("validUntil")} ${q.validUntil}` : ""]
      .filter(Boolean)
      .join("   /   "),
  );
  doc.text(safe(q.customer), { size: 14, bold: true, gap: 3 });
  if (q.contact) doc.text(safe(q.contact));
  if (q.reference) doc.text(safe(q.reference));
  doc.text(
    `${r.assets} ${label("assetCount")}    /    ${label("rate")}    /    ${taxLabel(q, locale)}`,
    { gap: 5 },
  );
  doc.totalBlock(
    label("monthlyTotal"),
    rands(r.standard.grossCents),
    q.discountPercent
      ? `${label("introTotal")}   ${rands(r.introductory.grossCents)} × ${q.discountMonths} ${label("duration")}`
      : undefined,
  );
  doc.table(
    [label("summary"), label("amount")],
    totals(q, r, locale).map(([k, v]) => [k, rands(v)]),
    [388, 111],
    [false, true],
  );
  doc.text(label("appIncluded"), { gap: 5 });
  if (q.requirements) doc.text(safe(q.requirements), { gap: 5 });
  for (const once of [false, true]) {
    const lines = r.lines.filter((l) => l.oneOff === once),
      extras = r.extras.filter((e) => (e.frequency === "once") === once);
    if (!lines.length && !extras.length) continue;
    doc.reserve(88);
    doc.heading(
      label(once ? "oneOff" : "monthly") +
        "    /    " +
        decimal(once ? r.setupMinutes : r.monthlyMinutes) +
        " min",
    );
    for (const l of lines) {
      doc.reserve(l.scope || l.title.length > 70 ? 70 : 40);
      doc.text(`${safe(l.title)}    /    ${rands(l.cents)}`, { bold: true });
      doc.text(lineDetail(l, q, locale), { size: 9, gap: 7 });
      if (l.scope) doc.text(safe(l.scope), { size: 9, gap: 4 });
    }
    for (const e of extras)
      doc.text(
        `${safe(e.label)}    /    ${decimal(e.quantity)} × ${rands(e.unitCents)} = ${rands(e.cents)}`,
        { gap: 4 },
      );
  }
  doc.reserve(70);
  doc.hr();
  for (const key of ["serviceHours", "exclusions"] as const)
    if (q[key]) {
      doc.text(label(key), { bold: true });
      doc.text(safe(q[key]), { size: 9, gap: 5 });
    }
  if (
    q.lines.some((l) => ["weekly", "yearly", "quarterly"].includes(l.frequency))
  )
    doc.text(label("basisNote"), { size: 9, gap: 4 });
  doc.text(label("estimateNote"), { size: 9 });
  return doc.save();
}
