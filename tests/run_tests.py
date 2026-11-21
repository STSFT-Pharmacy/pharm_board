#!/usr/bin/env python3
"""Run: python3 tests/run_tests.py [-v]
Loads report_converter.html in headless Chrome with the example ward list and checks the CSV."""
import base64, csv, glob, re, zipfile, xml.etree.ElementTree as ET
import glob, html as H, io, json, os, subprocess, sys, tempfile
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
page = open(os.path.join(root, "report_converter.html"), encoding="utf-8").read()
files = {os.path.basename(p): open(p, encoding="utf-8", errors="replace").read()
         for p in [os.path.join(root, "tests/fixtures/dg06wardlist")]}
harness = page.replace('$("pick").onchange = (e) => handleFiles([...e.target.files]);', """
  (async () => {
    await handleFiles(Object.entries(%s).map(([name, t]) => ({ name, text: async () => t })));
    const o = document.createElement("pre"); o.id = "out";
    const buf = new Uint8Array(await buildXlsx(state.patients).arrayBuffer()); let b = ""; buf.forEach((x) => (b += String.fromCharCode(x)));
    o.textContent = JSON.stringify({ xlsx: btoa(b), status: $("status").innerText });
    document.body.appendChild(o);
  })();""" % json.dumps(files))

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
def read_xlsx(b64):
    """Reads the workbook the way Excel would: shared strings, sheet cells, and the table definition."""
    z = zipfile.ZipFile(io.BytesIO(base64.b64decode(b64)))
    assert z.testzip() is None
    for n in z.namelist(): ET.fromstring(z.read(n))  # every part is well-formed XML
    sst = [("".join(t.itertext())) for t in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS)]
    grid = []
    for row in ET.fromstring(z.read("xl/worksheets/sheet1.xml")).iter("{%s}row" % NS["m"]):
        cells = {}
        for c in row.findall("m:c", NS):
            col = re.match(r"[A-Z]+", c.get("r")).group()
            assert c.get("s") == "1", "every cell must use the Text format"
            v = c.find("m:v", NS)
            cells[col] = sst[int(v.text)] if v is not None else ""
        grid.append(cells)
    table = ET.fromstring(z.read("xl/tables/table1.xml"))
    names = [c.get("name") for c in table.find("m:tableColumns", NS)]
    letters = [chr(65 + i) if i < 26 else "A" + chr(65 + i - 26) for i in range(len(names))]
    assert grid[0] == dict(zip(letters, names)), "table columns must match the header row"
    assert table.get("name") == "WardList" and table.get("ref") == f"A1:{letters[-1]}{len(grid)}"
    assert names == EXPECTED_COLUMNS, f"columns are {names}"
    return [{n: r.get(l, "") for l, n in zip(letters, names)} for r in grid[1:]]

OUT = os.path.join(root, "tests", "output")
def save_output(name, b64):
    """Keeps the generated Excel table so it can be opened and inspected after a run."""
    os.makedirs(OUT, exist_ok=True)
    open(os.path.join(OUT, name + ".xlsx"), "wb").write(base64.b64decode(b64))

EXPECTED_COLUMNS = ["ward", "bed", "surname", "forename", "x_number", "dob", "age", "sex", "consultant", "admit_datetime",
                    "notes", "status_code", "status_datetime", "status_comment"]

def run(harness):
    # the page loads lib/ relative to itself, so the temporary page is written next to it
    p = os.path.join(root, "_harness.html"); open(p, "w", encoding="utf-8").write(harness)
    try:
        dom = subprocess.run(["google-chrome", "--headless=new", "--no-sandbox", "--virtual-time-budget=15000", "--dump-dom", "file://" + p],
                             capture_output=True, text=True).stdout
    finally: os.remove(p)
    return json.loads(H.unescape(dom.split('<pre id="out">')[1].split("</pre>")[0]))
out = run(harness)
rows = read_xlsx(out["xlsx"])
save_output("dg06wardlist_text", out["xlsx"])
by = {}
for r in rows: by.setdefault(r["bed"], r)  # bed 1 appears twice in the example
checks = [
    ("38 patients; only warning is the dummy TST status", len(rows) == 38 and out["status"].count("Check:") == 1 and "TST" in out["status"]),
    ("ward DG06", {r["ward"] for r in rows} == {"DG06"}),
    ("bed 1 name/mrn/notes", by["1"]["surname"] == "PEWS 13" and by["1"]["forename"] == "Test" and by["1"]["x_number"] == "X052646804"
        and by["1"]["notes"] == "Nomad Patient | Penshaw Pharmacy | Restricted Supply Arrangements" and by["1"]["status_code"] == "PRC"),
    ("admit date+time", by["1"]["admit_datetime"] == "2024-07-02 09:04" and by["1"]["dob"] == "2012-01-01"),
    ("blank DOB (bed 6)", by["6"]["dob"] == "" and by["6"]["age"] == "58" and by["6"]["consultant"] == "ITD.MP"),
    ("child age (bed 12, 18)", by["12"]["age"] == "1y 2m" and by["18"]["age"] == "1m 24d"),
    ("consultant on 2nd line (bed 8)", by["8"]["consultant"] == "JDTRAIN" and by["8"]["status_code"] == "TMR"),
    ("status comment (bed 22)", by["22"]["status_comment"] == "No queries"),
    ("page 4 layout, status comment (bed 29)", by["29"]["status_comment"] == "Multiple queries see PCP []"),
    ("long consultant (bed 33)", by["33"]["consultant"] == "NURDG/HMC"),
    ("no status", by["3"]["status_code"] == ""),
]
fails = 0
for name, ok in checks:
    print("PASS" if ok else "FAIL", name); fails += not ok
if fails or "-v" in sys.argv: print(out["status"]); print(rows[:2])
# ---- PDF: tests/fixtures/*.pdf (kept out of the repo if real; skipped if none) ----
import base64
pdfs = sorted(glob.glob(os.path.join(root, "tests/fixtures/*.pdf")))
import subprocess as _sp
_sp.run([sys.executable, os.path.join(root, "build.py")], check=True, capture_output=True)
dist = open(os.path.join(root, "dist", "index.html"), encoding="utf-8").read()
for pdf, page in [(p, pg) for p in pdfs for pg in (page, dist)]:
    b64 = base64.b64encode(open(pdf, "rb").read()).decode()
    h = page.replace('$("pick").onchange = (e) => handleFiles([...e.target.files]);', """
  (async () => {
    const bytes = Uint8Array.from(atob("%s"), (c) => c.charCodeAt(0));
    await handleFiles([{ name: "%s", arrayBuffer: async () => bytes.buffer }]);
    const o = document.createElement("pre"); o.id = "out";
    const buf = new Uint8Array(await buildXlsx(state.patients).arrayBuffer()); let b = ""; buf.forEach((x) => (b += String.fromCharCode(x)));
    o.textContent = JSON.stringify({ xlsx: btoa(b), status: $("status").innerText });
    document.body.appendChild(o);
  })();""" % (b64, os.path.basename(pdf)))
    o = run(h)
    rows = read_xlsx(o["xlsx"])
    save_output(os.path.splitext(os.path.basename(pdf))[0] + ("_single_file" if len(page) > 1e6 else "_source"), o["xlsx"])
    # expected count straight from pdftotext, independent of the page's own parser
    txt = subprocess.run(["pdftotext", "-layout", pdf, "-"], capture_output=True, text=True).stdout
    import re
    total = int(re.search(r"Total Patients on Ward:\s*(\d+)", txt).group(1))
    wards = [w for w in re.findall(r"^\s*([A-Z][A-Z0-9]{3,8})\s*$", txt, re.M)]
    KNOWN = {"PRC", "PRI", "TMR", "Q", "UQ", ""}
    want = dict(__import__("collections").Counter(re.findall(r"^([A-Z]{1,5})\s+\d{2}/\d{2}/\d{2}\s+\d{1,2}:\d{2}", txt, re.M)))
    if os.path.basename(pdf) == "dg06wardlist.pdf":  # the older single-ward layout
        pc = [
            (f"dg06wardlist.pdf [{'single file' if len(page) > 1e6 else 'source'}]: 38 patients, no warnings besides TST", len(rows) == 38 and o["status"].count("Check:") == 1 and "TST" in o["status"]),
            ("ward DG06", {r["ward"] for r in rows} == {"DG06"}),
            ("every row has bed, x_number, sex, admit datetime", all(r["bed"] and r["x_number"] and r["sex"] in "MF" and len(r["admit_datetime"]) == 16 for r in rows)),
        ]
        for name, ok in pc:
            print("PASS" if ok else "FAIL", name); fails += not ok
        if not all(ok for _, ok in pc): print(o["status"])
        continue
    beds_in_pdf = re.findall(r"^(\S+)[ \t]+\S.*X\d{9}", txt, re.M)
    pc = [
        (f"{os.path.basename(pdf)} [{'single file' if len(page) > 1e6 else 'source'}]: {total} patients, no warnings", len(rows) == total and "Check:" not in o["status"]),
        ("wards " + ",".join(wards), [w for i, w in enumerate(dict.fromkeys(r["ward"] for r in rows))] == list(dict.fromkeys(wards))),
        ("every row has bed, mrn, sex, admit datetime", all(r["bed"] and r["x_number"] and r["sex"] in "MF" and len(r["admit_datetime"]) == 16 for r in rows)),
        ("every row has a dob and age", all(r["dob"] and r["age"] for r in rows)),
        ("status counts match the PDF (" + ", ".join(f"{k} {v}" for k, v in sorted(want.items())) + ", blank " + str(total - sum(want.values())) + ")",
            {k: sum(r["status_code"] == k for r in rows) for k in want} == want and all(r["status_code"] in KNOWN for r in rows)),
        ("bed numbers match the PDF exactly (dots and leading zeros kept)", [r["bed"] for r in rows] == beds_in_pdf and any("." in b for b in beds_in_pdf)),
        ("no nhs_number column in the output", all("nhs_number" not in r for r in rows)),
    ]
    for name, ok in pc:
        print("PASS" if ok else "FAIL", name); fails += not ok
    if "-v" in sys.argv or not all(ok for _, ok in pc):
        print(o["status"]); print(rows[:2])

# ---- Filters: drive the page's filters and compare with an independent calculation ----
from datetime import datetime, timedelta
D = lambda s: datetime.strptime(s, "%Y-%m-%d %H:%M") if s else None
def hrs(n, unit): return timedelta(hours=n * (24 if unit == "days" else 1))
def within(v, ref, n, unit): return v is not None and v >= ref - hrs(n, unit)
def older(v, ref, n, unit): return v is None or v < ref - hrs(n, unit)   # no status counts as never updated
NOW = datetime(2026, 10, 29, 15, 1)   # the page is given this fixed "now" in the test
def rep(r): return NOW
scenarios = [
    ("status PRC only", 'filters.statuses = new Set(["PRC"])', lambda r: r["status_code"] == "PRC"),
    ("status None only", 'filters.statuses = new Set([""])', lambda r: r["status_code"] == ""),
    ("status Q + UQ", 'filters.statuses = new Set(["Q","UQ"])', lambda r: r["status_code"] in ("Q", "UQ")),
    ("ward DGC36 only", 'filters.wards = new Set(["DGC36"])', lambda r: r["ward"] == "DGC36"),
    ("admitted within 7 days", 'filters.admit.amount = "7"; filters.admit.unit = "days"', lambda r: within(D(r["admit_datetime"]), rep(r), 7, "days")),
    ("admitted within 48 hours", 'filters.admit.amount = "48"; filters.admit.unit = "hours"', lambda r: within(D(r["admit_datetime"]), rep(r), 48, "hours")),
    ("admitted more than 30 days ago", 'Object.assign(filters.admit, {mode: "older", amount: "30", unit: "days"})', lambda r: older(D(r["admit_datetime"]), rep(r), 30, "days")),
    ("admit date range", 'Object.assign(filters.admit, {from: "2026-10-15", to: "2026-10-20"})', lambda r: "2026-10-15" <= r["admit_datetime"][:10] <= "2026-10-20"),
    ("status updated within 48 hours", 'filters.status.amount = "48"; filters.status.unit = "hours"', lambda r: within(D(r["status_datetime"]), rep(r), 48, "hours")),
    ("status not updated for 7+ days (incl. none)", 'Object.assign(filters.status, {mode: "older", amount: "7", unit: "days"})', lambda r: older(D(r["status_datetime"]), rep(r), 7, "days")),
    ("status date range (excludes none)", 'Object.assign(filters.status, {from: "2026-10-26", to: "2026-10-27"})', lambda r: r["status_datetime"] != "" and "2026-10-26" <= r["status_datetime"][:10] <= "2026-10-27"),
    ("combined: 2 wards + Q/None + admitted 30+ days ago",
        'filters.wards = new Set(["DGB28","DGD48"]); filters.statuses = new Set(["Q",""]); Object.assign(filters.admit, {mode: "older", amount: "30", unit: "days"})',
        lambda r: r["ward"] in ("DGB28", "DGD48") and r["status_code"] in ("Q", "") and older(D(r["admit_datetime"]), rep(r), 30, "days")),
    # the same filters set by clicking the page's own buttons and tick boxes
    ("UI: quick '7 days' button + untick None",
        '$("filters").querySelector(\'fieldset[data-k="admit"] [data-amount="7"]\').click(); const b = $("filters").querySelector(\'[data-list="statuses"] input[data-v=""]\'); b.checked = false; b.dispatchEvent(new Event("input", {bubbles: true}))',
        lambda r: within(D(r["admit_datetime"]), rep(r), 7, "days") and r["status_code"] != ""),
    ("UI: status None-only via 'None' link then tick None",
        '$("filters").querySelector(\'[data-act="statusesNone"]\').click(); const c = $("filters").querySelector(\'[data-list="statuses"] input[data-v=""]\'); c.checked = true; c.dispatchEvent(new Event("input", {bubbles: true}))',
        lambda r: r["status_code"] == ""),
    ("UI: Surgery group box selects only its wards",
        '$("filters").querySelector(\'[data-act="wardsNone"]\').click(); const g = $("filters").querySelector(\'input[data-group="Surgery"]\'); g.checked = true; g.dispatchEvent(new Event("input", {bubbles: true}))',
        lambda r: r["ward"] in ("DGC36", "DGD48")),
    ("UI: unticking the Medicine group removes DGB28",
        'const m = $("filters").querySelector(\'input[data-group="Medicine"]\'); m.checked = false; m.dispatchEvent(new Event("input", {bubbles: true}))',
        lambda r: r["ward"] != "DGB28"),
    ("UI: Clear button resets a time filter",
        'filters.admit.amount = "1"; $("filters").querySelector(\'fieldset[data-k="admit"] [data-act="clear"]\').click()', lambda r: True),
]
GROUP_CASES = {"DGC30": "Surgery", "DGC31": "Surgery", "DGD48": "Surgery", "DGB21": "COTE", "DGD46": "COTE", "DGF61": "COTE", "DGE56": "COTE",
               "DGB26": "Medicine", "DGB28": "Medicine", "DGE55": "Medicine", "EAU:1-3": "Emergency", "EAU-SR": "Emergency",
               "DGCCU": "Emergency", "DGCPAU": "Emergency", "DGB20": "Emergency", "DGB22": "Emergency", "STEAU": "South Tyneside", "STWARD1": "South Tyneside", "STWARD10": "South Tyneside", "STSURGIP": "South Tyneside",
               "DGF63": "Paediatrics", "DGF64": "Paediatrics", "DGF65": "Paediatrics", "DGNICU": "Paediatrics", "XYZ99": "Other"}
fixture = os.path.join(root, "tests/fixtures/test_pdf_output.pdf")
if os.path.exists(fixture):
    b64 = base64.b64encode(open(fixture, "rb").read()).decode()
    h = page.replace('$("pick").onchange = (e) => handleFiles([...e.target.files]);', """
  (async () => {
    const bytes = Uint8Array.from(atob("%s"), (c) => c.charCodeAt(0));
    await handleFiles([{ name: "test_pdf_output.pdf", arrayBuffer: async () => bytes.buffer }]);
    // fixed "now" so the filters can be checked exactly
    const RealDate = Date, FIXED = new RealDate(2026, 9, 29, 15, 1).getTime();
    window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(FIXED); } static now() { return FIXED; } };
    const full = state.patients.length, res = [];
    for (const js of %s) {
      buildFilters(); view.sortCol = "";
      eval(js); syncFilters(); refreshView();
      const buf = new Uint8Array(await buildXlsx(visiblePatients()).arrayBuffer()); let b = ""; buf.forEach((x) => (b += String.fromCharCode(x)));
      res.push({ dom: $("grid").tBodies[0].rows.length, count: $("count").textContent, xlsx: btoa(b) });
    }
    // ward group mapping, and the group box showing "partly ticked"
    const codes = %s;
    const groups = Object.fromEntries(codes.map((c) => [c, groupOf(c)]));
    buildFilters();
    const one = $("filters").querySelector('[data-list="wards"] input[data-v="DGD48"]');
    one.checked = false; one.dispatchEvent(new Event("input", { bubbles: true }));
    const sg = $("filters").querySelector('input[data-group="Surgery"]');
    const partly = { checked: sg.checked, indeterminate: sg.indeterminate };
    // sorting by a column header, and the full export, after a reset
    buildFilters();
    const th = $("grid").querySelector('th[data-sort="admit_datetime"]'); th.click();
    const idx = [...$("grid").tHead.rows[0].cells].findIndex((c) => c.dataset.sort === "admit_datetime");
    const sorted = [...$("grid").tBodies[0].rows].map((r) => r.cells[idx].textContent);
    const o = document.createElement("pre"); o.id = "out";
    o.textContent = JSON.stringify({ res, full, sorted, groups, partly });
    document.body.appendChild(o);
  })();""" % (b64, json.dumps([s[1] for s in scenarios]), json.dumps(list(GROUP_CASES))))
    o = run(h)
    full_rows = read_xlsx(base64.b64encode(open(os.path.join(OUT, "test_pdf_output_source.xlsx"), "rb").read()).decode())
    print()
    for (name, _, pred), r in zip(scenarios, o["res"]):
        want = [x["x_number"] for x in full_rows if pred(x)]
        got_rows = read_xlsx(r["xlsx"]) if want or r["dom"] else []
        got = [x["x_number"] for x in got_rows]
        ok = got == want and r["dom"] == len(want) and r["count"].startswith(f"Showing {len(want)} of {len(full_rows)}")
        print("PASS" if ok else "FAIL", f"filter: {name} ({len(want)} rows)"); fails += not ok
        if not ok: print("   expected", len(want), "got xlsx", len(got), "table", r["dom"], r["count"])
    ok = o["groups"] == GROUP_CASES
    print("PASS" if ok else "FAIL", "ward codes map to the right group", "" if ok else {k: o["groups"][k] for k in GROUP_CASES if o["groups"][k] != GROUP_CASES[k]}); fails += not ok
    ok = o["partly"] == {"checked": False, "indeterminate": True}
    print("PASS" if ok else "FAIL", "group box is 'partly ticked' when one ward is unticked", o["partly"]); fails += not ok
    asc = o["sorted"]
    ok = asc == sorted(asc) and len(asc) == len(full_rows)
    print("PASS" if ok else "FAIL", "sort by admit_datetime (click header)"); fails += not ok

# ---- Copy all ward codes button: works with no file loaded, sits left of the file chooser ----
h = page.replace('$("pick").onchange = (e) => handleFiles([...e.target.files]);', """
  (async () => {
    let copied = null;
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t) => { copied = t; } }, configurable: true });
    $("copyWards").click();
    await new Promise((r) => setTimeout(r, 100));
    const o = document.createElement("pre"); o.id = "out";
    const b = $("copyWards").getBoundingClientRect(), f = $("pick").getBoundingClientRect();
    o.textContent = JSON.stringify({ copied, msg: $("copyMsg").textContent, visible: b.width > 0, leftOfFile: b.right <= f.left, sameRow: Math.abs(b.top - f.top) < 30 });
    document.body.appendChild(o);
  })();""")
o = run(h)
want = open(os.path.join(root, "tests/fixtures/ward_codes.txt")).read().split()
lines = (o["copied"] or "").split("\n")
for name, ok in [
    (f"copy button: {len(want)} ward codes, one per line, in directory order", lines == want),
    ("copy button: no blank lines or spaces, no trailing newline", all(l and l == l.strip() for l in lines)),
    ("copy button: confirmation message shown", o["msg"] == f"Copied {len(want)} ward codes"),
    ("copy button: visible with no file loaded, left of the file chooser on the same row", o["visible"] and o["leftOfFile"] and o["sameRow"]),
]:
    print("PASS" if ok else "FAIL", name); fails += not ok
sys.exit(1 if fails else 0)
