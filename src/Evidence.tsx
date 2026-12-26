import { useTranslation } from "./language";
import { useLabels } from "./labels";
import { Fragment, useLayoutEffect, useRef } from "react";
import type { KeyboardEvent } from "react";
import { reveal } from "./triggerMotion";
import { CommandLink } from "./CommandLink";
import type { Dispatch, EvidenceRequest } from "./commands";
import { ArrowUpRight, Database, X } from "lucide-react";
import { intervalLabel, isPseGeneration, sourceReports } from "./data";
import { sourceName, sourceNote, sourceError } from "./sourceText";
import type { Day, Point } from "./data";

export type EvidenceProps = {
  request: EvidenceRequest | null;
  day: Day | null;
  point: Point | undefined;
  dispatch: Dispatch;
  restoreFocus: () => void;
};

export function Evidence({ request, day, point, dispatch, restoreFocus }: EvidenceProps) {
  const t = useTranslation();
  const pse = day?.sources.some(isPseGeneration) ?? false;
  const { fullTime, generationIntervalLabel, sourceDeliveryStatus } = useLabels(pse);
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const focus = request?.mode === "source" ? request.source : null;
  // Close sits outside the scrolling content. Keep its default Space/Enter activation.
  function scrollFromClose(event: KeyboardEvent<HTMLButtonElement>) {
    const body = content.current;
    if (!body || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const page = body.clientHeight * 0.9;
    switch (event.key) {
      case "PageDown":
        body.scrollTop += page;
        break;
      case "PageUp":
        body.scrollTop -= page;
        break;
      case "ArrowDown":
        body.scrollTop += 40;
        break;
      case "ArrowUp":
        body.scrollTop -= 40;
        break;
      case "Home":
        body.scrollTop = 0;
        break;
      case "End":
        body.scrollTop = body.scrollHeight;
        break;
      default:
        return;
    }
    event.preventDefault();
  }
  useLayoutEffect(() => {
    const element = dialog.current;
    if (request && element) {
      if (!element.open) element.showModal();
      const card = focus && element.querySelector<HTMLElement>(`[data-source="${focus}"]`);
      (card || closeButton.current)?.focus({ preventScroll: true });
      if (card) card.scrollIntoView({ block: "start" });
      else if (content.current) content.current.scrollTop = 0;
      reveal(element, request.origin);
    } else if (!request && element?.open) {
      element.close();
      restoreFocus();
    }
  }, [request, focus, restoreFocus]);
  return (
    <dialog
      className="evidence-dialog"
      ref={dialog}
      data-command="evidence.close"
      onCancel={(event) => {
        event.preventDefault();
        dispatch({ type: "evidence.close" });
      }}
      aria-labelledby="evidence-title"
    >
      <div className="dialog-heading">
        <h2 id="evidence-title">{t("Dane i metodologia", "Data and methodology")}</h2>
        <button
          ref={closeButton}
          onKeyDown={scrollFromClose}
          type="button"
          className="icon-button"
          data-command="evidence.close"
          onClick={() => dispatch({ type: "evidence.close" })}
          aria-label={t("Zamknij panel źródeł", "Close sources")}
        >
          <X size={22} />
        </button>
      </div>
      <div className="dialog-content" ref={content}>
        <p className="dialog-intro">
          {pse
            ? t(
                "PSE publikuje raporty w różnym czasie i może je korygować. Kreska oznacza brak danych.",
                "PSE publishes its reports at different times and may revise them. A dash means data is missing.",
              )
            : t(
                "PSE i Energy-Charts publikują dane w różnym czasie i mogą je korygować. Kreska oznacza brak danych.",
                "PSE and Energy-Charts publish on different schedules and may revise their figures. A dash means data is missing.",
              )}
        </p>
        {point && (
          <p className="observation-context">
            <b>
              {t("Wybrany kwadrans", "Selected interval")} · {intervalLabel(point)}
            </b>
            <span>
              {t("Produkcja i zapotrzebowanie", "Generation and demand")} ·{" "}
              {generationIntervalLabel(point)}
            </span>
            <span>
              {fullTime(point.start)} → {fullTime(point.end)}
            </span>
            <span>
              UTC · {point.start} → {point.end}
            </span>
          </p>
        )}
        {day?.sources.map((source) => {
          const name = t(source.name, sourceName(source));
          return (
            <article
              key={source.id}
              data-source={source.id}
              tabIndex={-1}
              aria-label={name}
              className={`source-card ${focus === source.id ? "source-highlight" : ""}`}
            >
              <div className="source-title">
                <Database size={18} />
                <h3>{name}</h3>
                <CommandLink
                  href={source.url}
                  external
                  label={`${t("Otwórz źródło:", "Open source:")} ${name}`}
                  command={{ type: "source.open", source: source.id, link: "provider" }}
                  dispatch={dispatch}
                >
                  <ArrowUpRight size={18} />
                </CommandLink>
              </div>
              <p>{t(source.note, sourceNote(source))}</p>
              {sourceReports(source).map((report) => {
                const demand = report.endpoint === source.demandEndpoint;
                return (
                  <Fragment key={report.endpoint}>
                    {isPseGeneration(source) && (
                      <h4>{demand ? "his-wlk-cal" : "his-gen-pal-sire"}</h4>
                    )}
                    <dl>
                      {report.providerGeneratedAt && (
                        <div>
                          <dt>
                            {t("Utworzenie raportu u źródła", "Report generated by provider")}
                          </dt>
                          <dd>
                            <time dateTime={report.providerGeneratedAt}>
                              {fullTime(report.providerGeneratedAt)}
                            </time>
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>{t("Ostatnie udane pobranie", "Last successful fetch")}</dt>
                        <dd>{report.fetchedAt ? fullTime(report.fetchedAt) : t("Brak", "None")}</dd>
                      </div>
                      <div>
                        <dt>{t("Stan danych", "Data status")}</dt>
                        <dd>{sourceDeliveryStatus(report).label}</dd>
                      </div>
                    </dl>
                    {report.error && (
                      <p className="source-error">{t(report.error, sourceError(report))}</p>
                    )}
                    <CommandLink
                      className="text-link source-endpoint"
                      href={report.endpoint}
                      external
                      command={{
                        type: "source.open",
                        source: report.id,
                        link: demand ? "demand" : "endpoint",
                      }}
                      dispatch={dispatch}
                    >
                      {isPseGeneration(source)
                        ? demand
                          ? t("Otwórz raport o zapotrzebowaniu", "Open demand report")
                          : t("Otwórz raport o paliwach", "Open fuel report")
                        : t("Otwórz dane źródłowe", "Open source data")}{" "}
                      <ArrowUpRight size={13} />
                    </CommandLink>
                  </Fragment>
                );
              })}
            </article>
          );
        })}
        {!day && (
          <p>
            {t(
              "Brak informacji o pobraniu danych za wybrany dzień.",
              "No retrieval details for this date.",
            )}
          </p>
        )}
        <div className="methodology">
          <h3>{t("Jak czytać dane", "How to read the data")}</h3>
          {pse ? (
            <p>
              <b>{t("Suma według paliw.", "Sum by fuel.")}</b>{" "}
              {t(
                "Sumujemy kategorie paliw dla tego samego kwadransa. To wstępna wartość. Zakres pomiarów i sposób uwzględnienia potrzeb własnych elektrowni wymagają potwierdzenia. Raport nie podaje udziału OZE ani odnawialnej części odpadów, więc pokazujemy łączną moc wiatru i fotowoltaiki.",
                "We add the fuel categories for the same quarter-hour. The sum is provisional. Coverage and the treatment of power used by plants themselves need confirmation. The report gives no renewable share or renewable fraction of waste, so we show combined wind and solar output.",
              )}
            </p>
          ) : (
            <>
              <p>
                <b>{t("Produkcja netto.", "Net generation.")}</b>{" "}
                {t(
                  "Energy-Charts podaje produkcję publiczną i zapotrzebowanie oddzielnie. Ich wartości mogą się różnić. Udziały źródeł w krajowej produkcji nie opisują prądu zużywanego w konkretnym domu.",
                  "Energy-Charts reports public generation and demand separately. The two values can differ. The national generation mix cannot tell you where your household’s electricity comes from.",
                )}
              </p>
              <p>
                <b>{t("Odnawialne źródła energii.", "Renewable energy.")}</b>{" "}
                {t(
                  "Udział OZE w każdym przedziale podaje Energy-Charts. Średnią dzienną szacujemy z zaokrąglonych udziałów. Wagę każdego pomiaru wyznacza ilość wyprodukowanej energii po odjęciu energii oddanej przez magazyny.",
                  "Energy-Charts provides a rounded percentage for each interval. We estimate the daily share by weighting each percentage by the energy generated in that interval, excluding storage discharge.",
                )}
              </p>
            </>
          )}
          <p>
            <b>{t("Saldo przepływów.", "Net flows.")}</b>{" "}
            {t(
              "Od importu odejmujemy eksport. Saldo dla Polski wymaga odczytów w obu kierunkach na wszystkich sześciu granicach w tym samym kwadransie. Przepływy fizyczne mogą różnić się od wymiany handlowej. Sam import nie świadczy o bezpieczeństwie sieci.",
              "We subtract exports from imports. Poland’s total requires readings in both directions across all six borders for the same 15 minutes. Physical flows can differ from commercial trades. Imports alone cannot tell you how secure the grid is.",
            )}
          </p>
          <p>
            <b>{t("Czas polski.", "Warsaw time.")}</b>{" "}
            {t(
              "Doba ma zwykle 96 kwadransów. Przy zmianie czasu ma ich 92 lub 100. W raporcie PSE dla cen i przepływów godzina oznacza koniec kwadransa. W pliku CSV początek i koniec podajemy w UTC.",
              "Most days have 96 quarter-hour intervals. Clock changes give us 92 in spring and 100 in autumn. PSE timestamps mark the end of each price and flow interval. The CSV lists start and end times in UTC.",
            )}
          </p>
          <p>
            <b>{t("Dane opóźnione.", "Delayed data.")}</b>{" "}
            {pse
              ? t(
                  "Oznaczenie dotyczy dzisiejszych danych, gdy od końca najnowszego kwadransa z odczytem produkcji lub zapotrzebowania minęła ponad godzina. Dane o zapotrzebowaniu mogą pojawić się później.",
                  "We flag today’s data as delayed when the latest interval with generation or demand ended more than an hour ago. Demand can arrive later.",
                )
              : t(
                  "Oznaczamy dzisiejsze dane jako opóźnione, gdy od końca ostatniego pomiaru Energy-Charts minęła ponad godzina. Czas pobrania wskazuje, kiedy serwis odebrał dane.",
                  "We mark today’s data as delayed when the latest Energy-Charts reading ended over an hour ago. The fetch time tells you when we received the data.",
                )}
          </p>
          <p>
            <b>{t("Rynkowa cena energii.", "Market price.")}</b>{" "}
            {t(
              "Aby przeliczyć zł/MWh na zł/kWh, podziel cenę przez 1000. Sama RCE nie wystarczy do obliczenia rachunku ani oszczędności.",
              "Divide PLN/MWh by 1,000 to get PLN/kWh. The market price (RCE) alone cannot tell you what you will pay or save.",
            )}
          </p>
          <p>
            <b>{t("Podsumowanie dnia.", "Daily summary.")}</b>{" "}
            {pse
              ? t(
                  "Dla produkcji i zapotrzebowania liczymy tylko zakończone kwadranse. Dla RCE uwzględniamy wszystkie opublikowane ceny, także na późniejsze godziny.",
                  "We count completed intervals for generation and demand and all published RCE prices, including those for later hours.",
                )
              : t(
                  "Dla produkcji i OZE liczymy tylko zakończone pomiary. Dla RCE uwzględniamy wszystkie opublikowane ceny, także na późniejsze godziny. Wyniki obliczeń nie wyjaśniają przyczyn zmian.",
                  "We only count completed readings for generation and renewables. We include all published RCE prices, even for later hours. The figures do not explain why prices or output changed.",
                )}
          </p>
          <p>
            <b>{t("Źródła.", "Sources.")}</b>{" "}
            {pse
              ? t(
                  "Dane publikują Polskie Sieci Elektroenergetyczne (PSE). Prąd Polski jest niezależny od PSE.",
                  "Poland’s grid operator, Polskie Sieci Elektroenergetyczne (PSE), publishes these reports. Prąd Polski is independent of PSE.",
                )
              : t(
                  "Fraunhofer ISE publikuje dane ENTSO-E w serwisie Energy-Charts. Polskie Sieci Elektroenergetyczne publikują ceny, przepływy i wskazania Kompasu. Prąd Polski jest niezależny od tych organizacji.",
                  "Fraunhofer ISE publishes ENTSO-E data on Energy-Charts. Poland’s grid operator, PSE, publishes prices, flows and Energy Compass guidance. Prąd Polski is independent of these organisations.",
                )}
          </p>
        </div>
      </div>
    </dialog>
  );
}
