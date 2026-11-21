# Ward List Converter: React rebuild

Rebuild of `report_converter.html` as a React app (in `react_app/`) that ships inside a Power Apps solution. The old page, `build.py` and `tests/` stay as the reference until the React version replaces them.

## Rules

1. Punctuation: no em dashes. No hyphens or dashes as sentence punctuation in UI text, docs or messages. Hyphens stay where they are required (code, file names, CSS classes, CLI flags, ward codes such as `EAU-SR`) or when stated otherwise.
2. No code comments. Code must read clearly without them. This includes JSX comments, CSS comments and config files where the format allows it.
3. Components stay clear, separate, and work as a whole. Do not split a component or abstract logic unless it is used more than once. One use means it stays inline in its parent. When a second use appears, extract then.
4. UI is clean and simple. Tailwind CSS for all styling, shadcn/ui components where one fits (button, select, checkbox, table, tabs, card, popover). No custom CSS files beyond the Tailwind entry. No decorative extras.
5. The React build is part of the solution build. One command builds the app and places the output into the solution folder, so a solution zip can never ship stale UI. Do not leave a manual copy step.

## Standing constraints

- Everything runs in the browser. Reports are read locally and never uploaded.
- Real patient data never goes in the repo. Only the dummy `dg06wardlist*` fixtures may be committed.
- The NHS number is never part of any output or view.
- Keep behaviour of the existing parser (`parseWardList`) and Excel export (table name `WardList`, every cell Text, same 14 columns) unless told otherwise.
- Do not add features, options or dependencies that were not asked for.

## Delivery

The app is a Power Apps PCF code component (React virtual or standard control) inside a solution. The solution build (`pac`/msbuild) runs the React build, so the bundle is always part of the solution zip.

## Scope of the first version

Load a ward list (PDF or text), parse it, then show a dashboard:

- KPI tiles
- Charts (patients per ward, status split, age bands, admissions over time)
- Filterable, sortable patient table (ward and status filters)

Cut for now: Excel export, clipboard copy, copy ward codes button, admit and status date filters, summary table.

## Commands (run in `react_app/`)

- `npm start watch` runs the Tailwind build then the local PCF test harness with hot reload.
- `npm run build` builds the component.
- `cd solution && dotnet build -c Release` builds the solution zip. The PCF project is a reference of the solution, and the PCF build runs `npm run build` (Tailwind included), so the bundle and CSS in the zip are always fresh.
