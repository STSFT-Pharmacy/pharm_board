// Office Script: updates the SURG workload tracker from the Ward List Dashboard's "Copy patients" output
// pasted at A1 of the "Import" sheet.
//
// Updates
//   SURG   per ward: Pts, UQ, RV > 7d, PCPs, MB. No other column is touched.
//          A ward missing from the Import sheet keeps its Pts/UQ/RV/PCPs/MB values.
//
// Definitions
//   Pts      patients on the ward
//   UQ       patients whose latest status_code is UQ
//   RV > 7d  patients whose latest status was set more than 7 days ago
//   PCPs     patients with no status
//   MB       medical boarders: patients whose consultant is not a surgical clinician. The consultant is the
//            report's consultant column matched to the Mnemonic column of the surgery_clinicians table. A consultant
//            written as several codes ("ABC/DEF" or "ABC DEF") counts as surgical if any one code is listed.
//            Patients with no consultant are not counted.
//
// Required
//   Sheet "Import" and tables SURG and surgery_clinicians (columns Name, Specialty, Mnemonic; the table sits on a sheet of the same name).
//   Import columns: ward, consultant, status_code, status_datetime. The other columns of the copied table are ignored.
//
// Afterwards the Import sheet is cleared and left at a red A1 with paste instructions in A4, ready for the next paste.

// ===== 1. Configuration ====================================================

const IMPORT_SHEET = "Import";
const TRACKER_TABLE = "SURG";
const PASTE_INSTRUCTION = "Paste the copied patient contents into the red cell on top left and click the red button";
const CLINICIANS_TABLE = "surgery_clinicians";
// Password of the protected SURG sheet ("" if it has none). Anyone who can edit this
// script can read it, so only put it here if that is acceptable.
const SHEET_PASSWORD = "pharmacy";

const RV_DAYS = 7; // "RV > 7d" threshold

const DAY_MS = 86400000;

// ===== 2. Types ============================================================

interface Patient {
    ward: string; // normalised key, e.g. "C30"
    consultant: string; // upper case
    statusCode: string; // upper case, "" when none
    statusMs: number | null; // wall-clock ms
}

interface WardCounts { pts: number; uq: number; rv: number; pcp: number; mb: number }

type Cell = string | number | boolean;

// ===== 3. Helpers ==========================================================

// "DGC30", "dgc30 " and "C30" all become "C30".
const wardKey = (v: Cell): string => String(v).trim().toUpperCase().replace(/^DG/, "");

// "yyyy-mm-dd hh:mm" text, or the Excel serial number Excel makes of it on paste, to wall-clock ms.
// Wall-clock ms is UTC ms of the local time shown, so it compares with `nowMs` like for like.
function wallClockMs(v: Cell): number | null {
    if (typeof v === "number") return Math.round((v - 25569) * DAY_MS);
    const m = String(v).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
}

function requireTable(workbook: ExcelScript.Workbook, name: string, hint = ""): ExcelScript.Table {
    const table = workbook.getTable(name);
    if (!table) throw new Error(`There is no table called "${name}". ${hint}`.trim());
    return table;
}

// Index of a header in `headers`, or an error naming where it was expected.
function columnIndex(headers: string[], name: string, where: string): number {
    const i = headers.indexOf(name);
    if (i < 0) throw new Error(`${where} has no "${name}" column.`);
    return i;
}

// "ABC/DEF" and "abc def*" are surgical if any code in them is a listed mnemonic.
const isSurgical = (consultant: string, mnemonics: { [mnemonic: string]: boolean }): boolean =>
    consultant.split(/[\s/]+/).some((part) => mnemonics[part.replace(/\*/g, "")] === true);

const headerOf = (table: ExcelScript.Table): string[] => table.getHeaderRowRange().getValues()[0].map((h) => String(h).trim());

// ===== 4. Read =============================================================

// Import sheet -> patients. `sheetRows` includes the header row.
function readPatients(sheetRows: Cell[][]): Patient[] {
    const headers = sheetRows[0].map((h) => String(h).trim());
    const col = (name: string) => columnIndex(headers, name, `The "${IMPORT_SHEET}" sheet (paste the copied table with its header row at A1)`);
    const [ward, consultant, code, status] = ["ward", "consultant", "status_code", "status_datetime"].map((c) => col(c));

    const patients: Patient[] = [];
    for (const row of sheetRows.slice(1)) {
        const key = wardKey(row[ward]);
        if (!key || key === wardKey(PASTE_INSTRUCTION)) continue;
        patients.push({
            ward: key,
            consultant: String(row[consultant]).trim().toUpperCase(),
            statusCode: String(row[code]).trim().toUpperCase(),
            statusMs: wallClockMs(row[status]),
        });
    }
    return patients;
}

// surgery_clinicians table -> upper-case mnemonics.
function readClinicians(table: ExcelScript.Table): { [mnemonic: string]: boolean } {
    const col = columnIndex(headerOf(table), "Mnemonic", `The "${CLINICIANS_TABLE}" table`);
    const mnemonics: { [mnemonic: string]: boolean } = {};
    for (const row of table.getRangeBetweenHeaderAndTotal().getValues()) {
        const m = String(row[col]).trim().toUpperCase().replace(/\*/g, "");
        if (m) mnemonics[m] = true;
    }
    return mnemonics;
}

// ===== 5. Compute ==========================================================

// Per-ward counts for the tracker columns. Only wards present in the import appear.
function countByWard(patients: Patient[], cutoffMs: number, mnemonics: { [mnemonic: string]: boolean }): { [ward: string]: WardCounts } {
    const counts: { [ward: string]: WardCounts } = {};
    for (const p of patients) {
        const c = (counts[p.ward] = counts[p.ward] || { pts: 0, uq: 0, rv: 0, pcp: 0, mb: 0 });
        c.pts++;
        if (p.statusCode === "") c.pcp++;
        if (p.statusCode === "UQ") c.uq++;
        if (p.statusCode !== "" && p.statusMs !== null && p.statusMs < cutoffMs) c.rv++;
        if (p.consultant !== "" && !isSurgical(p.consultant, mnemonics)) c.mb++;
    }
    return counts;
}

// ===== 6. Write ============================================================

// Sets Pts, UQ, RV > 7d, PCPs and MB. Wards missing from the import keep their existing counts.
function writeTracker(
    table: ExcelScript.Table,
    trackerWards: string[],
    counts: { [ward: string]: WardCounts }
) {
    const headers = headerOf(table);
    const where = `The "${TRACKER_TABLE}" table`;
    const current = table.getRangeBetweenHeaderAndTotal().getValues();
    const column = (name: string) => table.getColumnByName(name).getRangeBetweenHeaderAndTotal();

    const fields: [string, keyof WardCounts][] = [["Pts", "pts"], ["UQ", "uq"], ["RV > 7d", "rv"], ["PCPs", "pcp"], ["MB", "mb"]];
    for (const [name, field] of fields) {
        const col = columnIndex(headers, name, where);
        column(name).setValues(trackerWards.map((w, i) => [counts[w] ? counts[w][field] : current[i][col]]));
    }
}

// Clears the Import sheet and leaves it at a red A1, with the paste instructions in A4, for the next paste.
function resetImport(sheet: ExcelScript.Worksheet, used: ExcelScript.Range) {
    used.clear(ExcelScript.ClearApplyTo.all);
    const a1 = sheet.getRange("A1");
    a1.getFormat().getFill().setColor("#FF0000");
    const a4 = sheet.getRange("A4");
    a4.setValue(PASTE_INSTRUCTION);
    a4.getFormat().getFont().setBold(true);
    a4.getFormat().getFont().setSize(20);
    sheet.activate();
    a1.select();
}

// ===== 7. Entry point ======================================================

function main(workbook: ExcelScript.Workbook) {
    // Check everything exists before changing anything
    const sheet = workbook.getWorksheet(IMPORT_SHEET);
    if (!sheet) throw new Error(`There is no sheet called "${IMPORT_SHEET}". Paste the copied table into a sheet with that name.`);
    const tracker = requireTable(workbook, TRACKER_TABLE);
    const cliniciansTable = requireTable(workbook, CLINICIANS_TABLE, "Paste surgery_clinicians.csv into a sheet called surgery_clinicians and insert a table called surgery_clinicians with the columns Name, Specialty, Mnemonic.");
    const used = sheet.getUsedRange();
    if (!used) throw new Error(`The "${IMPORT_SHEET}" sheet is empty.`);

    // Read
    const patients = readPatients(used.getValues());
    const mnemonics = readClinicians(cliniciansTable);
    const trackerWards = tracker.getColumnByName("Ward").getRangeBetweenHeaderAndTotal().getValues().map((r) => wardKey(r[0]));

    // Compute
    const nowMs = Date.now() - new Date().getTimezoneOffset() * 60000; // wall-clock, like the report times
    const counts = countByWard(patients, nowMs - RV_DAYS * DAY_MS, mnemonics);

    // Write. Lift sheet protection for the write and restore it after.
    const protection = tracker.getWorksheet().getProtection();
    const wasProtected = protection.getProtected();
    const options = wasProtected ? protection.getOptions() : undefined;
    if (wasProtected) {
        try {
            protection.unprotect(SHEET_PASSWORD || undefined);
        } catch (e) {
            throw new Error("The SURG sheet could not be unprotected: SHEET_PASSWORD at the top of the script is missing or wrong.");
        }
    }
    writeTracker(tracker, trackerWards, counts);
    if (wasProtected) protection.protect(options, SHEET_PASSWORD || undefined);
    resetImport(sheet, used);

    const missing = trackerWards.filter((w) => !counts[w]);
    console.log(`Updated ${trackerWards.length - missing.length} of ${trackerWards.length} wards from ${patients.length} patients.`);
    if (missing.length) console.log(`Not in the Import sheet, left unchanged: ${missing.join(", ")}`);
    console.log(`The "${IMPORT_SHEET}" sheet has been cleared. Paste the next table into cell A1 of that sheet.`);
}
