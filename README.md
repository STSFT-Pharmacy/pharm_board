# Ward List Converter

A single web page that reads Pharmacy **Ward List** reports (PDF or text), lets you filter the patients, and exports an **Excel table** (`WardList`) with one row per patient. A Power Automate flow can then read that table row by row.

Everything runs in the browser. Reports are read locally and never uploaded.

## Using it

1. Open the page (`dist/index.html`, or the hosted copy).
2. **Copy all ward codes** (left of the file chooser) puts the 47 hospital ward codes on the clipboard, one per line, ready to paste into Meditech to generate the reports. It works before any file is loaded.
3. Choose the report file(s), or drop them anywhere on the page. PDF and text Ward Lists are both supported, for one or several wards.
4. Filter the table, then click the download icon beside **Patients** (the rows you see, in the current sort order; with no filters that is all of them). The icon beside **Summary of selected filters** downloads the summary table.

Red **Check:** lines appear only when something looks wrong: a patient line that couldn't be read or an unknown status code. Check them before relying on the output.

### Filters

All filters combine (a patient must pass every one).

| Filter | Options |
| --- | --- |
| Ward | Tick individual wards or a whole group. Groups: Surgery, COTE, Medicine, Emergency, Paediatrics, South Tyneside (any code starting with `ST`), and Other. A leading `DG` on a report code is ignored when matching, and all `EAU` parts count as EAU. |
| Status code | PRC, PRI, TMR, Q, UQ, any other code found, and **None** (no status). Multi-select. |
| Admit date/time | "Within the last" or "More than ... ago" with hours or days, quick buttons (24 hrs, 48 hrs, 7, 14, 30, 90 days), and an optional From / To date range. |
| Status date/time | The same controls, for when the latest status was set. A patient with no status only matches "More than ... ago". |

"Within the last / More than ... ago" always counts back from now. Click a column heading to sort.

### Columns

`ward, bed, surname, forename, x_number, dob, age, sex, consultant, admit_datetime, notes, status_code, status_datetime, status_comment`

- `x_number` is the hospital number. The NHS number is not included in the output.
- `status_*` is the patient's **latest** status. Dates are text, `yyyy-mm-dd hh:mm`.
- `notes` joins the extra lines under the patient's name with ` | `.
- Every cell in the Excel file is formatted as Text, so bed numbers like `3.4` or `01` are never turned into numbers.

## Files

| Path | Purpose |
| --- | --- |
| `report_converter.html` | The source page. Edit this. Needs `lib/` next to it. |
| `lib/` | PDF.js (reader for PDFs) and its licence. |
| `build.py` | Builds `dist/` from the source. |
| `dist/index.html`, `dist/ward_list_converter.html` | The same self-contained file (PDF.js inlined, about 1.5 MB). Upload `dist/` to a host. `ward_list_converter.html` is the address the Power App's Download button points at. |
| `tests/run_tests.py` | The test suite. |
| `tests/fixtures/` | Example reports and the ward-code list used by the tests. |
| `guide_app_src/`, `WardListConverterGuide_solution.zip` | One-screen guide app (how to use this tool): source and importable solution. To build and push apps with `pac`, see the `powerapps_toolkit` repo. |

## Build and test

```bash
python3 build.py              # writes dist/index.html and dist/ward_list_converter.html
python3 tests/run_tests.py    # runs everything below, rebuilding dist/ first
```

The tests need `python3`, `google-chrome` (headless) and `pdftotext`. They load both the source page and the single-file build in headless Chrome and check:

- patient counts against each report's own total, for text and PDF in two report layouts;
- ward, bed (dots and leading zeros kept), status counts, and the exact column list;
- the Excel file's structure, read back the way Excel would;
- 17+ filter scenarios (including clicking the page's own buttons and tick boxes), ward-group mapping, sorting, and the copy button.

There is no Node on the development machine; nothing else is required.

## Hosting

`dist/` is plain static files, so any static host works (Cloudflare, Netlify, GitHub Pages ...). SharePoint does not render HTML in the browser; it only offers it as a download. Currently deployed at https://dawn-sun-2b2c.ramyarburhan26.workers.dev/ (Cloudflare). Re-upload `dist/` after any change.

To embed in Teams: add a **Website** tab with the URL, or upload a custom Teams app (needs the tenant to allow custom apps). Downloads from inside the Teams frame may be blocked; opening the page in a browser always works.

## Power Automate

Save the exported `.xlsx` into a SharePoint folder and use a flow:

1. Trigger: SharePoint **When a file is created (properties only)** on that folder.
2. Excel Online (Business) **List rows present in a table**: file = the trigger's *Identifier*, table = `WardList`, with **Pagination** on (default stops at 256 rows).
3. **Apply to each** row; refer to values as `item()?['x_number']`, `item()?['status_code']` and so on.

All values are text and empty cells may come back blank or null. Use `coalesce()` and `formatDateTime()` as needed. Test with the dummy files in `tests/output/` (`dg06wardlist_*.xlsx`).

## Not covered

- Review List reports are not read.
- Only two Ward List layouts have been seen; unreadable patient lines are skipped with a **Check:** warning.
- Not yet tested: opening the `.xlsx` in Excel itself, a real Power Automate run, the Teams tab, importing the Power App solution, a real paste into Meditech.

## Patient data

`tests/fixtures/test_pdf_output.pdf` looks like real patient data. It is listed in `.gitignore` along with `tests/output/` and `dist/`. Keep real reports out of the repo and never upload them to the host. The `dg06wardlist*` fixtures are dummy test patients.

## License

PDF.js is Apache 2.0 licensed (`lib/PDFJS-LICENSE.txt`). The rest has no licence file yet.
