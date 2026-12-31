import { redirect } from "next/navigation";
import { requireProfile, currentWorkshop } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { must, mustAll } from "@/lib/supabase/must";
import { t } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { shortDate } from "@/lib/format";
import { brandingFrom } from "@/lib/branding";
import { expenseTotalCents, type Expense } from "@/lib/expenses";
import { isUuid } from "@/lib/ids";
import type { Supplier, SupplierOption } from "@/lib/suppliers";
import {
  receivedSummary, isOpen, isLate, canConvert, formatQty, orderInvoiced, expectedInvoiceCents, orderText,
  type PurchaseOrder, type PurchaseOrderLine,
} from "@/lib/purchase-orders";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Flash } from "@/components/ui/flash";
import { Badge } from "@/components/ui/badge";
import { SubmitButton } from "@/components/ui/submit-button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { CheckIcon, EditIcon, PhoneIcon, TrashIcon, BanIcon, UndoIcon } from "@/components/ui/icons";
import { OrderStatus } from "@/components/ui/status";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Fact, FactList } from "@/components/ui/facts";
import { DialogForm } from "@/components/ui/dialog-form";
import { ActionMenu } from "@/components/ui/action-menu";
import { GoToLinks } from "@/components/ui/action-bar";
import { LinkRow, RowList } from "@/components/ui/link-row";
import { Sum, SumRow } from "@/components/ui/sum";
import { buttonVariants } from "@/components/ui/button";
import { ContactButtons } from "@/components/contact-buttons";
import { DocStanding } from "@/components/documents/doc-standing";
import { AddLines } from "@/components/documents/add-lines";
import { OrderForm } from "@/components/orders/order-form";
import { OrderLines } from "@/components/orders/order-lines";
import { SendOrder } from "@/components/orders/send-order";
import { ReceiveSome } from "@/components/orders/receive-some";
import { ConvertForm } from "@/components/orders/convert-form";
import { poErrorMessage } from "@/components/orders/po-error";
import { telHref } from "@/lib/contact";
import { addLine, setOrderStatus, receiveAll, deleteOrder } from "../actions";

export const dynamic = "force-dynamic";

/**
 * One purchase order (G16), laid out as a quote or an invoice is (30 Dec 2026, open request 48): what it comes to, where
 * it stands and the one thing to do next, then what was ordered, what the supplier has billed of it, and the details.
 *
 * The next step is always one filled button: say what you are buying, send it, tick off what came, write down their
 * invoice, close it. Everything rarer is behind the "…" at the top.
 *
 * RLS decides visibility; this page only decides what to offer. A partner from another workshop following a guessed link
 * reads nothing and lands back on the list.
 */
export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const profile = await requireProfile();
  if (profile.role !== "workshop") redirect("/documents");
  const locale = profile.lang;
  const { id } = await params;
  if (!isUuid(id)) redirect("/orders?error=po-notFound");
  const sp = await searchParams;

  const { workshop } = await currentWorkshop(profile);
  if (!workshop) redirect("/contractor?error=no-workshop");

  const supabase = await createClient();
  const order = must(
    await supabase.from("purchase_orders").select("*").eq("id", id).is("deleted_at", null).maybeSingle(),
    "orders:detail",
  ) as PurchaseOrder | null;
  if (!order) redirect("/orders?error=po-notFound");

  // Everything this order is about: what is on it, every invoice the supplier sent for it (0501: they may bill it in
  // parts), their record in the book, and the book itself for the edit form.
  const results = await Promise.all([
    supabase.from("purchase_order_lines").select("*").eq("purchase_order_id", order.id).is("deleted_at", null).order("sort_order"),
    supabase.from("partner_expenses").select("id, reference, expense_date, paid_on, amount_cents, vat_cents")
      .eq("purchase_order_id", order.id).is("deleted_at", null).order("expense_date").order("id"),
    order.supplier_id
      ? supabase.from("suppliers").select("id, contact_person, phone, email, account_number, vat_number").eq("id", order.supplier_id).is("deleted_at", null).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase.from("suppliers").select("id, name").is("deleted_at", null).eq("active", true).order("name"),
  ]);
  mustAll(results, "orders:detail-parts");
  const lines = (results[0].data ?? []) as PurchaseOrderLine[];
  const invoices = (results[1].data ?? []) as Pick<Expense, "id" | "reference" | "expense_date" | "paid_on" | "amount_cents" | "vat_cents">[];
  const supplier = results[2].data as Pick<Supplier, "id" | "contact_person" | "phone" | "email" | "account_number" | "vat_number"> | null;
  const suppliers = (results[3].data ?? []) as SupplierOption[];

  const arrived = receivedSummary(lines);
  const billed = orderInvoiced(order, lines, invoices);
  const late = isLate(order);
  const draft = order.status === "draft";
  const cancelled = order.status === "cancelled";
  const open = isOpen(order.status);
  const from = brandingFrom(workshop);

  const title = order.reference ?? order.supplier_name;
  const fullTitle = order.reference ? `${order.reference} · ${order.supplier_name}` : order.supplier_name;
  const closeLabel = t("ui.close", locale);
  const cancelLabel = t("common.cancel", locale);
  const orderId = <input type="hidden" name="order_id" value={order.id} />;
  const status = (value: string) => <><input type="hidden" name="order_id" value={order.id} /><input type="hidden" name="status" value={value} /></>;

  const send = (again: boolean) => (
    <SendOrder
      orderId={order.id} text={orderText(order, lines, supplier, from, locale)}
      subject={`${t("po.one", locale)} ${order.reference ?? ""} · ${from.name}`.replace("  ", " ")}
      phone={supplier?.phone ?? null} email={supplier?.email ?? null} again={again} locale={locale}
    />
  );
  // Drawn once and used in one place: as the filled next step, or beside the invoices that came already.
  const recordInvoice = (main: boolean) => (
    <DialogForm
      trigger={t(invoices.length > 0 ? "po.recordAnother" : "po.recordInvoice", locale)}
      triggerVariant={main ? "primary" : "secondary"} triggerSize={main ? undefined : "sm"}
      title={t("po.invoiceTitle", locale)} description={fullTitle} closeLabel={closeLabel}
    >
      <ConvertForm
        locale={locale} orderId={order.id} vatRateBps={order.vat_rate_bps} vatRegistered={from.vatRegistered}
        expectedCents={expectedInvoiceCents(order, lines, invoices)} leftCents={billed.compared ? billed.leftCents : null}
        before={invoices.length > 0} vatNumber={supplier?.vat_number ?? null}
      />
    </DialogForm>
  );
  const closeOrder = (main: boolean) => (
    <ConfirmDialog
      action={setOrderStatus} triggerLabel={t("po.close", locale)} triggerLook={main ? undefined : "menuItem"} triggerIcon={<CheckIcon />} triggerVariant="primary"
      tone="brand" title={t("po.closeTitle", locale)} intro={t("po.closeIntro", locale)} consequences={[t("po.closeConsequence", locale)]}
      confirmLabel={t("po.close", locale)} cancelLabel={cancelLabel} closeLabel={closeLabel}
    >
      {status("closed")}
    </ConfirmDialog>
  );

  // What this order is waiting for. The invoice only once everything is here: before that it is offered lower down.
  const step = cancelled ? "reopen"
    : draft ? (lines.length === 0 ? "items" : "send")
    : open ? (lines.length === 0 ? "items" : "arrive")
    : order.status === "received" ? (billed.complete ? "close" : "invoice")
    : null;

  const came = arrived.ordered === 0 ? null
    : arrived.complete ? t("po.allArrived", locale)
    : t("po.arrivedOf", locale).replace("{a}", formatQty(arrived.received)).replace("{b}", formatQty(arrived.ordered));
  const expected = order.expected_date && !arrived.complete && !cancelled && order.status !== "closed"
    ? `${t("po.expected", locale)} ${shortDate(order.expected_date, locale)}`
    : null;

  return (
    <PageContainer>
      <PageHeader
        back={{ href: "/orders", label: t("po.backToList", locale) }}
        title={<span className="break-words">{title}</span>}
        meta={[order.reference ? order.supplier_name : null, `${t("po.orderedOn", locale)} ${shortDate(order.order_date, locale)}`].filter(Boolean).join(" · ")}
        menu={
          <ActionMenu title={fullTitle} label={t("common.actions", locale)} closeLabel={closeLabel}>
            {!draft && !cancelled && !open && lines.length > 0 ? <ReceiveSome menu orderId={order.id} lines={lines} locale={locale} /> : null}
            {(open || order.status === "received") && step !== "close" ? closeOrder(false) : null}
            {order.status === "closed" ? (
              <form action={setOrderStatus}>
                {status("sent")}
                <input type="hidden" name="reopen" value="1" />
                <SubmitButton look="menuItem" leftIcon={<UndoIcon />}>{t("po.openAgain", locale)}</SubmitButton>
              </form>
            ) : null}
            {order.status === "sent" && invoices.length === 0 ? (
              <form action={setOrderStatus}>{status("draft")}<SubmitButton look="menuItem" leftIcon={<UndoIcon />}>{t("po.reopen", locale)}</SubmitButton></form>
            ) : null}
            {!cancelled ? (
              <ConfirmDialog
                action={setOrderStatus} triggerLook="menuItem" triggerIcon={<BanIcon />} triggerLabel={t("po.cancel", locale)}
                title={t("po.cancelTitle", locale)} intro={`${order.supplier_name} · ${rands(order.total_cents)}`}
                consequences={[t("po.cancelConsequence", locale), t("po.cancelKeeps", locale)]}
                confirmLabel={t("po.cancel", locale)} cancelLabel={cancelLabel} closeLabel={closeLabel}
              >
                {status("cancelled")}
              </ConfirmDialog>
            ) : null}
            {/* Refused on the server once an invoice points at the order, so not offered then either. */}
            {invoices.length === 0 ? (
              <ConfirmDialog
                action={deleteOrder} triggerLook="menuItem" triggerLabel={t("common.remove", locale)} triggerIcon={<TrashIcon />}
                title={t("po.deleteTitle", locale)} intro={`${order.supplier_name} · ${rands(order.total_cents)}`}
                consequences={[t("po.deleteConsequence", locale), t("po.deletePrefer", locale)]}
                confirmLabel={t("common.remove", locale)} cancelLabel={cancelLabel} closeLabel={closeLabel}
              >
                {orderId}
              </ConfirmDialog>
            ) : null}
          </ActionMenu>
        }
      />

      <Flash tone="error" message={poErrorMessage(sp.error, locale)} />
      <Flash tone="success" message={sp.created ? t(lines.length > 0 ? "po.createdFlash" : "po.createdEmptyFlash", locale) : undefined} />
      <Flash tone="success" message={sp.sent ? t("po.sentFlash", locale) : undefined} />
      <Flash tone="success" message={sp.saved ? t("ui.saved", locale) : undefined} />
      <Flash tone="success" message={sp.added ? t("po.addedFlash", locale) : undefined} />
      <Flash tone="success" message={sp.received ? t("po.receivedFlash", locale) : undefined} />
      <Flash tone="success" message={sp.converted ? t("po.convertedFlash", locale) : undefined} />

      <DocStanding
        label={t("po.total", locale)}
        badge={<><OrderStatus value={order.status} locale={locale} />{late ? <Badge tone="danger">{t("po.late", locale)}</Badge> : null}</>}
        amount={order.total_cents > 0 ? rands(order.total_cents) : lines.length > 0 ? t("po.noPrice", locale) : undefined}
        dropped={cancelled}
        note={[draft || cancelled ? null : came, expected].filter(Boolean).join(" · ") || (lines.length === 0 ? t("po.noLines", locale) : null)}
        late={late}
        actions={
          step === "items" ? (
            <AddLines owner={{ name: "order_id", id: order.id }} action={addLine} requestAction="orders:add-line" what="bought" vatRateBps={order.vat_rate_bps} first locale={locale} />
          ) : step === "send" ? send(false) : step === "arrive" ? (
            <>
              <form action={receiveAll}>{orderId}<SubmitButton variant="primary" leftIcon={<CheckIcon />}>{t("po.receiveAll", locale)}</SubmitButton></form>
              <ReceiveSome orderId={order.id} lines={lines} locale={locale} />
            </>
          ) : step === "invoice" ? recordInvoice(true) : step === "close" ? closeOrder(true) : step === "reopen" ? (
            <form action={setOrderStatus}>{status("draft")}<SubmitButton variant="secondary">{t("po.reopen", locale)}</SubmitButton></form>
          ) : null
        }
        tools={open ? (
          <>
            {telHref(supplier?.phone) ? (
              <a href={telHref(supplier?.phone)!} className={buttonVariants({ variant: "secondary" })}><PhoneIcon /> {t("contact.call", locale)}</a>
            ) : null}
            {lines.length > 0 ? send(true) : null}
          </>
        ) : null}
      />

      {/* Said once: an empty order has its one button above. */}
      {step === "items" ? null : <OrderLines locale={locale} order={order} lines={lines} started={arrived.started} />}

      {/* What they billed. The only place in this feature where money goes on the books. */}
      {invoices.length > 0 || (canConvert(order.status) && step !== "invoice") ? (
        <Card>
          <CardHeader action={invoices.length > 0 && !cancelled && step !== "invoice" ? recordInvoice(false) : undefined}>
            <CardTitle>{t(invoices.length > 1 ? "po.invoicesTitle" : "po.invoiceTitle", locale)}</CardTitle>
          </CardHeader>
          {invoices.length === 0 ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-ink-muted">{t("po.invoiceHint", locale)}</p>
              {recordInvoice(false)}
            </div>
          ) : (
            <>
              {billed.compared ? (
                <Sum className="mb-4 sm:max-w-sm">
                  <SumRow label={t("po.orderedExVat", locale)}>{rands(order.subtotal_cents)}</SumRow>
                  <SumRow label={t("po.invoicedExVat", locale)}>{rands(billed.invoicedCents)}</SumRow>
                  <SumRow total label={t(billed.leftCents <= -100 ? "po.overBy" : "po.leftToInvoice", locale)} tone={billed.leftCents <= -100 ? "due" : undefined}>
                    {rands(Math.abs(billed.leftCents) < 100 ? 0 : Math.abs(billed.leftCents))}
                  </SumRow>
                </Sum>
              ) : null}
              <RowList bleed>
                {invoices.map((i) => (
                  <LinkRow
                    key={i.id} href={`/expenses?q=${encodeURIComponent(i.reference ?? order.supplier_name)}`}
                    title={i.reference ?? t("po.noInvoiceNumber", locale)}
                    figure={rands(expenseTotalCents(i))}
                    badges={i.paid_on ? null : <Badge tone="warning">{t("expenses.filterUnpaid", locale)}</Badge>}
                    meta={[shortDate(i.expense_date, locale), i.paid_on ? `${t("po.paidOn", locale)} ${shortDate(i.paid_on, locale)}` : null].filter(Boolean).join(" · ")}
                  />
                ))}
              </RowList>
            </>
          )}
        </Card>
      ) : null}

      <Card>
        <CardHeader
          action={
            <DialogForm
              trigger={t("common.edit", locale)} triggerIcon={<EditIcon />} triggerVariant="secondary" triggerSize="sm"
              title={t("po.editTitle", locale)} description={fullTitle} closeLabel={closeLabel}
            >
              <OrderForm locale={locale} suppliers={suppliers} order={order} />
            </DialogForm>
          }
        >
          <CardTitle>{t("po.detailsTitle", locale)}</CardTitle>
        </CardHeader>
        <FactList>
          <Fact
            label={t("po.supplier", locale)}
            value={<span className="break-words">{order.supplier_name}</span>}
            hint={[supplier?.contact_person, supplier?.account_number ? `${t("supplier.accountNumber", locale)} ${supplier.account_number}` : null].filter(Boolean).join(" · ") || undefined}
          />
          {order.reference ? <Fact label={t("po.reference", locale)} value={<span className="break-words">{order.reference}</span>} /> : null}
          <Fact label={t("po.orderDate", locale)} value={shortDate(order.order_date, locale)} />
          <Fact label={t("po.expectedDate", locale)} value={order.expected_date ? shortDate(order.expected_date, locale) : t("po.noDate", locale)} muted={!order.expected_date} />
          {order.notes ? <Fact wide label={t("po.notes", locale)} value={<span className="whitespace-pre-line break-words">{order.notes}</span>} /> : null}
        </FactList>
        {supplier ? (
          <div className="mt-4 flex flex-col gap-3">
            <ContactButtons phone={supplier.phone} email={supplier.email} locale={locale} />
            <GoToLinks label={t("goTo.label", locale)} links={[{ href: `/suppliers/${supplier.id}`, label: t("po.supplierAccount", locale) }]} />
          </div>
        ) : null}
      </Card>
    </PageContainer>
  );
}
