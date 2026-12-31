import { t, type Lang } from "@/lib/i18n";
import { num } from "@/lib/format";

/** The size a person compares prices at. A price is kept per second and per token: "$2.500e-7 input_token" said nothing. */
const PER: Record<string, number> = {
  audio_second: 60,
  audio_second_fixed: 60,
  character: 1_000_000,
  input_token: 1_000_000,
  output_token: 1_000_000,
  audio_input_token: 1_000_000,
  message: 1,
};

/** "$0,25 per million tokens in", from the price of one token. A unit without words is shown as it is kept. */
export function priceLine(unit: string, usdPerUnit: number, locale: Lang): string {
  const times = PER[unit];
  if (!times) return `$${Number(usdPerUnit.toPrecision(4))} ${unit.replace(/_/g, " ")}`;
  return t(`aiUsage.admin.per.${unit}`, locale).replace("{price}", () => `$${usd(usdPerUnit * times)}`);
}

/** Two decimals from a dollar up; below that, three figures that count, so a small price is never rounded to nothing. */
function usd(value: number): string {
  if (value === 0 || value >= 1) return num(value, 2);
  const three = Number(value.toPrecision(3));
  const places = (three.toFixed(12).split(".")[1] ?? "").replace(/0+$/, "").length;
  return num(three, Math.max(2, places));
}
