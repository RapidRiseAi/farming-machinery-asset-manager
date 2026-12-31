import { csvText } from "./csv";
import { SHEET_MAX_ROWS, SHEET_UNPACKED_MAX_BYTES } from "./limits";

/**
 * The file a person chose, as CSV text: an Excel workbook (.xlsx) or a CSV, in whatever letters it was saved.
 *
 * Bringing in a vehicle list is the first thing a new business does, and "save it as CSV" is where people stopped: Excel
 * saves .xlsx unless told otherwise. So every import takes the workbook itself, its first sheet. Read here with nothing
 * but what the browser and the server already have; no library, and loaded only when a file is chosen.
 */
export async function sheetText(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return csvText(await workbookRows(bytes));
  // An old .xls is a different thing altogether; its message says to save it again.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new SheetFileError("old Excel file");
  return lettersOf(bytes);
}

/** A file that is not a sheet this app can read. The screen says how to save it so that it can. */
export class SheetFileError extends Error {}

/** Excel's plain "CSV" is not UTF-8: read as such, "Voëlspreeu" loses its letters. */
function lettersOf(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const MOST_COLUMNS = 200;

type Packed = { method: number; at: number; size: number };

/** What is in the zip a workbook is, by name. */
function packedParts(b: Uint8Array): Map<string, Packed> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = b.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new SheetFileError("not a zip");
  const parts = new Map<string, Packed>();
  let at = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0 && at + 46 <= b.length && v.getUint32(at, true) === 0x02014b50; n--) {
    const name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + v.getUint16(at + 28, true)));
    parts.set(name, { method: v.getUint16(at + 10, true), size: v.getUint32(at + 20, true), at: v.getUint32(at + 42, true) });
    at += 46 + v.getUint16(at + 28, true) + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return parts;
}

async function unpack(b: Uint8Array, part: Packed): Promise<string> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const from = part.at + 30 + v.getUint16(part.at + 26, true) + v.getUint16(part.at + 28, true);
  const packed = b.slice(from, from + part.size);
  if (part.method === 0) return new TextDecoder().decode(packed);
  if (part.method !== 8) throw new SheetFileError(`packed as ${part.method}`);
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const letters = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + letters.decode();
    size += value.byteLength;
    if (size > SHEET_UNPACKED_MAX_BYTES) {
      await reader.cancel();
      throw new SheetFileError("too large when unpacked");
    }
    text += letters.decode(value, { stream: true });
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const said = (xml: string) =>
  xml
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (all, hex, dec, name) =>
      hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : (ENTITIES[name] ?? all))
    .replace(/_x([0-9A-F]{4})_/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
/** The words in a cell: its runs of text, without the reading aids some languages carry. */
const words = (xml: string) =>
  [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)].map((m) => said(m[1] ?? "")).join("");
const attr = (tag: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1];
/** Some programs write every tag as <x:row>. */
const bare = (xml: string) => xml.replace(/<(\/?)[A-Za-z][\w.-]*:(?=[A-Za-z])/g, "<$1");

/** Which of the workbook's cell styles show a number as a date or a time. */
function dateStyles(xml: string): boolean[] {
  const own = new Map([...xml.matchAll(/<numFmt\b([^>]*)>/g)].map((m) => [Number(attr(m[1], "numFmtId")), said(attr(m[1], "formatCode") ?? "")]));
  const isDate = (id: number) => {
    const code = own.get(id);
    if (code === undefined) return (id >= 14 && id <= 22) || (id >= 45 && id <= 47);
    return /[ymdhs]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ""));
  };
  const cells = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? "";
  return [...cells.matchAll(/<xf\b([^>]*)>/g)].map((m) => isDate(Number(attr(m[1], "numFmtId") ?? 0)));
}

/** Excel counts days; the imports read 2026-12-29, and a time as 06:30. */
function dateText(days: number, from1904: boolean): string {
  const at = new Date(Math.round((days - 25569 + (from1904 ? 1462 : 0)) * 86_400_000));
  if (Number.isNaN(at.getTime())) return String(days);
  const [day, time] = at.toISOString().split("T");
  const clock = time.slice(0, 5);
  if (days < 1) return clock;
  return clock === "00:00" ? day : `${day} ${clock}`;
}

/** "C12" is the third column. */
function columnOf(ref: string | undefined): number {
  let n = 0;
  for (const c of /^[A-Z]+/.exec(ref ?? "")?.[0] ?? "") n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}

/** The rows of a workbook's first sheet that shows, as text. A row left blank keeps its place. */
export async function workbookRows(bytes: Uint8Array): Promise<string[][]> {
  const parts = packedParts(bytes);
  const read = async (name: string) => {
    const part = parts.get(name);
    return part ? bare(await unpack(bytes, part)) : "";
  };
  const [book, links, styles, shared] = await Promise.all(
    ["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/sharedStrings.xml"].map(read),
  );
  const sheets = [...book.matchAll(/<sheet\b([^>]*)>/g)].map((m) => m[1]);
  const first = sheets.find((s) => !/state="(hidden|veryHidden)"/.test(s)) ?? sheets[0];
  const id = first && attr(first, "r:id");
  const target = [...links.matchAll(/<Relationship\b([^>]*)>/g)].map((m) => m[1]).find((l) => attr(l, "Id") === id);
  const path = (target && attr(target, "Target")) || "worksheets/sheet1.xml";
  const sheet = await read(path.startsWith("/") ? path.slice(1) : `xl/${path}`);
  if (!sheet) throw new SheetFileError("no sheet in it");

  const strings = [...shared.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => words(m[1] ?? ""));
  const dates = dateStyles(styles);
  const from1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(book);
  const rows: string[][] = [];
  for (const [, tag, inside] of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const at = Number(attr(tag, "r") ?? rows.length + 1) - 1;
    if (at >= SHEET_MAX_ROWS) break;
    while (rows.length < at) rows.push([]);
    const row: string[] = [];
    for (const [, cell, value] of (inside ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = columnOf(attr(cell, "r"));
      const column = ref < 0 ? row.length : ref;
      if (column >= MOST_COLUMNS || value === undefined) continue;
      while (row.length < column) row.push("");
      const type = attr(cell, "t");
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(value)?.[1] ?? "";
      if (type === "s") row[column] = strings[Number(v)] ?? "";
      else if (type === "inlineStr") row[column] = words(value);
      else if (type === "str" || type === "d") row[column] = said(v);
      else if (type === "b") row[column] = v === "1" ? "yes" : "no";
      else if (type === "e" || v === "") row[column] = "";
      // 45,3 is kept as 45.299999999999997: the figure the person sees has at most ten decimals.
      else row[column] = dates[Number(attr(cell, "s") ?? 0)] ? dateText(Number(v), from1904) : String(Number(Number(v).toFixed(10)));
    }
    rows[at] = row;
  }
  return rows;
}
