import { useEffect, useMemo, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDown, ArrowUp, Check, ChevronDown, BookOpen, Copy, Loader2, Upload, X } from "lucide-react";
import { version } from "../package.json";
import { ALL_WARDS, directorateOf, isMedicalBoarder, isWardList, latestStatus, parseWardList, type Patient } from "./parse";
import { GUIDE_PDF } from "./guide";
import { openPdf, pdfToText } from "./pdf";
import { Button } from "./components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./components/ui/card";
import { Checkbox } from "./components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/select";
import { ChartContainer, ChartLegendContent, ChartTooltipContent, chartColor } from "./components/ui/chart";
import { FilterField } from "./components/FilterField";
import { EMPTY_TIME, TimeFilter, timeOk } from "./components/TimeFilter";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./components/ui/table";

const NO_PCP = "No PCP";
const STATUS_COLORS: Record<string, string> = {
    PRC: "#16a34a",
    PRI: "#2563eb",
    TMR: "#7c3aed",
    Q: "#f59e0b",
    [NO_PCP]: "#dc2626",
    UQ: "#fb7185",
};
const colorOf = (status: string) => STATUS_COLORS[status] ?? "#64748b";
const BANDS = ["Breached", "Due soon", "On track"] as const;
const BAND_COLORS: Record<string, string> = { Breached: "#dc2626", "Due soon": "#f59e0b", "On track": "#16a34a" };
const bandOf = (hrs: number) => (hrs >= 24 ? "Breached" : hrs >= 18 ? "Due soon" : "On track");
const AGEING: [string, number, number][] = [
    ["0 to 6 hrs", 0, 6],
    ["6 to 12 hrs", 6, 12],
    ["12 to 18 hrs", 12, 18],
    ["18 to 24 hrs", 18, 24],
    ["24 to 48 hrs", 24, 48],
    ["48+ hrs", 48, Infinity],
];
const duration = (hrs: number) => {
    const m = Math.round(hrs * 60);
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
};

const chartWard = (ward: string) => (/^EAU[-:]/.test(ward) ? "EAU" : ward);
const statusOf = (p: Patient) => latestStatus(p).code || NO_PCP;
const KNOWN_STATUS = ["PRC", "PRI", "TMR", "Q", "UQ"];
const ALL = "all";

const COLUMNS: { key: string; label: string; get: (p: Patient) => string }[] = [
    { key: "directorate", label: "Directorate", get: (p) => directorateOf(p.ward) },
    { key: "ward", label: "Ward", get: (p) => p.ward },
    { key: "bed", label: "Bed", get: (p) => p.bed },
    { key: "surname", label: "Surname", get: (p) => p.surname },
    { key: "forename", label: "Forename", get: (p) => p.forename },
    { key: "mrn", label: "X number", get: (p) => p.mrn },
    { key: "age", label: "Age", get: (p) => p.age },
    { key: "sex", label: "Sex", get: (p) => p.sex },
    { key: "consultant", label: "Consultant", get: (p) => p.consultant },
    { key: "admit", label: "Admitted", get: (p) => p.admitDateTime },
    { key: "status", label: "Status", get: statusOf },
    { key: "statusAt", label: "Status set", get: (p) => latestStatus(p).dt },
];

const EXPORT: [string, (p: Patient) => string][] = [
    ["ward", (p) => p.ward],
    ["bed", (p) => p.bed],
    ["surname", (p) => p.surname],
    ["forename", (p) => p.forename],
    ["x_number", (p) => p.mrn],
    ["dob", (p) => p.dob],
    ["age", (p) => p.age],
    ["sex", (p) => p.sex],
    ["consultant", (p) => p.consultant],
    ["admit_datetime", (p) => p.admitDateTime],
    ["notes", (p) => p.notes.join(" | ")],
    ["status_code", (p) => latestStatus(p).code],
    ["status_datetime", (p) => latestStatus(p).dt],
    ["status_comment", (p) => latestStatus(p).comment],
];

const copyText = async (text: string) => {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;left:-9999px;top:0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        return ok;
    }
};

const count = (values: string[]) => {
    const m = new Map<string, number>();
    values.forEach((v) => m.set(v, (m.get(v) ?? 0) + 1));
    return [...m].map(([name, value]) => ({ name, value })).sort((a, b) => a.name.localeCompare(b.name));
};

export function App({ onCount }: { onCount: (n: number) => void }) {
    const [patients, setPatients] = useState<Patient[]>([]);
    const [files, setFiles] = useState<string[]>([]);
    const [warnings, setWarnings] = useState<string[]>([]);
    const [directorate, setDirectorate] = useState(ALL);
    const [status, setStatus] = useState(ALL);
    const [selectedWards, setSelectedWards] = useState<string[]>([]);
    const [boarders, setBoarders] = useState(ALL);
    const [loading, setLoading] = useState("");
    const [copied, setCopied] = useState("");
    const [wardsCopied, setWardsCopied] = useState("");
    const [cellCopied, setCellCopied] = useState("");
    const [guide, setGuide] = useState(false);
    const [guideStatus, setGuideStatus] = useState("");
    const guideHost = useRef<HTMLDivElement>(null);
    const guideDrawn = useRef(false);
    const [admit, setAdmit] = useState(EMPTY_TIME);
    const [statusTime, setStatusTime] = useState(EMPTY_TIME);
    const [sort, setSort] = useState({ key: "ward", dir: 1 });

    useEffect(() => onCount(patients.length), [patients.length]);

    useEffect(() => {
        if (!guide || guideDrawn.current || !GUIDE_PDF) return;
        guideDrawn.current = true;
        setGuideStatus("Loading guide");
        (async () => {
            try {
                const doc = await openPdf(Uint8Array.from(atob(GUIDE_PDF), (c) => c.charCodeAt(0)));
                for (let n = 1; n <= doc.numPages; n++) {
                    const page = await doc.getPage(n);
                    const viewport = page.getViewport({ scale: 1.5 });
                    const canvas = document.createElement("canvas");
                    canvas.width = viewport.width;
                    canvas.height = viewport.height;
                    canvas.className = "h-auto w-full rounded-md border border-slate-200 bg-white shadow-sm";
                    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
                    guideHost.current?.appendChild(canvas);
                }
                setGuideStatus("");
            } catch (err) {
                guideDrawn.current = false;
                setGuideStatus(`Could not open the guide (${(err as Error).message}).`);
            }
        })();
    }, [guide]);

    const load = async (list: File[]) => {
        const nextPatients: Patient[] = [];
        const nextFiles: string[] = [];
        const nextWarnings: string[] = [];
        for (const f of list) {
            setLoading(f.name);
            await new Promise((resolve) => setTimeout(resolve, 0));
            let text: string;
            if (/\.pdf$/i.test(f.name)) {
                try {
                    text = await pdfToText(new Uint8Array(await f.arrayBuffer()));
                } catch (err) {
                    nextWarnings.push(`Could not read "${f.name}" as a PDF (${(err as Error).message}).`);
                    continue;
                }
            } else text = await f.text();
            if (!isWardList(text)) {
                nextWarnings.push(`"${f.name}" is not a Ward List report.`);
                continue;
            }
            const r = parseWardList(text, f.name);
            nextPatients.push(...r.patients);
            nextFiles.push(`${f.name}: ${r.patients.length} patients`);
            const odd = [...new Set(r.patients.flatMap((p) => p.statuses.map((s) => s.code)).filter((c) => !KNOWN_STATUS.includes(c)))];
            if (odd.length) nextWarnings.push(`${f.name}: unrecognised status code(s) ${odd.join(", ")}.`);
            r.warnings.forEach((w) => nextWarnings.push(`${f.name}: ${w}`));
        }
        setPatients(nextPatients);
        setFiles(nextFiles);
        setWarnings(nextWarnings);
        resetFilters();
        setLoading("");
    };

    const resetFilters = () => {
        setDirectorate(ALL);
        setStatus(ALL);
        setSelectedWards([]);
        setBoarders(ALL);
        setAdmit(EMPTY_TIME);
        setStatusTime(EMPTY_TIME);
    };

    const copyRows = async () => {
        const clean = (v: string) => v.replace(/[\t\r\n]+/g, " ");
        const text = [EXPORT.map(([h]) => h), ...rows.map((p) => EXPORT.map(([, get]) => get(p)))].map((r) => r.map(clean).join("\t")).join("\n");
        setCopied((await copyText(text)) ? `Copied ${rows.length} patients` : "Copy failed");
        setTimeout(() => setCopied(""), 3000);
    };

    const copyWards = async () => {
        setWardsCopied((await copyText(ALL_WARDS.join("\n"))) ? `Copied ${ALL_WARDS.length} ward codes` : "Copy failed");
        setTimeout(() => setWardsCopied(""), 3000);
    };

    const cellCopy = (text: string) => ({
        title: "Click to copy",
        className: "cursor-pointer hover:bg-slate-100",
        onClick: async () => {
            setCellCopied((await copyText(text)) ? `Copied ${text}` : "Copy failed");
            setTimeout(() => setCellCopied(""), 2000);
        },
    });

    const directorates = useMemo(() => [...new Set(patients.map((p) => directorateOf(p.ward)))].sort(), [patients]);
    const wardOptions = useMemo(
        () => [...new Set(patients.filter((p) => directorate === ALL || directorateOf(p.ward) === directorate).map((p) => chartWard(p.ward)))].sort(),
        [patients, directorate],
    );
    const statuses = useMemo(() => [...new Set(patients.map(statusOf))].sort(), [patients]);

    const rows = useMemo(() => {
        const col = COLUMNS.find((c) => c.key === sort.key) ?? COLUMNS[0];
        const now = Date.now();
        return patients
            .filter(
                (p) =>
                    (directorate === ALL || directorateOf(p.ward) === directorate) &&
                    (selectedWards.length === 0 || selectedWards.includes(chartWard(p.ward))) &&
                    (status === ALL || statusOf(p) === status) &&
                    (boarders === ALL || isMedicalBoarder(p)) &&
                    timeOk(p.admitDateTime, admit, now) &&
                    timeOk(latestStatus(p).dt, statusTime, now),
            )
            .sort((a, b) => col.get(a).localeCompare(col.get(b), undefined, { numeric: true }) * sort.dir);
    }, [patients, directorate, selectedWards, status, boarders, admit, statusTime, sort]);

    const statusConfig = useMemo(() => Object.fromEntries(statuses.map((st) => [st, { label: st, color: colorOf(st) }])), [statuses]);

    const perWard = useMemo(() => count(rows.map((p) => chartWard(p.ward))), [rows]);
    const waiting = useMemo(() => {
        const now = Date.now();
        return rows
            .filter((p) => statusOf(p) === NO_PCP)
            .map((p) => ({ p, hrs: Math.max(0, (now - new Date(p.admitDateTime.replace(" ", "T")).getTime()) / 36e5) }))
            .sort((a, b) => b.hrs - a.hrs);
    }, [rows]);
    const ageing = useMemo(() => AGEING.map(([name, lo, hi]) => ({ name, value: waiting.filter((w) => w.hrs >= lo && w.hrs < hi).length, color: lo >= 24 ? BAND_COLORS.Breached : lo >= 18 ? BAND_COLORS["Due soon"] : BAND_COLORS["On track"] })), [waiting]);
    const wardSummary = useMemo(
        () =>
            [...new Set(rows.map((p) => chartWard(p.ward)))]
                .map((ward) => {
                    const total = rows.filter((p) => chartWard(p.ward) === ward).length;
                    const inWard = waiting.filter((w) => chartWard(w.p.ward) === ward);
                    return {
                        ward,
                        total,
                        noPcp: inWard.length,
                        breached: inWard.filter((w) => bandOf(w.hrs) === "Breached").length,
                        dueSoon: inWard.filter((w) => bandOf(w.hrs) === "Due soon").length,
                        seen: Math.round(((total - inWard.length) / total) * 100),
                        oldest: inWard.length ? inWard[0].hrs : null,
                    };
                })
                .sort((a, b) => b.breached - a.breached || b.dueSoon - a.dueSoon || b.noPcp - a.noPcp),
        [rows, waiting],
    );
    const perStatus = useMemo(() => count(rows.map(statusOf)), [rows]);
    const perDirectorate = useMemo(
        () =>
            [...new Set(rows.map((p) => directorateOf(p.ward)))].sort().map((name) => {
                const inDir = rows.filter((p) => directorateOf(p.ward) === name);
                return Object.fromEntries([["name", name], ...statuses.map((s) => [s, inDir.filter((p) => statusOf(p) === s).length])]);
            }),
        [rows, statuses],
    );

    const picker = (
        <Button asChild variant="outline">
            <label className="cursor-pointer">
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {loading ? `Importing ${loading}` : "Choose reports"}
                <input
                    disabled={!!loading}
                    type="file"
                    multiple
                    accept=".pdf,.txt,text/plain,application/pdf"
                    className="hidden"
                    onChange={(e) => {
                        load([...(e.target.files ?? [])]);
                        e.target.value = "";
                    }}
                />
            </label>
        </Button>
    );

    return (
        <div className="min-h-full p-4 text-slate-900">
            <div className="mx-auto flex max-w-7xl flex-col gap-4">
                <div className="flex flex-wrap items-center gap-3">
                    <h1 className="text-xl font-semibold">
                        Ward List Dashboard <span className="text-sm font-normal text-slate-500">v{version}</span>
                    </h1>
                    {(patients.length > 0 || loading) && picker}
                    <Button variant="outline" title="Copy every ward code to paste into Excel" onClick={copyWards}>
                        {wardsCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                        {wardsCopied || "Copy all ward codes"}
                    </Button>
                    {patients.length > 0 && (
                        <Button variant="destructive" title="Copy patients (no NHS number) to paste into Excel" onClick={copyRows}>
                            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                            {copied || "Copy patients"}
                        </Button>
                    )}
                    <span className="text-sm text-slate-500">{files.join(", ")}</span>
                    {cellCopied && (
                        <span role="status" className="ml-auto text-sm text-slate-700">
                            {cellCopied}
                        </span>
                    )}
                    <Button variant="success" size="sm" className={cellCopied ? "" : "ml-auto"} onClick={() => setGuide((g) => !g)}>
                        {guide ? <X className="h-4 w-4" /> : <BookOpen className="h-4 w-4" />}
                        {guide ? "Close guide" : "Guide"}
                    </Button>
                </div>

                <div className={guide ? "hidden" : "flex flex-col gap-4"}>
                {warnings.map((w) => (
                    <p key={w} className="text-sm text-red-600">
                        Check: {w}
                    </p>
                ))}

                {patients.length === 0 ? (
                    !loading && <div className="flex justify-center py-24">{picker}</div>
                ) : (
                    <>
                        <Card>
                            <CardContent className="flex flex-col gap-2 p-3">
                                <div className="flex flex-wrap items-end gap-2">
                                    <FilterField label="Directorate">
                                        <Select
                                            value={directorate}
                                            onValueChange={(d) => {
                                                setDirectorate(d);
                                                setSelectedWards([]);
                                            }}
                                        >
                                            <SelectTrigger aria-label="Directorate" className="h-8">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value={ALL}>All directorates</SelectItem>
                                                {directorates.map((d) => (
                                                    <SelectItem key={d} value={d}>
                                                        {d}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </FilterField>
                                    <FilterField label="Wards">
                                        <Popover>
                                            <PopoverTrigger asChild>
                                                <Button variant="outline" size="sm" className="h-8 w-44 justify-between font-normal" aria-label="Wards">
                                                    {selectedWards.length === 0 ? "All wards" : selectedWards.length === 1 ? selectedWards[0] : `${selectedWards.length} wards`}
                                                    <ChevronDown className="h-4 w-4 opacity-50" />
                                                </Button>
                                            </PopoverTrigger>
                                            <PopoverContent className="flex max-h-80 w-56 flex-col gap-1 overflow-auto p-2">
                                                <Button variant="ghost" size="sm" className="justify-start" onClick={() => setSelectedWards([])}>
                                                    Clear selection
                                                </Button>
                                                {wardOptions.map((w) => (
                                                    <label key={w} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-sm hover:bg-slate-100">
                                                        <Checkbox
                                                            checked={selectedWards.includes(w)}
                                                            onCheckedChange={(on) => setSelectedWards((cur) => (on ? [...cur, w] : cur.filter((x) => x !== w)))}
                                                        />
                                                        {w}
                                                    </label>
                                                ))}
                                            </PopoverContent>
                                        </Popover>
                                    </FilterField>
                                    <FilterField label="Status">
                                        <Select value={status} onValueChange={setStatus}>
                                            <SelectTrigger aria-label="Status" className="h-8">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value={ALL}>All statuses</SelectItem>
                                                {statuses.map((s) => (
                                                    <SelectItem key={s} value={s}>
                                                        {s}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </FilterField>
                                    <FilterField label="Medical boarders">
                                        <Select value={boarders} onValueChange={setBoarders}>
                                            <SelectTrigger aria-label="Medical boarders" className="h-8 w-56">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value={ALL}>All patients</SelectItem>
                                                <SelectItem value="boarders">Medical boarders only</SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </FilterField>
                                    <Button variant="ghost" size="sm" className="ml-auto" onClick={resetFilters}>
                                        Reset filters
                                    </Button>
                                </div>
                                <TimeFilter title="Admit date/time" value={admit} onChange={setAdmit} />
                                <TimeFilter title="Status date/time" hint="Patients with no status (No PCP) only match the quick select options" value={statusTime} onChange={setStatusTime} />
                            </CardContent>
                        </Card>

                        <div className="grid gap-4 md:grid-cols-2">
                            <Card>
                                <CardHeader>
                                    <CardTitle>No PCP waiting time</CardTitle>
                                </CardHeader>
                                <CardContent>
                                    <ChartContainer config={{ value: { label: "Patients", color: "#16a34a" } }}>
                                        <BarChart data={ageing}>
                                            <CartesianGrid vertical={false} />
                                            <XAxis dataKey="name" interval={0} tickLine={false} />
                                            <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                                            <Tooltip content={<ChartTooltipContent />} cursor={{ fill: "rgba(100,116,139,0.1)" }} />
                                            <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                                                {ageing.map((d) => (
                                                    <Cell key={d.name} fill={d.color} />
                                                ))}
                                            </Bar>
                                        </BarChart>
                                    </ChartContainer>
                                </CardContent>
                            </Card>
                            <Card>
                                <CardHeader>
                                    <CardTitle>Ward summary</CardTitle>
                                </CardHeader>
                                <CardContent className="max-h-80 overflow-auto p-0">
                                    <Table>
                                        <TableHeader>
                                            <TableRow>
                                                {["Ward", "Patients", "No PCP", "Breached", "Due soon", "% seen", "Oldest wait"].map((h) => (
                                                    <TableHead key={h}>{h}</TableHead>
                                                ))}
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {wardSummary.map((w) => (
                                                <TableRow key={w.ward}>
                                                    <TableCell {...cellCopy(w.ward)}>{w.ward}</TableCell>
                                                    <TableCell {...cellCopy(String(w.total))}>{w.total}</TableCell>
                                                    <TableCell {...cellCopy(String(w.noPcp))}>{w.noPcp}</TableCell>
                                                    <TableCell {...cellCopy(String(w.breached))} style={w.breached ? { color: BAND_COLORS.Breached, fontWeight: 600 } : undefined}>
                                                        {w.breached}
                                                    </TableCell>
                                                    <TableCell {...cellCopy(String(w.dueSoon))} style={w.dueSoon ? { color: BAND_COLORS["Due soon"], fontWeight: 600 } : undefined}>
                                                        {w.dueSoon}
                                                    </TableCell>
                                                    <TableCell {...cellCopy(`${w.seen}%`)}>{w.seen}%</TableCell>
                                                    <TableCell {...cellCopy(w.oldest === null ? "" : duration(w.oldest))}>{w.oldest === null ? "" : duration(w.oldest)}</TableCell>
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                </CardContent>
                            </Card>
                        </div>

                        <Card>
                            <CardHeader>
                                <CardTitle>No PCP priority list ({waiting.length})</CardTitle>
                            </CardHeader>
                            <CardContent className="max-h-96 overflow-auto p-0">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            {["Ward", "Bed", "Surname", "Forename", "Admitted", "Waiting", "Time left", "Band"].map((h) => (
                                                <TableHead key={h}>{h}</TableHead>
                                            ))}
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {waiting.map(({ p, hrs }, i) => (
                                            <TableRow key={`${p.ward}-${p.bed}-${p.mrn}-${i}`}>
                                                <TableCell {...cellCopy(p.ward)}>{p.ward}</TableCell>
                                                <TableCell {...cellCopy(p.bed)}>{p.bed}</TableCell>
                                                <TableCell {...cellCopy(p.surname)}>{p.surname}</TableCell>
                                                <TableCell {...cellCopy(p.forename)}>{p.forename}</TableCell>
                                                <TableCell {...cellCopy(p.admitDateTime)}>{p.admitDateTime}</TableCell>
                                                <TableCell {...cellCopy(duration(hrs))}>{duration(hrs)}</TableCell>
                                                <TableCell {...cellCopy(hrs >= 24 ? `Overdue ${duration(hrs - 24)}` : duration(24 - hrs))}>
                                                    {hrs >= 24 ? `Overdue ${duration(hrs - 24)}` : duration(24 - hrs)}
                                                </TableCell>
                                                <TableCell {...cellCopy(bandOf(hrs))} style={{ color: BAND_COLORS[bandOf(hrs)], fontWeight: 600 }}>{bandOf(hrs)}</TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </CardContent>
                        </Card>

                        <div className="grid gap-4 md:grid-cols-2">
                            <Card className="md:col-span-2">
                                <CardHeader>
                                    <CardTitle>Patients per ward</CardTitle>
                                </CardHeader>
                                <CardContent>
                                    <ChartContainer config={{ value: { label: "Patients", color: "#2563eb" } }}>
                                        <BarChart data={perWard}>
                                            <CartesianGrid vertical={false} />
                                            <XAxis dataKey="name" interval={0} angle={-45} textAnchor="end" height={60} tickLine={false} />
                                            <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                                            <Tooltip content={<ChartTooltipContent />} cursor={{ fill: "rgba(100,116,139,0.1)" }} />
                                            <Bar dataKey="value" fill={chartColor("value")} radius={[4, 4, 0, 0]} />
                                        </BarChart>
                                    </ChartContainer>
                                </CardContent>
                            </Card>
                            <Card>
                                <CardHeader>
                                    <CardTitle>Status split</CardTitle>
                                </CardHeader>
                                <CardContent>
                                    <ChartContainer config={statusConfig}>
                                        <PieChart>
                                            <Pie data={perStatus} dataKey="value" nameKey="name" outerRadius={90} label>
                                                {perStatus.map((d) => (
                                                    <Cell key={d.name} fill={chartColor(d.name)} />
                                                ))}
                                            </Pie>
                                            <Tooltip content={<ChartTooltipContent />} />
                                            <Legend content={<ChartLegendContent />} />
                                        </PieChart>
                                    </ChartContainer>
                                </CardContent>
                            </Card>
                            <Card>
                                <CardHeader>
                                    <CardTitle>Patients per directorate by status</CardTitle>
                                </CardHeader>
                                <CardContent>
                                    <ChartContainer config={statusConfig}>
                                        <BarChart data={perDirectorate}>
                                            <CartesianGrid vertical={false} />
                                            <XAxis dataKey="name" interval={0} tickLine={false} />
                                            <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                                            <Tooltip content={<ChartTooltipContent />} cursor={{ fill: "rgba(100,116,139,0.1)" }} />
                                            <Legend content={<ChartLegendContent />} />
                                            {statuses.map((st) => (
                                                <Bar key={st} dataKey={st} stackId="a" fill={chartColor(st)} />
                                            ))}
                                        </BarChart>
                                    </ChartContainer>
                                </CardContent>
                            </Card>
                        </div>

                        <Card>
                            <CardHeader>
                                <CardTitle>Patients ({rows.length})</CardTitle>
                            </CardHeader>
                            <CardContent className="max-h-[32rem] overflow-auto p-0">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            {COLUMNS.map((c) => (
                                                <TableHead key={c.key}>
                                                    <button className="inline-flex items-center gap-1" onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? -s.dir : 1 }))}>
                                                        {c.label}
                                                        {sort.key === c.key && (sort.dir === 1 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                                                    </button>
                                                </TableHead>
                                            ))}
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {rows.map((p, i) => (
                                            <TableRow key={`${p.ward}-${p.bed}-${p.mrn}-${i}`}>
                                                {COLUMNS.map((c) => (
                                                    <TableCell key={c.key} {...cellCopy(c.get(p))} style={c.key === "status" ? { color: colorOf(statusOf(p)), fontWeight: 600 } : undefined}>
                                                        {c.get(p)}
                                                    </TableCell>
                                                ))}
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </CardContent>
                        </Card>
                    </>
                )}
                </div>

                <div className={guide ? "mx-auto flex w-full max-w-4xl flex-col gap-4" : "hidden"}>
                    {!GUIDE_PDF && <p className="py-16 text-center text-slate-500">The guide has not been added to this build yet.</p>}
                    {guideStatus && <p className="text-sm text-slate-600">{guideStatus}</p>}
                    <div ref={guideHost} className="flex flex-col gap-4" />
                </div>
            </div>
        </div>
    );
}
