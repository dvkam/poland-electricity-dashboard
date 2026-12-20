# Shared component contracts

This inventory defines the shared controls, metric presenters, visual token roles, and calculation boundaries for the Prąd Polski frontend.

## Shared controls

| Component                                                                 | Role                                                                                   | Allowed props                                                                                                                                                                                                                                                       | Accessible name                                                                                                                                                   | State changes                                                                                                                                                              |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Disclosure` (`src/Disclosure.tsx`)                                       | Expandable inline section owning the only `<details>`/`<summary>` in application TSX.  | Mutually exclusive `(id, variant)` pairs: `("borders", "border-readings")`, `("coverage", "summary-coverage")`, `("solar" \| "renewables" \| "prices", "summary-intervals")`; plus `label`, `children`, `ui`, `dispatch`.                                           | Visible `label` inside `<summary>`.                                                                                                                               | Dispatches `disclosure.set` with `open: !open` and pointer origin. Pointer reveal animates from summary center; keyboard and reduced-motion toggle immediately.            |
| `Evidence` (`src/Evidence.tsx`)                                           | Source provenance and methodology modal owning the only `<dialog>` in application TSX. | `request: EvidenceRequest \| null` (`{ mode: "general", origin }` or `{ mode: "source", source: SourceId, origin }`), `day`, `point`, `dispatch`, `restoreFocus`.                                                                                                   | `aria-labelledby="evidence-title"` (`Dane i metodologia`); each source card has `aria-label={source.name}`; close button has `aria-label="Zamknij panel źródeł"`. | Opens via `evidence.open`, focuses the targeted source article or close button, closes on button click or `Escape` via `evidence.close`, and restores focus to the opener. |
| `CommandLink` (`src/CommandLink.tsx`)                                     | Command-routed navigation and external link owning the only `<a>` in application TSX.  | Discriminated union: internal (`navigate` to `home \| overview \| stories`, `external?: false`) vs external (`source.open`, `interval.share`, or `navigate` to `compass`, `external: true`); plus `href`, `dispatch`, `children`, optional `className` and `label`. | Visible link text or explicit `aria-label` via `label` for icon-only links.                                                                                       | Plain left-click dispatches the command; modifier clicks retain native browser navigation. External links always set `target="_blank" rel="noreferrer"`.                   |
| `QuarterSlider`, `QuarterTargets`, `HourTicks` (`src/ChartSelection.tsx`) | Shared quarter selection and Warsaw hour axis for `Timeline` and `PriceChart`.         | `points`, `dispatch`, `selected`, `id`, `label` (slider); geometry props for SVG targets and ticks.                                                                                                                                                                 | Hidden `<label htmlFor={id}>` (`Wybierz kwadrans` / `Kwadrans ceny RCE`) and `aria-valuetext={intervalLabel(chosen)}`.                                            | Pointer drag previews via `interval.preview`; pointer release, target click, and keyboard arrows commit via `interval.select`.                                             |

### Control examples

```tsx
<Disclosure id="borders" variant="border-readings" label="Tabela przepływów na granicach" ui={ui} dispatch={dispatch}>
  <table>...</table>
</Disclosure>

<CommandLink
  href={source.url}
  external
  label={`Otwórz źródło: ${source.name}`}
  command={{ type: "source.open", source: source.id, link: "provider" }}
  dispatch={dispatch}
>
  <ArrowUpRight size={18} />
</CommandLink>
```

## Metric presenters

| Component                                 | Role                                                                                        | Allowed props & ownership                                                                                                                         | Accessible name                                                                                                                               | Blank vs zero                                                                                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Stat` (`src/Stat.tsx`)                   | Headline metric button that opens `Evidence` for a typed `SourceId`.                        | `title`, `value: number \| null`, `digits`, `unit`, `detail`, `icon`, `source: SourceId`, `tone?: "default" \| "renewable"`, `period?`, `onOpen`. | Button text combining title, formatted value/unit, optional generation interval, and detail.                                                  | `value={null}` renders `—`; `value={0}` with `digits={2}` renders `0,00`. Callers never pass pre-formatted strings.                                           |
| `Timeline` (`src/Timeline.tsx`)           | Stacked fuel mix or demand chart over the loaded Warsaw day.                                | `day`, `selected`, `view: "mix" \| "demand"`, `origin`, `dispatch`. Parent owns `selected`.                                                       | `aria-labelledby="timeline-heading"`; SVG `role="img"` with mode-specific `aria-label`; segmented toolbar `aria-label="Widok wykresu"`.       | `generationMw === null` renders hatching (`#no-data`); `demandMw === null` breaks the line; `0` plots on the `0 GW` baseline.                                 |
| `PriceChart` (`src/PriceChart.tsx`)       | Quarter-hour RCE market price bar chart.                                                    | `day`, `selected`, `dispatch`. Parent owns `selected`.                                                                                            | `aria-labelledby="price-heading"`; SVG `role="img"` and paired `QuarterSlider`.                                                               | `rcePlnMwh === null` omits the bar and renders `—`; `0` renders a baseline bar and `0,00`; negative values use `--measurement-price-negative`.                |
| `FlowMap` (`src/FlowMap.tsx`)             | Physical cross-border flow schematic and signed border table.                               | `point`, `ui`, `dispatch`.                                                                                                                        | `aria-labelledby="flow-heading"`; schematic `role="img"`; source button `aria-label="Źródła przepływów"`; table `<caption>` and `<th scope>`. | `signedImportMw === null` renders `—` and `Brak danych`; `0` renders `0` and `Zbilansowany` (or `wymiana zbilansowana` for net total).                        |
| `DailySummary` (`src/DailySummary.tsx`)   | Day-level solar peak, weighted renewable share, RCE minimum, and feed coverage disclosures. | `day`, `summary: DaySummary` (from `summarize` in `src/daySummary.ts`), `ui`, `dispatch`.                                                         | `aria-labelledby="stories-heading"`; interval links and coverage use `Disclosure`.                                                            | Missing day aggregates render explicit Polish empty states (`Brak pomiarów PV`, `Brak danych do obliczenia udziału`, `Brak cen`); zero values remain numeric. |
| `Mix` (`src/App.tsx`)                     | Per-fuel breakdown for the selected quarter.                                                | `point: Point \| undefined`. Uses `mwToGw` and `fuelSharePercent` from `src/data.ts`.                                                             | Section heading `Produkcja w szczegółach`.                                                                                                    | `null` fuel or zero/missing denominator renders `—`; `0` fuel with positive total renders `0,00 GW` and `0,0%`.                                               |
| `TariffCard` & `Guidance` (`src/App.tsx`) | Educational tariff explainer and PSE Energetyczny Kompas signal.                            | `tariff: Tariff \| null`, `origin`, `dispatch`; `point`, `dispatch`. Neither calculates household savings.                                        | `aria-labelledby="tariff-heading"`, `aria-live="polite"` explanation; `CommandLink` `label="Otwórz Energetyczny Kompas PSE"`.                 | `guidance === null` renders `Brak wskazania Kompasu dla tego okresu`; `0` renders `Zalecane korzystanie`.                                                     |

### Blank vs zero example

```tsx
// Missing reading -> "—"
<Stat title="Rynkowa cena energii" value={null} digits={2} unit="zł/MWh" detail="RCE · nie cena na rachunku" icon={icon} source="prices" onOpen={evidence} />

// Observed zero -> "0,00"
<Stat title="Rynkowa cena energii" value={0} digits={2} unit="zł/MWh" detail="RCE · nie cena na rachunku" icon={icon} source="prices" onOpen={evidence} />
```

## Compile-time and lint enforcement

- **TypeScript (`tsc -b`)**: Enforces mutually exclusive prop unions (`DisclosureProps`, `EvidenceRequest`, `CommandLinkProps`) and typed `SourceId` / numeric `StatProps`. `src/contracts.test.ts` contains `@ts-expect-error` assertions that fail CI if any contract loosens.
- **Oxlint (`oxlint.config.ts`)**: `react/forbid-elements` forbids raw `<details>`, `<dialog>`, and `<a>` across `src/**/*.tsx` outside `Disclosure.tsx`, `Evidence.tsx`, and `CommandLink.tsx` respectively, and `react/button-has-type` requires explicit button types. `src/contracts.test.ts` executes `oxlint` against concrete misuse probes in CI to prove each rule fails.
- **Browser tests (`tests/triggers.spec.ts`)**: Pair compile-time and lint checks with pointer-origin, keyboard (`Enter`, `Space`, `Escape`, arrow keys), and reduced-motion verification.

## Visual tokens

Defined in `:root` (`src/styles.css`):

- **Focus**: `--focus-ring`
- **Text**: `--text-secondary`, `--text-chart`
- **Borders**: `--panel-border`, `--border-control`, `--border-subtle`
- **Errors & warnings**: `--error-bg`, `--error-border`, `--error-text`, `--warning-bg`, `--warning-border`, `--warning-text`, `--source-error-bg`, `--source-error-text`
- **Delivery status (distinct from measurements)**: `--delivery-current`, `--delivery-delayed`, `--delivery-missing`
- **Measurement colors (distinct from delivery status)**: fuel colors in `src/data.ts`, plus `--measurement-demand`, `--measurement-demand-mix`, `--measurement-selection`, `--measurement-import`, `--measurement-import-icon`, `--measurement-export`, `--measurement-empty`, `--measurement-price-selected`, `--measurement-price-negative`, `--measurement-price-bar`
- **Motion**: `--reveal-duration-ms`, `--reveal-easing`, `--transition-interactive`

## Calculation boundaries

1. **Acquisition (`src/useDay.ts`)**: Fetches `/api/v1/day`, validates against `daySchema` (`zod/mini`), and schedules revalidation polling.
2. **Normalization & domain rules (`src/data.ts`, `src/daySummary.ts`)**: Owns Warsaw time formatting, completed-generation checks, `summarize`, `mwToGw`, `fuelSharePercent`, `flowDirection`, `priceBounds`, `timelineCeilingMw`, `generationIntervalMinutes`, `guidanceHourInterval`, `sourceDeliveryStatus`, and `observationStatus`.
3. **CSV export (`src/exportDay.ts`)**: Reuses `sourceIds`, `generationIntervalMinutes`, and `guidanceHourInterval` from `src/data.ts` so CSV and UI boundaries stay identical.
4. **Views (`src/*.tsx`)**: Render normalized values and dispatch typed commands without inline domain calculations or string-matching on display labels.
