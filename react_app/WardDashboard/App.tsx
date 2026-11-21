import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDown, ArrowUp, Loader2, Upload } from "lucide-react";
import { version } from "../package.json";
import { directorateOf, isWardList, latestStatus, parseWardList, type Patient } from "./parse";
import { pdfToText } from "./pdf";
import { Button } from "./components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/select";
import { ChartContainer, ChartLegendContent, ChartTooltipContent, chartColor } from "./components/ui/chart";
import { WardChart } from "./components/WardChart";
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
    const [loading, setLoading] = useState("");
    const [admit, setAdmit] = useState(EMPTY_TIME);
    const [statusTime, setStatusTime] = useState(EMPTY_TIME);
    const [sort, setSort] = useState({ key: "ward", dir: 1 });

    useEffect(() => onCount(patients.length), [patients.length]);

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
        setAdmit(EMPTY_TIME);
        setStatusTime(EMPTY_TIME);
    };

    const directorates = useMemo(() => [...new Set(patients.map((p) => directorateOf(p.ward)))].sort(), [patients]);
    const statuses = useMemo(() => [...new Set(patients.map(statusOf))].sort(), [patients]);

    const rows = useMemo(() => {
        const col = COLUMNS.find((c) => c.key === sort.key) ?? COLUMNS[0];
        const now = Date.now();
        return patients
            .filter(
                (p) =>
                    (directorate === ALL || directorateOf(p.ward) === directorate) &&
                    (status === ALL || statusOf(p) === status) &&
                    timeOk(p.admitDateTime, admit, now) &&
                    timeOk(latestStatus(p).dt, statusTime, now),
            )
            .sort((a, b) => col.get(a).localeCompare(col.get(b), undefined, { numeric: true }) * sort.dir);
    }, [patients, directorate, status, admit, statusTime, sort]);

    const statusConfig = useMemo(() => Object.fromEntries(statuses.map((st) => [st, { label: st, color: colorOf(st) }])), [statuses]);

    const perWard = useMemo(() => count(rows.map((p) => chartWard(p.ward))), [rows]);
    const noPcpPerWard = useMemo(() => count(rows.filter((p) => statusOf(p) === NO_PCP).map((p) => chartWard(p.ward))), [rows]);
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
                <Upload className="h-4 w-4" />
                Choose reports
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
                    <span className="text-sm text-slate-500">{files.join(", ")}</span>
                    {loading && (
                        <span role="status" className="flex items-center gap-2 text-sm text-slate-700">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Importing {loading}
                        </span>
                    )}
                </div>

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
                                <div className="flex flex-wrap items-center gap-2">
                                    <Select value={directorate} onValueChange={setDirectorate}>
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
                                    <Button variant="ghost" size="sm" className="ml-auto" onClick={resetFilters}>
                                        Reset filters
                                    </Button>
                                </div>
                                <TimeFilter title="Admit date/time" value={admit} onChange={setAdmit} />
                                <TimeFilter title="Status date/time" hint="Patients with no status (No PCP) only match the quick select options" value={statusTime} onChange={setStatusTime} />
                            </CardContent>
                        </Card>

                        <div className="grid gap-4 md:grid-cols-2">
                            <WardChart title="Patients per ward" data={perWard} color="#2563eb" />
                            <WardChart title="No PCP per ward" data={noPcpPerWard} color="#2563eb" />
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
                                                    <TableCell key={c.key} style={c.key === "status" ? { color: colorOf(statusOf(p)), fontWeight: 600 } : undefined}>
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
        </div>
    );
}
