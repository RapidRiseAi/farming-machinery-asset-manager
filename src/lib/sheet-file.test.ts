/** An import takes the file as Excel saved it: the workbook itself, or a CSV with semicolons and Windows letters. */
import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import { csvText, parseCsv } from "./csv";
import { sheetText, SheetFileError, workbookRows } from "./sheet-file";
import { buildXlsx, heading, moneyCell, num, text } from "./xlsx";
import { SHEET_UNPACKED_MAX_BYTES } from "./limits";

test("a CSV may stand apart by commas, semicolons or tabs", () => {
  const rows = [["name", "type", "current_reading"], ["JD 6155M, plaas", "tractor", "4806,5"]];
  assert.deepEqual(parseCsv('name,type,current_reading\r\n"JD 6155M, plaas",tractor,"4806,5"\r\n'), rows);
  assert.deepEqual(parseCsv("name;type;current_reading\r\nJD 6155M, plaas;tractor;4806,5\r\n"), rows);
  assert.deepEqual(parseCsv("name\ttype\tcurrent_reading\nJD 6155M, plaas\ttractor\t4806,5"), rows);
});

test("only the first line says which mark a file uses", () => {
  assert.deepEqual(parseCsv("name,notes\nBakkie,oil; filter; belt; hose\n"), [["name", "notes"], ["Bakkie", "oil; filter; belt; hose"]]);
  assert.deepEqual(parseCsv('"a;b;c",d\n1,2'), [["a;b;c", "d"], ["1", "2"]]);
  assert.deepEqual(parseCsv("name\nBakkie, wit"), [["name"], ["Bakkie", " wit"]]);
});

test("the line that tells Excel how to open a file is not a row", () => {
  assert.deepEqual(parseCsv("sep=;\r\nname;type\r\nQuad;atv"), [["name", "type"], ["Quad", "atv"]]);
  assert.deepEqual(parseCsv('\uFEFF"sep=,",,\nname,type\nQuad,atv'), [["name", "type"], ["Quad", "atv"]]);
});

test("blank lines are kept only when asked, and what is written reads back", () => {
  assert.equal(parseCsv("a,b\n\n1,2\n").length, 2);
  assert.equal(parseCsv("a,b\n\n1,2\n", { keepBlank: true }).length, 3);
  const rows = [["a;b", 'say "yes"', "1,5"], ["two\nlines", "", "x"]];
  assert.deepEqual(parseCsv(csvText(rows)), rows);
});

const blob = (bytes: Uint8Array | string) => new Blob([typeof bytes === "string" ? bytes : new Uint8Array(bytes)]);

test("Excel's plain CSV keeps its letters", async () => {
  const windows = Uint8Array.from([..."naam;soort\nVo", "\xeb", ..."lverskrikker;implement"].join(""), (c) => c.charCodeAt(0));
  assert.deepEqual(parseCsv(await sheetText(blob(windows))), [["naam", "soort"], ["Voëlverskrikker", "implement"]]);
  assert.deepEqual(parseCsv(await sheetText(blob("naam;soort\nVoëlverskrikker;implement"))), [["naam", "soort"], ["Voëlverskrikker", "implement"]]);
});

/** A workbook as Excel packs it: squeezed, with shared words and styles. */
function squeezed(parts: Record<string, string>): Uint8Array {
  const local: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const [name, xml] of Object.entries(parts)) {
    const file = Buffer.from(name), data = deflateRawSync(Buffer.from(xml));
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(file.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(data.length, 20); dir.writeUInt16LE(file.length, 28); dir.writeUInt32LE(at, 42);
    local.push(head, file, data); central.push(dir, file);
    at += 30 + file.length + data.length;
  }
  const end = Buffer.alloc(22), dirs = Buffer.concat(central);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(parts).length, 10); end.writeUInt32LE(dirs.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...local, dirs, end]));
}

const BOOK = {
  "xl/workbook.xml": '<workbook><sheets><sheet name="Notas" sheetId="1" state="hidden" r:id="rId1"/><sheet name="Vloot" sheetId="2" r:id="rId2"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Target="worksheets/sheet2.xml" Id="rId2"/></Relationships>',
  "xl/styles.xml": '<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy;@"/><numFmt numFmtId="165" formatCode="&quot;dag &quot;0"/></numFmts><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="20"/></cellXfs></styleSheet>',
  "xl/sharedStrings.xml": '<sst><si><t>name</t></si><si><t>type</t></si><si><r><t xml:space="preserve">Piet &amp; </t></r><r><t>Seun</t></r></si><si><t/></si></sst>',
  "xl/worksheets/sheet1.xml": "<worksheet><sheetData><row r=\"1\"><c r=\"A1\"><v>1</v></c></row></sheetData></worksheet>",
  "xl/worksheets/sheet2.xml":
    '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>reading_date</t></is></c></row>' +
    '<row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3" t="str"><f>LOWER("T")</f><v>t</v></c><c r="C3"><v>45.299999999999997</v></c><c r="D3" s="1"><v>46385</v></c><c r="E3" s="2"><v>7</v></c><c r="F3" s="3"><v>0.27083333333333331</v></c><c r="G3" s="0"/></row></sheetData></worksheet>',
};

test("a workbook from Excel: the first sheet that shows, dates as dates, a blank row in its place", async () => {
  const rows = await workbookRows(squeezed(BOOK));
  assert.deepEqual(rows, [["name", "type", "", "reading_date"], [], ["Piet & Seun", "t", "45.3", "2026-12-29", "7", "06:30"]]);
  assert.match(await sheetText(blob(squeezed(BOOK))), /^name,type,,reading_date\n\nPiet & Seun,t,45\.3,2026-12-29/);
});

test("the app's own workbooks read back too, and programs that name every tag", async () => {
  const own = buildXlsx([{ name: "Costs", rows: [[heading("Machine"), heading("Total (R)")], [text("=Quad"), moneyCell(246250)], [text("Bakkie"), num(3)]] }]);
  assert.deepEqual(await workbookRows(new Uint8Array(own)), [["Machine", "Total (R)"], ["=Quad", "2462.5"], ["Bakkie", "3"]]);
  const named = Object.fromEntries(Object.entries(BOOK).map(([k, v]) => [k, v.replace(/<(\/?)(?=[a-z])/g, "<$1x:")]));
  assert.equal((await workbookRows(squeezed(named)))[2][3], "2026-12-29");
});

test("what is no sheet is refused, not read as nonsense", async () => {
  await assert.rejects(sheetText(blob(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]))), SheetFileError);
  await assert.rejects(sheetText(blob("PK and then nothing")), SheetFileError);
  await assert.rejects(sheetText(blob(squeezed({ "word/document.xml": "<w/>" }))), SheetFileError);
});

test("a small file that unpacks to a mountain is let go", async () => {
  await assert.rejects(workbookRows(squeezed({ ...BOOK, "xl/sharedStrings.xml": "<sst>" + " ".repeat(SHEET_UNPACKED_MAX_BYTES + 1) })), /too large/);
});
