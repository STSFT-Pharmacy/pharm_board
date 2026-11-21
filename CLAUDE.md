# Ward List Dashboard

React app (in `react_app/`) that ships inside a Power Apps solution. It replaced the old single page `report_converter.html`, which is removed and only exists in git history. `tests/fixtures/` keeps the dummy reports for trying the parser. `app_scripts/` holds the Office Script that fills the workload tracker from the app's Copy patients output.

## Rules

1. Punctuation: no em dashes. No hyphens or dashes as sentence punctuation in UI text, docs or messages. Hyphens stay where they are required (code, file names, CSS classes, CLI flags, ward codes such as `EAU-SR`) or when stated otherwise.
2. No code comments. Code must read clearly without them. This includes JSX comments, CSS comments and config files where the format allows it.
3. Components stay clear, separate, and work as a whole. Do not split a component or abstract logic unless it is used more than once. One use means it stays inline in its parent. When a second use appears, extract then.
4. UI is clean and simple. Tailwind CSS for all styling, shadcn/ui components where one fits (button, select, checkbox, table, tabs, card, popover). No custom CSS files beyond the Tailwind entry. No decorative extras.
5. The React build is part of the solution build. One command builds the app and places the output into the solution folder, so a solution zip can never ship stale UI. Do not leave a manual copy step.

## Versioning

The version shown at the top of the page is `version` in `react_app/package.json`. Whenever it changes, update all of these in the same change so they never drift:

- `react_app/package.json` `version`, for example `0.0.2`
- `react_app/WardDashboard/ControlManifest.Input.xml` control `version`, for example `0.0.2`
- the same manifest's control `display-name-key`, which is the name shown in the canvas app component list, for example `Ward List Dashboard v0.0.2`. Never change the control `namespace` or `constructor`, because existing apps find the component by them.
- `react_app/solution/src/Other/Solution.xml` `<Version>`, with a trailing `.0`, for example `0.0.2.0`
- the same file's `<UniqueName>`, which must use underscores because Dataverse rejects dots, for example `WardListDashboard_v0_0_2`
- the same file's `LocalizedName` description, for example `Ward List Dashboard v0.0.2`

Bump the version before every build that will be imported, because Power Apps ignores an import whose component version has not increased.

## Standing constraints

- Everything runs in the browser. Reports are read locally and never uploaded.
- Real patient data never goes in the repo. Only the dummy `dg06wardlist*` fixtures may be committed.
- The NHS number is never part of any output or view.
- Keep behaviour of the parser (`parseWardList`) and the 14 columns of the Copy patients output unless told otherwise.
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
