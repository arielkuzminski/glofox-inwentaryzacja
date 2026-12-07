# ADR 0003 — Protokół synchronizacji: laptop jako jedyna baza

- Status: przyjęty (2026-12-07)

## Kontekst
Dwa urządzenia piszą do tego samego spisu. Ariel: „snapshot Glofox i plik bazy danych mają być
**jeden** — na laptopie. Telefon sparowany kodem QR jest tylko mobilnym skanerem i prostym
wpisywaczem.” Tryb samodzielny telefonu (plik) zostaje, ale docelowo pracujemy tak.

## Decyzja
**Laptop jest jedyną bazą.** Telefon sparowany pracuje na roboczej kopii wycinka z laptopa,
trzymanej osobno od swoich danych samodzielnych (`localStorage`, klucz `glofox-inw-phone-sync`,
`src/sync/usePhoneSync.ts`). Czyste funkcje protokołu: `src/model/sync.ts`.

Wiadomości (wszystkie z `v: 1`; inna wersja albo zły kształt = ignorowane przez `parseMessage`):
- `hello { subset }` laptop → telefon — przy połączeniu i po imporcie nowszego snapshotu.
  `phoneSubset`: katalog + `SNAPSHOT` i `PHYSICAL_COUNT` najnowszego snapshotu + nieznane kody
  sesji. Bez sprzedaży, dostaw i audytów (raport bywa wielomegabajtowy, wycinek to dziesiątki KB).
- `events { events, unmatched }` telefon → laptop — wpisy spisu sesji, których laptop jeszcze
  nie potwierdził (`pendingSync`). Wysyłane po każdym „Kolejny” i po wznowieniu połączenia.
- `ack { ids }` laptop → telefon — potwierdzenie; telefon odhacza wpisy.

Zasady:
- **Idempotencja po `id`:** laptop łączy wpisy sumą po `id` (`applyRemote`, ta sama
  `unionById` co scalanie plików). Ponowne wysłanie paczki niczego nie dubluje — dlatego telefon
  może wysyłać śmiało przy każdej okazji.
- **Konflikt** (ten sam wariant liczony naraz na dwóch urządzeniach): wygrywa zdarzenie z
  późniejszym `at` — ta sama reguła „latest wins” co `physicalCountMap`.
- **Parowanie:** kod QR = `…#szybki-spis?pair=<hostId>.<sekret>`, oba po 128 bitów losowości.
  Laptop przyjmuje połączenie tylko ze zgodnym sekretem. Parowanie przeżywa F5 po obu stronach
  (laptop: `glofox-inw-host-sync`; telefon: wpis synchronizacji), a sekret jest usuwany z paska
  adresu zaraz po wejściu. Kod skanuje zwykły Aparat iPhone'a albo skaner w aplikacji.
- **Wznawianie:** telefon po każdej awarii buduje połączenie od nowa (1 → 2 → 5 → 10 s) i od razu
  po powrocie do Safari. Laptop po F5 czeka, aż broker zwolni stare id (`unavailable-id`, co 3 s).

## Rozważone opcje
- Pełny raport na telefon — odrzucone: rozmiar i dwie „bazy” do pogodzenia.
- Telefon jako baza, laptop jako podgląd — odrzucone: zapis do Glofoxa i dostawy żyją na laptopie.

## Konsekwencje / później
- Kilka telefonów naraz: laptop przyjmuje wiele połączeń, ale telefony nie widzą swoich wpisów
  nawzajem (brak przekazywania między telefonami). Do zrobienia, gdy zajdzie potrzeba.
- Zapis stanów do Glofoxa nadal z laptopa: zakładka Spis → „Aktualizuj stan Glofox”.
- Pośrednik na Vercelu (ADR 0002, plan B), jeśli LTE/TURN okaże się problemem w praktyce.
