import { EXPENSE_CATEGORIES, invoiceMoney, type ExpenseCategory } from "@/lib/expenses";
import { percentToBps } from "@/lib/format";
import { parseRandsToCents } from "@/lib/money";

/** What a form that asks for a supplier's invoice sent (components/expenses/invoice-parts.tsx), ready to store. */

const text = (fd: FormData, name: string) => String(fd.get(name) ?? "");

export function expenseCategory(fd: FormData, otherwise: ExpenseCategory = "other"): ExpenseCategory {
  const raw = text(fd, "category");
  return (EXPENSE_CATEGORIES as readonly string[]).includes(raw) ? (raw as ExpenseCategory) : otherwise;
}

/**
 * The amount before VAT and the VAT, or null when no amount can be read or its VAT is the whole of it. `paidCents` is a
 * total the server knows, with its VAT in it (a line of the bank statement): what the form says about the amount is then
 * not asked.
 */
export function expenseMoney(
  fd: FormData, { rateWhenNotAsked = 1500, paidCents }: { rateWhenNotAsked?: number; paidCents?: number } = {},
): { amount_cents: number; vat_cents: number; vat_rate_bps: number } | null {
  const typedCents = paidCents ?? parseRandsToCents(text(fd, "amount"));
  if (typedCents == null || typedCents <= 0) return null;
  const rateBps = percentToBps(text(fd, "vat_percent")) ?? rateWhenNotAsked;
  const { exCents, vatCents } = invoiceMoney({
    typedCents, inclusive: paidCents != null || fd.get("amount_incl_vat") != null, rateBps, ownVatCents: parseRandsToCents(text(fd, "vat_amount")),
  });
  return exCents > 0 ? { amount_cents: exCents, vat_cents: vatCents, vat_rate_bps: rateBps } : null;
}
