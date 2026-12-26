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
        <div>
          <span className="eyebrow">ZA KAŻDĄ LICZBĄ JEST ŹRÓDŁO</span>
          <h2 id="evidence-title">Dane i metodologia</h2>
        </div>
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
          Pomiary są wstępne i mogą być korygowane. Pokazujemy przedziały czasu w Polsce, zachowując
          znaczniki UTC. Dane z różnych źródeł mogą pojawiać się w różnym czasie.
        </p>
        {point && (
          <p className="observation-context">
            <b>Wybrany przedział: {intervalLabel(point)}</b>
            <span>Produkcja i popyt: {generationIntervalLabel(point)}</span>
            <span>
              {fullTime(point.start)} → {fullTime(point.end)}
            </span>
            <span>
              UTC: {point.start} → {point.end}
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
                <dt>Ostatnie skuteczne pobranie</dt>
                <dd>{source.fetchedAt ? fullTime(source.fetchedAt) : "Brak udanego pobrania"}</dd>
              </div>
              <div>
                <dt>Sposób dostarczenia</dt>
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
              Zobacz odpowiedź API <ArrowUpRight size={13} />
            </CommandLink>
          </article>
        ))}
        {!day && <p>Informacje o pobraniach pojawią się po załadowaniu dnia.</p>}
        <div className="methodology">
          <h3>Jak czytać dashboard</h3>
          <p>
            <b>Produkcja a zużycie.</b> Miks opisuje publiczną produkcję netto raportowaną przez
            Energy-Charts, a nie pochodzenie energii w Twoim gniazdku. Zapotrzebowanie jest
            oddzielnym szeregiem. Nie wymuszamy równości pomiędzy seriami o różnych definicjach.
          </p>
          <p>
            <b>OZE.</b> Udział w przedziale podaje Energy-Charts. Średnią dla dnia szacujemy z tych
            zaokrąglonych udziałów, ważąc je energią z produkcji bez rozładowania magazynów.
          </p>
          <p>
            <b>Granice.</b> Saldo to suma sześciu fizycznych przekrojów PSE dla tego samego
            kwadransa. Jeśli brakuje jednego odczytu, saldo pozostaje nieznane. Importu nie
            traktujemy jako oceny jakości ani bezpieczeństwa sieci.
          </p>
          <p>
            <b>Czas.</b> Każdy kwadrans ma osobny początek i koniec w UTC. Doba w strefie
            Europe/Warsaw może mieć 92, 96 lub 100 kwadransów. Czas raportu PSE dla cen i przepływów
            oznacza koniec przedziału.
          </p>
          <p>
            <b>Aktualność.</b> „Dane opóźnione” oznaczają, że ostatni dostępny pomiar produkcji
            zakończył się ponad godzinę temu. Świeże pobranie może zawierać stary pomiar. Dzisiejsze
            podsumowanie obejmuje tylko dostępne pomiary.
          </p>
          <p>
            <b>Cena.</b> PLN/MWh ÷ 1000 = PLN/kWh, ale ta konwersja nie dodaje dystrybucji, opłat
            ani podatków. Nie wyliczamy oszczędności z samego RCE.
          </p>
          <p>
            <b>Publikacje.</b> Podsumowania powstają z reguł i obliczeń, bez generowania faktów
            przez AI. Nie stwierdzają przyczyn zmian. Zachowujemy lokalne kopie odpowiedzi źródeł
            wraz z czasem pobrania.
          </p>
          <p>
            <b>Uznanie autorstwa.</b> Dane produkcji: Fraunhofer ISE, Energy-Charts, na podstawie
            ENTSO-E. Ceny, przepływy i wskazania Kompasu: Polskie Sieci Elektroenergetyczne. Serwis
            niezależny, nie jest oficjalną aplikacją tych organizacji.
          </p>
        </div>
      </div>
    </dialog>
  );
}
