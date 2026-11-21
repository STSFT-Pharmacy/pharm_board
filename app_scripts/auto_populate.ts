// Office Script: updates the SURG workload tracker from the Ward List Converter output
// pasted at A1 of the "Import" sheet.
//
// Updates
//   SURG               per ward: Pts, UQ, RV > 7d, PCPs. No other column is touched.
//                      A ward missing from the Import sheet keeps its Pts/UQ/RV/PCPs values.
//   SURG_PCP_PRIORITY  patients with no status on tracker wards, closest to 24 h from admission first,
//                      then those already past 24 h. Over 24 h is red, under 4 h left is amber.
//
// Definitions
//   Pts      patients on the ward
//   UQ       patients whose latest status_code is UQ
//   RV > 7d  patients whose latest status was set more than 7 days ago
//   PCPs     patients with no status
//
// Required
//   Sheet "Import"; tables SURG and SURG_PCP_PRIORITY.
//   Import columns: ward, bed, surname, forename, consultant, admit_datetime, status_code, status_datetime.
//
// Afterwards the Import sheet is cleared and left at a red A1, ready for the next paste.

// ===== 1. Configuration ====================================================

const IMPORT_SHEET = "Import";
const TRACKER_TABLE = "SURG";
const PRIORITY_TABLE = "SURG_PCP_PRIORITY";
// Password of the protected sheet holding the priority table ("" if it has none). Anyone who can edit this
// script can read it, so only put it here if that is acceptable.
const SHEET_PASSWORD = "pharmacy";

const RV_DAYS = 7; // "RV > 7d" threshold
const PCP_HOURS = 24; // time allowed from admission to a pharmacy review
const URGENT_HOURS = 4; // amber when less than this many hours are left

const HOUR_MS = 3600000;
const DAY_MS = 86400000;

// ===== 2. Types ============================================================

interface Patient {
    ward: string; // normalised key, e.g. "C30"
    wardLabel: string; // as in the report, e.g. "DGC30"
    bed: string;
    surname: string;
    forename: string;
    consultant: string; // upper case
    statusCode: string; // upper case, "" when none
    statusMs: number | null; // wall-clock ms
    admitMs: number | null; // wall-clock ms
}

interface WardCounts { pts: number; uq: number; rv: number; pcp: number }

type Cell = string | number | boolean;

// ===== 3. Helpers ==========================================================

// "DGC30", "dgc30 " and "C30" all become "C30".
const wardKey = (v: Cell): string => String(v).trim().toUpperCase().replace(/^DG/, "");

// "yyyy-mm-dd hh:mm" text, or the Excel serial number Excel makes of it on paste, to wall-clock ms.
// Wall-clock ms is UTC ms of the local time shown, so it compares with `nowWall` like for like.
function wallClockMs(v: Cell): number | null {
    if (typeof v === "number") return Math.round((v - 25569) * DAY_MS);
    const m = String(v).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
}

// Wall-clock ms to an Excel date serial.
const toSerial = (ms: number): number => ms / DAY_MS + 25569;

// 90 minutes -> "1h 30m"; the sign is ignored.
function duration(ms: number): string {
    const mins = Math.round(Math.abs(ms) / 60000);
    return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
}

// 3 -> "C", 27 -> "AA".
function colLetter(n: number): string {
    let out = "";
    for (; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    return out;
}

// "SURG!$C40:$H45" -> { col: 3, row: 40 } (its first cell).
function firstCell(address: string): { col: number; row: number } {
    const m = address.replace(/^.*!/, "").match(/\$?([A-Z]+)\$?(\d+)/);
    if (!m) throw new Error(`Cannot read the address ${address}.`);
    return { col: m[1].split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0), row: +m[2] };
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

const headerOf = (table: ExcelScript.Table): string[] => table.getHeaderRowRange().getValues()[0].map((h) => String(h).trim());

// ===== 4. Read =============================================================

// Import sheet -> patients. `sheetRows` includes the header row.
function readPatients(sheetRows: Cell[][]): Patient[] {
    const headers = sheetRows[0].map((h) => String(h).trim());
    const col = (name: string) => columnIndex(headers, name, `The "${IMPORT_SHEET}" sheet (paste the table with its header row at A1)`);
    const [ward, bed, surname, forename, consultant, code, status, admit] = [
        "ward", "bed", "surname", "forename", "consultant", "status_code", "status_datetime", "admit_datetime",
    ].map((c) => col(c));

    const patients: Patient[] = [];
    for (const row of sheetRows.slice(1)) {
        const key = wardKey(row[ward]);
        if (!key) continue;
        patients.push({
            ward: key,
            wardLabel: String(row[ward]).trim(),
            bed: String(row[bed]).trim(),
            surname: String(row[surname]).trim(),
            forename: String(row[forename]).trim(),
            consultant: String(row[consultant]).trim().toUpperCase(),
            statusCode: String(row[code]).trim().toUpperCase(),
            statusMs: wallClockMs(row[status]),
            admitMs: wallClockMs(row[admit]),
        });
    }
    return patients;
}

// ===== 5. Compute ==========================================================

// Per-ward counts for the tracker columns. Only wards present in the import appear.
function countByWard(patients: Patient[], cutoffMs: number): { [ward: string]: WardCounts } {
    const counts: { [ward: string]: WardCounts } = {};
    for (const p of patients) {
        const c = (counts[p.ward] = counts[p.ward] || { pts: 0, uq: 0, rv: 0, pcp: 0 });
        c.pts++;
        if (p.statusCode === "") c.pcp++;
        if (p.statusCode === "UQ") c.uq++;
        if (p.statusCode !== "" && p.statusMs !== null && p.statusMs < cutoffMs) c.rv++;
    }
    return counts;
}

// ===== 6. Write ============================================================

// Sets Pts, UQ, RV > 7d and PCPs. Wards missing from the import keep their existing counts.
function writeTracker(
    table: ExcelScript.Table,
    trackerWards: string[],
    counts: { [ward: string]: WardCounts }
) {
    const headers = headerOf(table);
    const where = `The "${TRACKER_TABLE}" table`;
    const current = table.getRangeBetweenHeaderAndTotal().getValues();
    const column = (name: string) => table.getColumnByName(name).getRangeBetweenHeaderAndTotal();

    const fields: [string, keyof WardCounts][] = [["Pts", "pts"], ["UQ", "uq"], ["RV > 7d", "rv"], ["PCPs", "pcp"]];
    for (const [name, field] of fields) {
        const col = columnIndex(headers, name, where);
        column(name).setValues(trackerWards.map((w, i) => [counts[w] ? counts[w][field] : current[i][col]]));
    }
}

// Replaces the table's rows with `rows`, resizing it from its top-left cell, and returns the new body range.
// A table needs one data row, so `placeholder` fills the first cell when `rows` is empty.
// Every cell is text so bed numbers like 3.4 or 01 stay as typed; `format` can override columns
// and runs before the values are written.
function fillTable(
    table: ExcelScript.Table,
    header: string[],
    rows: Cell[][],
    placeholder: string,
    format?: (body: ExcelScript.Range) => void
): ExcelScript.Range {
    table.getRangeBetweenHeaderAndTotal().clear(ExcelScript.ClearApplyTo.all);
    if (!rows.length) rows = [[placeholder, ...header.slice(1).map(() => "")]];
    table.resize(table.getHeaderRowRange().getCell(0, 0).getResizedRange(rows.length, header.length - 1));
    const body = table.getRangeBetweenHeaderAndTotal();
    body.setNumberFormat("@");
    if (format) format(body);
    table.getHeaderRowRange().setValues([header]);
    body.setValues(rows);
    return body;
}

function writePriority(table: ExcelScript.Table, trackerLabels: string[], trackerWards: string[], patients: Patient[], nowMs: number) {
    table.getRangeBetweenHeaderAndTotal().clearAllConditionalFormats();

    // Rank: 0 under the limit, 1 over it, 2 admit time unreadable. Within a rank the least time left comes first.
    const limitMs = PCP_HOURS * HOUR_MS;
    const entries: { ward: number; rank: number; left: number; row: Cell[] }[] = [];
    for (const p of patients) {
        const ward = trackerWards.indexOf(p.ward);
        if (ward < 0 || p.statusCode !== "") continue;
        const left = p.admitMs === null ? null : limitMs - (nowMs - p.admitMs);
        entries.push({
            ward,
            rank: left === null ? 2 : left > 0 ? 0 : 1,
            left: left === null ? 0 : left,
            row: [
                trackerLabels[ward],
                p.bed,
                p.surname,
                p.forename,
                p.admitMs === null ? "" : toSerial(p.admitMs),
                left === null ? "Admit time unreadable" : left > 0 ? `Under ${PCP_HOURS}h` : `Over ${PCP_HOURS}h`,
                left === null ? "" : left > 0 ? `${duration(left)} left` : `${duration(left)} over`,
            ],
        });
    }
    entries.sort((a, b) => a.ward - b.ward || a.rank - b.rank || a.left - b.left);

    const header = ["Ward", "Bed", "Surname", "Forename", "Admitted", "Priority", "Time left / over"];
    const body = fillTable(table, header, entries.map((e) => e.row), "No patients without a status", (b) =>
        b.getColumn(4).setNumberFormat("dd/mm/yyyy hh:mm")
    );

    // Highlighting: red when over the limit, amber when under it with less than URGENT_HOURS left
    const start = firstCell(body.getCell(0, 0).getAddress());
    const admitted = `$${colLetter(start.col + 4)}${start.row}`;
    const priority = `$${colLetter(start.col + 5)}${start.row}`;
    const highlight = (formula: string, fill: string) => {
        const format = body.addConditionalFormat(ExcelScript.ConditionalFormatType.custom).getCustom();
        format.getRule().setFormula(formula);
        format.getFormat().getFill().setColor(fill);
        format.getFormat().getFont().setColor("#000000");
    };
    highlight(`=${priority}="Over ${PCP_HOURS}h"`, "#FFC7CE");
    highlight(`=AND(${priority}="Under ${PCP_HOURS}h",NOW()-${admitted}>=${(PCP_HOURS - URGENT_HOURS) / 24})`, "#FFEB9C");
}

// Clears the Import sheet and leaves it at a red A1 for the next paste.
function resetImport(sheet: ExcelScript.Worksheet, used: ExcelScript.Range) {
    used.clear(ExcelScript.ClearApplyTo.all);
    const a1 = sheet.getRange("A1");
    a1.getFormat().getFill().setColor("#FF0000");
    sheet.activate();
    a1.select();
}

// ===== 7. Entry point ======================================================

function main(workbook: ExcelScript.Workbook) {
    // Check everything exists before changing anything
    const sheet = workbook.getWorksheet(IMPORT_SHEET);
    if (!sheet) throw new Error(`There is no sheet called "${IMPORT_SHEET}". Paste the converter's table into a sheet with that name.`);
    const tracker = requireTable(workbook, TRACKER_TABLE);
    const priority = requireTable(workbook, PRIORITY_TABLE, "Insert one on the SURG sheet below the workload table.");
    const used = sheet.getUsedRange();
    if (!used) throw new Error(`The "${IMPORT_SHEET}" sheet is empty.`);

    // Read
    const patients = readPatients(used.getValues());
    const trackerLabels = tracker.getColumnByName("Ward").getRangeBetweenHeaderAndTotal().getValues().map((r) => String(r[0]).trim());
    const trackerWards = trackerLabels.map((w) => wardKey(w));

    // Compute
    const nowMs = Date.now() - new Date().getTimezoneOffset() * 60000; // wall-clock, like the report times
    const counts = countByWard(patients, nowMs - RV_DAYS * DAY_MS);

    // Write. Resizing a table fails on a protected sheet, so lift protection for the write and restore it after.
    const protection = priority.getWorksheet().getProtection();
    const wasProtected = protection.getProtected();
    const options = wasProtected ? protection.getOptions() : undefined;
    if (wasProtected) {
        try {
            protection.unprotect(SHEET_PASSWORD || undefined);
        } catch (e) {
            throw new Error("The sheet holding the priority table could not be unprotected: SHEET_PASSWORD at the top of the script is missing or wrong.");
        }
    }
    writeTracker(tracker, trackerWards, counts);
    writePriority(priority, trackerLabels, trackerWards, patients, nowMs);
    if (wasProtected) protection.protect(options, SHEET_PASSWORD || undefined);
    resetImport(sheet, used);

    const missing = trackerWards.filter((w) => !counts[w]);
    console.log(`Updated ${trackerWards.length - missing.length} of ${trackerWards.length} wards from ${patients.length} patients.`);
    if (missing.length) console.log(`Not in the Import sheet, left unchanged: ${missing.join(", ")}`);
    console.log(`The "${IMPORT_SHEET}" sheet has been cleared. Paste the next table into cell A1 of that sheet.`);
}