import { useLayoutEffect, useRef } from "react";
import type { KeyboardEvent } from "react";
import { reveal } from "./triggerMotion";
import { CommandLink } from "./CommandLink";
import type { Dispatch, EvidenceRequest } from "./commands";
import { ArrowUpRight, Database, X } from "lucide-react";
import { fullTime, intervalLabel, generationIntervalLabel, sourceDeliveryStatus } from "./data";
import type { Day, Point } from "./data";

export type EvidenceProps = {
  request: EvidenceRequest | null;
  day: Day | null;
  point: Point | undefined;
  dispatch: Dispatch;
  restoreFocus: () => void;
};

export function Evidence({ request, day, point, dispatch, restoreFocus }: EvidenceProps) {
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
        <h2 id="evidence-title">Dane i metodologia</h2>
        <button
          ref={closeButton}
          onKeyDown={scrollFromClose}
          type="button"
          className="icon-button"
          data-command="evidence.close"
          onClick={() => dispatch({ type: "evidence.close" })}
          aria-label="Zamknij panel źródeł"
        >
          <X size={22} />
        </button>
      </div>
      <div className="dialog-content" ref={content}>
        <p className="dialog-intro">
          PSE i Energy-Charts publikują dane w różnym czasie i mogą je korygować. Kreska oznacza
          brak danych.
        </p>
        {point && (
          <p className="observation-context">
            <b>Wybrany kwadrans · {intervalLabel(point)}</b>
            <span>Produkcja i zapotrzebowanie · {generationIntervalLabel(point)}</span>
            <span>
              {fullTime(point.start)} → {fullTime(point.end)}
            </span>
            <span>
              UTC · {point.start} → {point.end}
            </span>
          </p>
        )}
        {day?.sources.map((source) => (
          <article
            key={source.id}
            data-source={source.id}
            tabIndex={-1}
            aria-label={source.name}
            className={`source-card ${focus === source.id ? "source-highlight" : ""}`}
          >
            <div className="source-title">
              <Database size={18} />
              <h3>{source.name}</h3>
              <CommandLink
                href={source.url}
                external
                label={`Otwórz źródło: ${source.name}`}
                command={{ type: "source.open", source: source.id, link: "provider" }}
                dispatch={dispatch}
              >
                <ArrowUpRight size={18} />
              </CommandLink>
            </div>
            <p>{source.note}</p>
            <dl>
              <div>
                <dt>Ostatnie udane pobranie</dt>
                <dd>{source.fetchedAt ? fullTime(source.fetchedAt) : "Brak"}</dd>
              </div>
              <div>
                <dt>Stan danych</dt>
                <dd>{sourceDeliveryStatus(source).label}</dd>
              </div>
            </dl>
            {source.error && <p className="source-error">{source.error}</p>}
            <CommandLink
              className="text-link source-endpoint"
              href={source.endpoint}
              external
              command={{ type: "source.open", source: source.id, link: "endpoint" }}
              dispatch={dispatch}
            >
              Otwórz dane źródłowe <ArrowUpRight size={13} />
            </CommandLink>
          </article>
        ))}
        {!day && <p>Brak informacji o pobraniu danych za wybrany dzień.</p>}
        <div className="methodology">
          <h3>Jak czytać dane</h3>
          <p>
            <b>Produkcja netto.</b> Energy-Charts podaje produkcję publiczną i zapotrzebowanie
            oddzielnie. Ich wartości mogą się różnić. Udziały źródeł w krajowej produkcji nie
            opisują prądu zużywanego w konkretnym domu.
          </p>
          <p>
            <b>Odnawialne źródła energii.</b> Udział OZE w każdym przedziale podaje Energy-Charts.
            Średnią dzienną szacujemy z zaokrąglonych udziałów. Wagę każdego pomiaru wyznacza ilość
            wyprodukowanej energii po odjęciu energii oddanej przez magazyny.
          </p>
          <p>
            <b>Saldo przepływów.</b> Od importu odejmujemy eksport. Saldo dla Polski wymaga odczytów
            w obu kierunkach na wszystkich sześciu granicach w tym samym kwadransie. Przepływy
            fizyczne mogą różnić się od wymiany handlowej. Sam import nie świadczy o bezpieczeństwie
            sieci.
          </p>
          <p>
            <b>Czas polski.</b> Doba ma zwykle 96 kwadransów. Przy zmianie czasu ma ich 92 lub 100.
            W raporcie PSE dla cen i przepływów godzina oznacza koniec kwadransa. W pliku CSV
            początek i koniec podajemy w UTC.
          </p>
          <p>
            <b>Dane opóźnione.</b> Ostatni dostępny pomiar Energy-Charts zakończył się ponad godzinę
            temu. Czas pobrania wskazuje, kiedy serwis odebrał dane. Lokalne kopie odpowiedzi
            zapisujemy wraz z czasem pobrania.
          </p>
          <p>
            <b>Rynkowa cena energii.</b> Aby przeliczyć zł/MWh na zł/kWh, podziel cenę przez 1000.
            Sama RCE nie wystarczy do obliczenia rachunku ani oszczędności.
          </p>
          <p>
            <b>Podsumowanie dnia.</b> Dla produkcji i OZE liczymy tylko zakończone pomiary. Dla RCE
            uwzględniamy wszystkie opublikowane ceny, także na późniejsze godziny. Wyniki obliczeń
            nie wyjaśniają przyczyn zmian.
          </p>
          <p>
            <b>Źródła.</b> Fraunhofer ISE publikuje dane ENTSO-E w serwisie Energy-Charts. Polskie
            Sieci Elektroenergetyczne publikują ceny, przepływy i wskazania Kompasu. Prąd Polski
            jest niezależny od tych organizacji.
          </p>
        </div>
      </div>
    </dialog>
  );
}
