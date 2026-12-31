/** What an import takes, for the file picker: the workbook as Excel saves it, or a CSV. */
export const SHEET_ACCEPT = ".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * The chosen file as CSV text, or null when it is not a sheet this app can read (the screen then says how to save it so
 * that it can). The reader is loaded only now: nobody carries it who never brings a file in.
 */
export async function chosenSheet(file: Blob): Promise<string | null> {
  try {
    const { sheetText } = await import("./sheet-file");
    return await sheetText(file);
  } catch {
    return null;
  }
}
