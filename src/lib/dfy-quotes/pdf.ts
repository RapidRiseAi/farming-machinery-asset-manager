import { PDFDocument, StandardFonts, rgb, type PDFPage } from "pdf-lib";
import { t, type Lang } from "@/lib/i18n";
import { rands } from "@/lib/money";
import { calculateQuote, type QuoteDraft } from "./model";
import {
  decimal,
  duration,
  distanceLabel,
  promotionRows,
  discountLabel,
} from "./presentation";
import { fleetwiseMark } from "./pdf-mark";

const W = 595.28,
  H = 841.89,
  L = 38,
  R = W - L,
  B = 786,
  C = R - L;
const green = rgb(0, 87 / 255, 44 / 255),
  gold = rgb(234 / 255, 165 / 255, 12 / 255),
  ink = rgb(0.1, 0.15, 0.12),
  muted = rgb(0.31, 0.37, 0.33),
  rule = rgb(0.85, 0.88, 0.86),
  tint = rgb(0.92, 0.96, 0.93),
  sand = rgb(0.98, 0.973, 0.95),
  white = rgb(1, 1, 1);
type Row = {
  title: string;
  detail: string;
  scope: string;
  time: string;
  amount: number;
};

// Use one renderer for the admin route and the portable calculator.
// Only customer-facing fields are drawn. Call notes never enter the document.
export async function quotePdf(q: QuoteDraft, locale: Lang, issued: string) {
  const r = calculateQuote(q),
    label = (k: string) => t("dfy." + k, locale),
    s = (k: string) => label("sheet." + k);
  const doc = await PDFDocument.create();
  doc.setTitle(label("pdfTitle") + " | " + q.customer);
  doc.setAuthor("Fleetwise");
  const [normal, bold, logo] = await Promise.all([
    doc.embedFont(StandardFonts.Helvetica),
    doc.embedFont(StandardFonts.HelveticaBold),
    doc.embedPng(fleetwiseMark),
  ]);
  const glyphs = new Set(normal.getCharacterSet());
  function clean(value: string) {
    return Array.from(value.normalize("NFC").replace(/[^\S\n]/gu, " "), (ch) =>
      ch === "\n" || glyphs.has(ch.codePointAt(0)!) ? ch : "?",
    ).join("");
  }
  function wrap(value: string, width: number, size: number, strong = false) {
    const font = strong ? bold : normal,
      fits = (str: string) => font.widthOfTextAtSize(str, size) <= width;
    const lines: string[] = [];
    for (const part of clean(value).split("\n")) {
      let line = "";
      for (let word of part.trim().split(/\s+/)) {
        const next = line ? line + " " + word : word;
        if (fits(next)) {
          line = next;
          continue;
        }
        if (line) lines.push(line);
        line = "";
        for (const ch of word) {
          if (!fits(line + ch)) {
            lines.push(line);
            line = "";
          }
          line += ch;
        }
      }
      if (line) lines.push(line);
    }
    return lines;
  }
  let page: PDFPage,
    y = 0;
  function box(x: number, top: number, w: number, h: number, color = rule) {
    page.drawRectangle({ x, y: H - top - h, width: w, height: h, color });
  }
  function put(
    value: string,
    x: number,
    top: number,
    size = 10,
    strong = false,
    color = ink,
    right = false,
    maxWidth = C,
  ) {
    const font = strong ? bold : normal,
      str = clean(value).replace(/\n/g, " "),
      width = font.widthOfTextAtSize(str, size);
    const ratio = width > maxWidth ? maxWidth / width : 1;
    page.drawText(str, {
      x: right ? x - width * ratio : x,
      y: H - top - size,
      font,
      size: size * ratio,
      color,
    });
  }
  function start() {
    const first = doc.getPageCount() === 0;
    page = doc.addPage([W, H]);
    const h = first ? 70 : 54;
    box(0, 0, W, h, green);
    box(0, h, W, 3, gold);
    const markW = first ? 53 : 41,
      markH = (markW * logo.height) / logo.width;
    // The source logo is on black. Extend its ground through the wordmark.
    page.drawSvgPath("M0 0 H280 L238 " + h + " H0 Z", {
      x: 0,
      y: H,
      color: rgb(0, 0, 0),
    });
    page.drawImage(logo, {
      x: L,
      y: H - (h + markH) / 2,
      width: markW,
      height: markH,
    });
    put("FLEETWISE", L + markW + 10, h / 2 - 13, 20, true, white);
    put(label("pdfTitle"), R, h / 2 - 17, 15, true, white, true, 270);
    put(
      s("issued") +
        "   " +
        issued +
        (q.validUntil
          ? "     /     " + label("validUntil") + "   " + q.validUntil
          : ""),
      R,
      h / 2 + 6,
      9,
      false,
      white,
      true,
      277,
    );
    y = h + 20;
    if (!first) {
      put(q.customer, L, y, 10, true, green, false, 325);
      put(q.reference || s("continued"), R, y, 9, false, muted, true, 175);
      y += 24;
    }
  }
  function room(height: number) {
    if (y + height > B) start();
  }
  start();
  const name = wrap(q.customer.replace(/\s+/g, " "), 329, 18, true),
    contact = wrap(q.contact.replace(/\s+/g, " "), 329, 10),
    ref = wrap(q.reference.replace(/\s+/g, " "), 159, 10, true);
  put(s("prepared").toUpperCase(), L, y, 8.5, true, green);
  put(
    s("assets") +
      "   " +
      r.assets +
      "     /     " +
      s("sites") +
      "   " +
      q.workload.sites,
    R,
    y,
    10,
    true,
    green,
    true,
  );
  if (ref.length) {
    put(s("ref").toUpperCase(), R, y + 20, 8, true, muted, true);
    ref.forEach((line, i) =>
      put(line, R, y + 33 + 12 * i, 10, true, ink, true),
    );
  }
  const infoTop = y;
  y += 12;
  for (const line of name) {
    put(line, L, y, 18, true);
    y += 21;
  }
  for (const line of contact) {
    room(13);
    put(line, L, y, 10, false, muted);
    y += 13;
  }
  y = Math.max(y, infoTop + (ref.length ? 34 + 12 * ref.length : 15)) + 15;

  const promotion = promotionRows(q, r, locale);
  room(150 + (promotion.length ? 30 + 13 * promotion.length : 0));
  const cards: [string, number][] = [
    [s("first"), r.firstMonthCents],
    [
      r.discountCents ? label("offer.before") : s("normal"),
      r.standard.grossCents,
    ],
    [s("once"), r.oneOff.grossCents],
  ];
  cards.forEach(([title, amount], i) => {
    const x = L + (C * i) / 3;
    box(x, y, C / 3, 61, i === 0 ? green : i === 1 ? tint : sand);
    if (!i) box(x, y, 3, 61, gold);
    put(
      title.toUpperCase(),
      x + 13,
      y + 10,
      8.5,
      true,
      i ? green : white,
      false,
      C / 3 - 23,
    );
    put(
      rands(amount),
      x + 13,
      y + 25,
      19,
      true,
      i ? ink : white,
      false,
      C / 3 - 22,
    );
  });
  y += 71;
  if (promotion.length) {
    const h = 25 + 13 * promotion.length;
    box(L, y, C, h, sand);
    box(L, y, 3, h, gold);
    put(
      q.promotionName || label("offer.active"),
      L + 10,
      y + 5,
      10.5,
      true,
      green,
      false,
      C - 22,
    );
    for (const [i, [key, cents]] of promotion.entries()) {
      put(key, L + 10, y + 19 + 13 * i, 9.5, true, ink, false, C - 145);
      put(rands(cents), R - 10, y + 19 + 13 * i, 9.5, true, green, true, 118);
    }
    y += h + 8;
  }
  if (q.taxMode === "inclusive") {
    const taxes: [string, typeof r.standard][] = [[s("normal"), r.standard]];
    if (r.discountCents)
      taxes.push([
        q.ongoingDiscount ? label("offer.after") : s("intro"),
        r.introductory,
      ]);
    if (r.oneOff.grossCents) taxes.push([s("once"), r.oneOff]);
    for (const [title, cost] of taxes) {
      put(title, L, y, 9, true, muted);
      put(
        s("net") +
          "   " +
          rands(cost.netCents) +
          "      /      " +
          s("vat") +
          " (" +
          decimal(q.taxPercent) +
          "%)   " +
          rands(cost.vatCents),
        R,
        y,
        9,
        false,
        muted,
        true,
        350,
      );
      y += 14;
    }
  } else {
    put(label("taxNone") + "    /    " + label("rate"), L, y, 9, false, muted);
    y += 14;
  }
  y += 9;

  const weekly = q.lines.some((l) =>
    ["weekly", "quarterly", "yearly"].includes(l.frequency),
  );
  const notes: [string, string][] = [
    [s("app"), label("appIncluded")],
    [label("requirements"), q.requirements],
    [label("serviceHours"), q.serviceHours],
    [label("exclusions"), q.exclusions],
    [
      s("billing"),
      label("travelPolicy") + (weekly ? " " + label("basisNote") : ""),
    ],
  ];
  const blocks = notes
    .filter(([, value]) => value.trim())
    .map(([title, value]) => ({ title, lines: wrap(value, C, 9.5) }));
  const next = wrap(label("estimateNote"), C - 28, 10);
  const termsHeight =
    28 +
    blocks.reduce((sum, b) => sum + 20 + b.lines.length * 12, 0) +
    34 +
    next.length * 13;

  for (const once of [false, true]) {
    const rows: Row[] = r.lines
      .filter((l) => l.oneOff === once)
      .map((l) => {
        const unit =
          l.basis === "manual"
            ? label("units")
            : label("basisOptions." + l.basis);
        const rate = l.limited
          ? "R500/h"
          : l.pricing?.mode === "unit"
            ? rands(l.pricing.cents) + " " + label("each")
            : l.pricing?.mode === "total"
              ? label("prices.fixed")
              : (l.pricing ? rands(l.pricing.cents) : "R500") + "/h";
        const detail = [
          unit +
            "  " +
            decimal(l.units) +
            (l.repeats === 1 ? "" : " × " + decimal(l.repeats)),
          label("frequencies." + l.frequency),
          l.frequency === "working_day"
            ? q.workingDays + " " + label("workingDays")
            : "",
          decimal(l.minutes) + " min " + label("each"),
          l.humanPercent !== 100 ? decimal(l.humanPercent) + "% Fleetwise" : "",
          rate,
        ]
          .filter(Boolean)
          .join("   ·   ");
        return {
          title: l.title,
          detail,
          scope: l.scope,
          amount: l.cents,
          time: duration(l.staffMinutes),
        };
      });
    const km = once ? q.setupKm : q.monthlyKm;
    if (km)
      rows.push({
        title: label(once ? "setupTravel" : "monthlyTravel"),
        detail: distanceLabel(km),
        scope: "",
        time: "",
        amount: once ? r.setupTravelCents : r.monthlyTravelCents,
      });
    if (once && r.setupDiscountCents)
      rows.push({
        title: discountLabel(q, true, locale),
        detail: "",
        scope: "",
        time: "",
        amount: -r.setupDiscountCents,
      });
    if (!rows.length) continue;
    const title =
      !once && r.discountCents
        ? label("offer.before")
        : s(once ? "once" : "monthly");
    function head(continued = false) {
      box(L, y, C, 24, green);
      put(
        title + (continued ? "   /   " + s("continued") : ""),
        L + 10,
        y + 5,
        11,
        true,
        white,
      );
      put(s("time"), R - 112, y + 6, 9, true, white, true);
      put(label("amount"), R - 9, y + 6, 9, true, white, true);
      y += 24;
    }
    const formatted = rows.map((row) => {
      const names = wrap(row.title.replace(/\s+/g, " "), 311, 10.5, true),
        details = wrap(row.detail, 493, 9),
        scope = wrap(row.scope, 493, 9.5);
      return {
        ...row,
        names,
        details,
        scope,
        height:
          11 + names.length * 13 + details.length * 11 + scope.length * 12,
      };
    });
    const subtotalHeight = 26;
    const totalHeight =
      24 +
      formatted.reduce((sum, row) => sum + row.height, 0) +
      subtotalHeight +
      12;
    if (totalHeight < 340) room(totalHeight);
    else room(24 + Math.min(formatted[0].height, 550));
    head();
    for (const [i, row] of formatted.entries()) {
      const last = i === formatted.length - 1;
      // Keep a few rows with the terms if a long itemisation will need a second page.
      const carry =
        formatted.length > 8 &&
        i === formatted.length - 3 &&
        (once || !r.oneOff.grossCents) &&
        formatted.slice(i).reduce((n, l) => n + l.height, 0) +
          subtotalHeight +
          termsHeight +
          12;
      if (
        (i > 0 && y + row.height + (last ? subtotalHeight : 0) > B) ||
        (carry && carry < 620 && y + carry > B)
      ) {
        start();
        head(true);
      }
      put(row.time, R - 112, y + 7, 9.5, false, muted, true, 70);
      put(rands(row.amount), R - 9, y + 6, 10.5, true, ink, true, 98);
      y += 5;
      for (const line of row.names) {
        put(line, L + 10, y, 10.5, true);
        y += 13;
      }
      for (const line of row.details) {
        put(line, L + 10, y, 9, false, muted);
        y += 11;
      }
      for (const line of row.scope) {
        if (y + 20 + (last ? subtotalHeight : 0) > B) {
          start();
          head(true);
          put(row.title, L + 10, y + 6, 10, true, green, false, 490);
          y += 21;
        }
        put(line, L + 10, y, 9.5);
        y += 12;
      }
      y += 6;
      box(L, y - 1, C, 0.6);
    }
    box(L, y, C, subtotalHeight, tint);
    put(s("total") + "   /   " + title, L + 10, y + 7, 10, true, green);
    put(
      duration(once ? r.setupMinutes : r.monthlyMinutes),
      R - 112,
      y + 7,
      9.5,
      true,
      green,
      true,
      94,
    );
    put(
      rands(once ? r.oneOff.grossCents : r.standard.grossCents),
      R - 9,
      y + 6,
      11,
      true,
      green,
      true,
      99,
    );
    y += subtotalHeight + 8;
  }
  if (termsHeight <= 460) room(termsHeight);
  else room(85);
  put(s("terms"), L, y + 2, 14, true, green);
  y += 28;
  for (const { title, lines } of blocks) {
    room(22 + Math.min(lines.length, 6) * 12);
    put(title, L, y, 10, true);
    y += 14;
    for (const line of lines) {
      if (y + 12 > B) {
        start();
        put(title + "   /   " + s("continued"), L, y, 10, true);
        y += 15;
      }
      put(line, L, y, 9.5, false, muted);
      y += 12;
    }
    y += 6;
  }
  const noteHeight = 34 + 13 * next.length;
  room(noteHeight);
  box(L, y, C, noteHeight, sand);
  box(L, y, 3, noteHeight, gold);
  put(s("next"), L + 13, y + 8, 10, true, green);
  next.forEach((line, i) => put(line, L + 13, y + 22 + 13 * i, 10));
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    page = p;
    box(L, 802, C, 1);
    box(L, 802, 43, 2, gold);
    put("FLEETWISE", L, 812, 9, true, green);
    put(label("pdfTitle"), L + 71, 812, 9, false, muted);
    put(
      s("page") + "   " + (i + 1) + " / " + pages.length,
      R,
      812,
      9,
      true,
      green,
      true,
    );
  });
  return doc.save();
}
