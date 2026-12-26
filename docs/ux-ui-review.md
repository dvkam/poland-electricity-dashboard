# Dashboard journeys and accessibility

[Issue #2](https://github.com/dvkam/poland-electricity-dashboard/issues/2) follows the [original review](https://github.com/dvkam/poland-electricity-dashboard/blob/90be1c9b944e45464b4a70a0169b8b2a587bc9bd/docs/ux-ui-review.md). The [component contracts](component-contracts.md) describe the shared controls and measurement rules.

## Review the main journeys

The [dashboard tests](../tests/dashboard.spec.ts) intercept day requests and fix the clock. The Warsaw fixture for 25 October 2026 has 100 quarters. In the phone journey, the same minimum price occurs twice at 02:30, first at UTC+2 and then at UTC+1.

1. Start with a failed first request (HTTP 503). Retry, visit the previous day and return.
2. In the daily summary, open “Przedziały z minimum” / “Lowest price intervals”. Select the first 02:30. Tap the second on the price chart. Check that the URLs and announced offsets differ.
3. Open the source panel and find “Otwórz dane źródłowe” / “Open source data”. Close the panel, confirm focus returns to its opener, then use Back and Forward to restore each reading.
4. Return to the latest measurement. Choose “Dynamiczna” / “Dynamic” in “RCE a rachunek za prąd” / “RCE and your electricity bill”. Check “Dostępność danych” / “Data coverage” and download the day's CSV.

Desktop tests also cover keyboard selection, sharing and days with only prices, flows, guidance or no readings.

### Language and time zone

[Language tests](../tests/language.spec.ts) use Polish and German browser preferences. For the latter, the browser clock uses Los Angeles time. The dashboard should open in English and show the Warsaw interval. Change the chart mode and tariff, inspect the cached generation source and its HTTP 503 warning, then switch to Polish. Verify the number formatting changes without a new day request or URL change. Reload to check the saved language.

With storage blocked, both languages should still fit at widths from 320 to 1440 px. With an invalid saved value, browser preference determines the initial language. Switching during a failed request should translate the existing alert without retrying.

## Findings from Chromium

The original review started at `7f93c52`. These failures prompted the following regression checks.

| Starting state and action                                                                                      | Observed result                                                                                                                                | Fix and regression                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| With October 2026 selected, type a September 2025 date using the native date field.                            | React reset the partial year to 2026 after every digit.                                                                                        | Commit typed dates on Enter or blur so Back skips intermediate edits. Check a complete year, a cleared field and Back.                                                                                                                          |
| During a failed historical load, activate the skip link and retry with Enter. Open the summary after recovery. | The hash changed without moving focus to its destination. Removing Retry left focus on the document body.                                      | Make the destinations focusable and transfer retry focus to Refresh, which stays mounted and rejects activation while busy. Check all three focus targets.                                                                                      |
| Open prices at 320 px, then Shift+Tab to the preceding source-data link. Reopen general methodology.           | The sticky header covered the top 34 px of the selected card and hid the preceding link. General methodology retained the old scroll position. | Scroll the body separately beneath the header. Check both focused positions, the introductory text on reopening, and a 250-character unbroken error.                                                                                            |
| Load a 21.5 GW peak and inspect the 25 GW axis.                                                                | The quarter ticks read 6, 13 and 19 GW. With DM Sans, the unit touched the top tick.                                                           | Format exact values as 6,25, 12,5 and 18,75. Allow space for the unit. Check text and SVG bounds at 320, 390 and 1440 px.                                                                                                                       |
| Display 1824,22 zł/MWh at 320 px and inspect the fuel list at 601 px.                                          | The price and its unit overflowed the card. The two fuel columns overlapped.                                                                   | Wrap units as a group and use a single fuel column below the two-column minimum. Check local overflow as well as document width.                                                                                                                |
| Inspect the currency badge and controls on a wider screen.                                                     | The badge measured 3.29:1 and some actions were 17 px high.                                                                                    | Use the secondary text color and enforce 24 px minimum control dimensions, increased to 44 px for narrow or coarse-pointer layouts. Check rendered contrast and target bounds. Both charts have a separate range control for precise selection. |

In the [trigger fixture](../tests/triggers.spec.ts), pointer tests compare the center of each of the nine evidence openers, five disclosures, four tariff options and two chart modes with the rendered reveal origin. Keyboard and reduced-motion tests check immediate activation. Repeated activation must keep the last requested state and reselecting a mode must leave it still.

[Interaction tests](../tests/interaction.spec.ts) cover both sliders. Canceling a drag must restore the committed reading and preserve browser history. A late release must respect a newer cancellation, selection or request for the latest reading. At 320 and 390 px, changing from a clock-change interval to a missing generation reading must leave the slider in place.

The charts reserve their final height before the browser measures their width. On a 320 px WebKit viewport the generation chart previously grew from 170 to 252 px during that first measurement. A regression test delays the resize callback and checks both plots.

On touchscreens, tapping Today must leave no persistent hover tint. Mouse users still get hover feedback. A second chart or tariff selection during a reveal must keep the panel from dimming again. Keyboard activation must end the reveal immediately. On first load the footer appears with the result, even after an error.

## Cross-browser checks

Install the [development dependencies](../README.md#run-locally) first. From the repository root, build the replay helper and run the offline suite with full Chromium. The `REPLAY_ONLY` setting starts or reuses Vite. Selecting fixture specs explicitly excludes the live API tests.

```sh
(cd backend && opam exec -- dune build test/replay_day.exe)
pnpm exec playwright install --with-deps chromium
PLAYWRIGHT_BROWSER=chromium REPLAY_ONLY=1 pnpm exec playwright test \
  tests/dashboard.spec.ts tests/commands.spec.ts tests/refresh.spec.ts \
  tests/triggers.spec.ts tests/interaction.spec.ts tests/language.spec.ts \
  tests/daily-summary.spec.ts tests/source-numbers.spec.ts
```

For a smaller comparison across engines, install Firefox and WebKit too.

```sh
pnpm exec playwright install --with-deps firefox webkit
for browser in chromium firefox webkit; do
  PLAYWRIGHT_BROWSER="$browser" REPLAY_ONLY=1 pnpm exec playwright test \
    tests/dashboard.spec.ts tests/commands.spec.ts tests/refresh.spec.ts \
    --grep '25 GW axes|desktop hover|both SVGs|throwing subscriber|unchanged reload|overview opens in a new tab'
done
```

- **Chart labels.** At 1280 px in Firefox the timeline rendered at 684.8 px against a 685-unit view box. Firefox measured the hour text down to 252.0015 in a 252-unit SVG. The original five-unit baseline inset left no room for rounding. Both charts now use eight units below the text baseline. The regression waits for the SVG width to match the resized chart and checks each text box.
- **New tabs.** Select full Chromium with `PLAYWRIGHT_BROWSER=chromium` or `PLAYWRIGHT_CHANNEL=chromium`. The standalone headless shell intermittently missed the new tab after a middle click in local and CI checks. The browser test checks the destination, the original URL and a 100-quarter day in the opened tab. The download and evidence checks run separately.
- **Subscriber errors.** Firefox reports the console argument as `Error` without its message in the formatted log line. The test reads the actual error argument and checks that the next subscriber and the UI both receive the update.
- **Refresh.** In the Playwright Linux test environment, Chromium and Firefox sent `If-None-Match` on reload. WebKit requested a fresh response without a validator. The test requires a 304 with the original validator in Chromium and Firefox. WebKit may also receive a 200 without a validator. All engines must fetch the revised data with a 200 at the next poll and display the new renewable share.

## Remaining device checks

The browser checks use headless engines and emulated touch and reduced motion. Verify the native calendar popup, touch precision and the operating system's reduced-motion setting on physical devices separately. Repeat the two 02:30 selections and listen for the correct offset using VoiceOver or TalkBack.
