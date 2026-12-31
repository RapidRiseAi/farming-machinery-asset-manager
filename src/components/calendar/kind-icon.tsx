import type { CalendarKind } from "@/lib/calendar";
import { CalendarIcon, CashIcon, ChecklistIcon, DocumentsIcon, JobCardsIcon, MachinesIcon, ReceiptIcon, RouteIcon, UserIcon, WarningIcon, WorkIcon } from "@/components/ui/icons";

/** One picture a kind, the same in a day's square and in its list. */
export const KIND_ICON: Record<CalendarKind, typeof CalendarIcon> = {
  service_due: MachinesIcon,
  job_card: JobCardsIcon,
  licence: DocumentsIcon,
  driver_document: UserIcon,
  work_request: WorkIcon,
  finance_instalment: CashIcon,
  contract_notice: DocumentsIcon,
  contract_end: DocumentsIcon,
  task: ChecklistIcon,
  trip: RouteIcon,
  fine_deadline: WarningIcon,
  warranty_end: DocumentsIcon,
  invoice_due: ReceiptIcon,
};
