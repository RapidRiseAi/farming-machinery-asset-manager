import { t, type Lang } from "@/lib/i18n";

/** The words of `ChangeDates`, read on the server so the pop-up does not bring a dictionary to the phone. */
export const dateWords = (locale: Lang) => ({
  change: t("statement.changeDates", locale),
  title: t("statement.datesTitle", locale),
  from: t("statement.from", locale),
  to: t("statement.to", locale),
  show: t("statement.show", locale),
  cancel: t("common.cancel", locale),
  close: t("ui.close", locale),
});
