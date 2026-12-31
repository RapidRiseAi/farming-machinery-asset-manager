/** What may stand between two cells. A comma wins a draw: it is what this app writes itself. */
const MARKS = [",", ";", "\t"] as const;

/** The mark this file uses: the one its first line with anything on it holds most of, outside quotes. */
function markOf(text: string): string {
  const seen: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  let any = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === "\n" || c === "\r")) {
      if (any) break;
      continue;
    } else if (!quoted && c in seen) seen[c] += 1;
    if (c in seen || c.trim() !== "") any = true;
  }
  return MARKS.reduce<string>((best, mark) => (seen[mark] > seen[best] ? mark : best), ",");
}

/**
 * A CSV file as rows of text: quotes, escaped quotes, line breaks inside quotes, Windows line ends and a leading BOM.
 *
 * Its cells may stand apart by commas, semicolons or tabs. A computer set to South Africa writes decimals with a comma,
 * so its Excel saves "CSV" with semicolons, and every import here read such a file as one column and refused it (29 Dec
 * 2026). Blank lines are dropped unless `keepBlank` is set (the readings import numbers its rows as the spreadsheet does).
 */
export function parseCsv(text: string, { keepBlank = false }: { keepBlank?: boolean } = {}): string[][] {
  // "sep=;" on the first line only tells Excel how to open the file.
  const s = text.replace(/^\uFEFF/, "").replace(/^"?sep=[^\r\n]*(\r\n|\n|\r)/i, "");
  const mark = markOf(s);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') {
        cell += '"';
        i++;
      } else inQuotes = false;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === mark) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += c;
    }
  }
  // The last line, unless the file ended exactly on a line break.
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return keepBlank ? rows : rows.filter((r) => !isBlankRow(r));
}

/** A line with nothing on it. */
export const isBlankRow = (row: readonly string[]): boolean => row.every((cell) => cell.trim() === "");

/** Rows as this app writes them between its own steps: commas, quotes only where a cell needs them. */
export const csvText = (rows: readonly (readonly string[])[]): string =>
  rows.map((r) => r.map((v) => (/[",;\t\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(",")).join("\n") + (rows.length ? "\n" : "");
