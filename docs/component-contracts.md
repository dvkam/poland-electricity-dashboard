# Shared component contracts

Use [typed commands](../src/commands.ts) for dashboard actions. Keep the date, selected interval and display preferences in the parent. Render the selected reading consistently in the cards, charts and source panel.

## Language

[Language detection](../src/language.ts) prefers a saved `pl` or `en` value under `prad-polski.language`. Without a valid choice, the primary browser language selects Polish for `pl` and `pl-*` (case-insensitive) and English otherwise. The header button names the **destination** language. With storage blocked, the choice lasts until reload.

```js
window.dashboard.dispatch({ type: "language.set", language: "pl" });
window.dashboard.getState().language;
```

A switch updates the document language, title, description, visible labels, accessible names and number formatting. It preserves the loaded data, selected interval, URL, chart mode and tariff. Keep Warsaw time, source IDs, command names and CSV columns independent of language.

Call `const t = useTranslation()` inside components to choose between Polish and English text. [useLabels](../src/labels.ts) supplies reusable labels, fuel names, tariffs, dates, numbers and status messages. [Source text](../src/sourceText.ts) provides English names, notes and errors. Translate error codes during rendering so a switch also updates a failed request without retrying it.

## Shared controls

### Disclosures and evidence

[Disclosure](../src/Disclosure.tsx) owns `<details>` and `<summary>`. Its visible `label` names the control. Pass `children`, `ui`, `dispatch` and one of the following pairs.

| `id`                              | `variant`           |
| --------------------------------- | ------------------- |
| `borders`                         | `border-readings`   |
| `coverage`                        | `summary-coverage`  |
| `solar`, `renewables` or `prices` | `summary-intervals` |

Activate the summary to dispatch `disclosure.set` with `open: !open`. Pointer reveals start at the trigger's center. Keyboard activation and reduced motion show the final state immediately. Switching chart modes or tariffs while a reveal is running must preserve its progress.

[Evidence](../src/Evidence.tsx) owns the dialog named “Dane i metodologia” / “Data and methodology”. Pass `request`, `day`, `point`, `dispatch` and `restoreFocus`. A null request closes it. A general request carries `mode: "general"` and `origin`. A targeted request adds `source: SourceId` with `mode: "source"`.

`evidence.open` focuses the close button or the requested source article. Each article's accessible name identifies its provider. The close button and Escape dispatch `evidence.close` and return focus to the opener.

### Links

[CommandLink](../src/CommandLink.tsx) owns anchors. Supply `href`, `command`, `children`, `dispatch` and optionally `className`. Use `label` to name an icon-only link. An ordinary primary click dispatches the command. Modified clicks retain browser navigation.

- Internal links use `navigate` with `home`, `overview` or `stories`.
- External links use `external` with `source.open`, `interval.share` or `navigate` to `compass`. They set `target="_blank"` and `rel="noreferrer"`.

```tsx
<Disclosure
  id="borders"
  variant="border-readings"
  label={t("Tabela przepływów na granicach", "Cross-border flow table")}
  ui={ui}
  dispatch={dispatch}
>
  <table>...</table>
</Disclosure>

<CommandLink
  href={source.url}
  external
  label={`${t("Otwórz źródło:", "Open source:")} ${name}`}
  command={{ type: "source.open", source: source.id, link: "provider" }}
  dispatch={dispatch}
>
  <ArrowUpRight size={18} />
</CommandLink>
```

### Quarter selection

[ChartSelection](../src/ChartSelection.tsx) provides `QuarterSlider`, `QuarterTargets` and `HourTicks` for both charts. All receive `points`. SVG targets and ticks also take plot geometry. Targets and sliders take `dispatch`. Sliders take `selected`, `id` and a hidden `label`, with the Warsaw interval as `aria-valuetext`.

| Chart    | Polish slider name       | English slider name                 |
| -------- | ------------------------ | ----------------------------------- |
| Timeline | Wybierz kwadrans         | Select a 15-minute interval         |
| Price    | Kwadrans na wykresie RCE | 15-minute interval on the RCE chart |

Dragging dispatches `interval.preview` across both charts. Pointer release, a target click or keyboard input commits via `interval.select`. If the browser takes over a gesture, `pointercancel` dispatches `interval.cancel`. Restore the committed reading without changing the URL or history. Discard a pending selection if a newer command or history change ends its preview before release.

## Measurements

### Headline cards

[Stat](../src/Stat.tsx) accepts a number or null. Its button combines the title, formatted value and unit, optional period and detail. Activation calls `onOpen` with the trigger event and a `SourceId`. The optional tone is `default` or `renewable`.

In Polish the first example shows a dash and the second shows `0,00`. In English the observed zero reads `0.00`.

```tsx
<Stat
  title={t("Rynkowa cena energii", "Market price")}
  value={null}
  digits={2}
  unit={t("zł/MWh", "PLN/MWh")}
  detail={t("RCE · bez opłat i podatków", "RCE · excludes fees and taxes")}
  icon={icon}
  source="prices"
  onOpen={evidence}
/>

<Stat
  title={t("Rynkowa cena energii", "Market price")}
  value={0}
  digits={2}
  unit={t("zł/MWh", "PLN/MWh")}
  detail={t("RCE · bez opłat i podatków", "RCE · excludes fees and taxes")}
  icon={icon}
  source="prices"
  onOpen={evidence}
/>
```

### Charts and borders

[Timeline](../src/Timeline.tsx) and [PriceChart](../src/PriceChart.tsx) take `day`, `selected` and `dispatch`. Each section uses its heading as an accessible name and its SVG has an image role and label.

- The timeline also receives `origin` and `view` (`mix` or `demand`). The “Widok wykresu” / “Chart view” group switches the view. Missing generation uses hatching. Missing demand breaks the line. Zero plots at the baseline.
- A missing RCE price has no bar and displays a dash. Zero has a baseline bar and numeric value. Unselected negative prices use `--measurement-price-negative`. The selected price uses `--measurement-price-selected` regardless of sign.
- [FlowMap](../src/FlowMap.tsx) receives `point`, `ui` and `dispatch`. Its labeled schematic has a signed table with a caption and scoped headers. A missing border shows a dash and “Brak danych” / “No data”. Zero shows “Równowaga” / “Balanced”. For the net total the label is “wymiana zbilansowana” / “balanced flow”.

### Daily summary and selected interval

[DailySummary](../src/DailySummary.tsx) receives `day`, `summary: DaySummary`, `ui` and `dispatch`. Its interval lists and coverage use disclosures. Zero stays numeric. Use the following messages when an aggregate is unavailable.

| Metric                   | Polish                  | English           |
| ------------------------ | ----------------------- | ----------------- |
| Solar peak               | Brak pomiarów           | No readings       |
| Weighted renewable share | Brak danych do obliczeń | Insufficient data |
| Minimum RCE              | Brak cen                | No prices         |

[App](../src/App.tsx) also renders three components for the selected interval.

- `Mix` takes `point` and shows “Produkcja według źródeł” / “Generation by source”. A missing fuel reading blanks both its output and share. A missing or zero total blanks only the share. With a positive total, zero fuel output gives `0,00 GW` and `0,0%` in Polish.
- `TariffCard` takes `tariff: Tariff | null`, `origin` and `dispatch`. Its polite live region explains how RCE relates to billing. It makes no household savings estimate.
- `Guidance` takes `point` and `dispatch` and links to the PSE Energy Compass. Missing guidance shows “Brak wskazania na tę godzinę” / “No guidance for this hour”. Code zero means “Zalecane korzystanie” / “Recommended time to use electricity”.

## Enforcement

[Contract tests](../src/contracts.test.ts) use `@ts-expect-error` to check invalid prop combinations and run Oxlint against misuse examples. [Oxlint](../oxlint.config.ts) restricts native details, dialogs and anchors to their shared components and requires explicit button types. [Trigger](../tests/triggers.spec.ts), [interaction](../tests/interaction.spec.ts) and [language](../tests/language.spec.ts) tests check browser behavior.

## Visual tokens

Use the shared properties in [styles.css](../src/styles.css). Keep delivery status separate from measurement colors.

- **Focus** — `--focus-ring`
- **Text** — `--text-secondary`, `--text-chart`
- **Borders** — `--panel-border`, `--border-control`, `--border-subtle`
- **Errors & warnings** — `--error-bg`, `--error-border`, `--error-text`, `--warning-bg`, `--warning-border`, `--warning-text`, `--source-error-bg`, `--source-error-text`
- **Delivery status** — `--delivery-current`, `--delivery-delayed`, `--delivery-missing`
- **Measurement colors** — fuel colors in `src/data.ts`, plus `--measurement-demand`, `--measurement-demand-mix`, `--measurement-selection`, `--measurement-import`, `--measurement-import-icon`, `--measurement-export`, `--measurement-empty`, `--measurement-price-selected`, `--measurement-price-negative`, `--measurement-price-bar`
- **Motion** — `--reveal-duration-ms`, `--reveal-easing`, `--transition-interactive`

## Calculation boundaries

- [useDay](../src/useDay.ts) validates the requested date and `daySchema` before updating the display. It polls after five minutes, or five seconds while sources are revalidating.
- [data](../src/data.ts) owns Warsaw interval boundaries, coverage checks, fuel shares, unit conversions, border direction and chart limits. [daySummary](../src/daySummary.ts) calculates day aggregates.
- [CSV export](../src/exportDay.ts) shares `sourceIds`, `generationIntervalMinutes` and `guidanceHourInterval` with the UI.
- Views dispatch typed commands and render normalized values. Use source IDs and status codes for decisions so a translation cannot change the result.
