# ADR 0001 — Szybki spis na telefonie

- Status: przyjęty (2026-12-07, retro — wdrożone w b226489 i 004d873)

## Kontekst
Spis z natury przy komputerze, w gęstej tabeli i ze skanerem na kablu, trwa za długo. Ariel chce
liczyć z iPhonem w ręce: skan → nazwa + stan Glofox → liczba → „Kolejny”.

## Decyzja
Osobny, pełnoekranowy widok pod adresem `#szybki-spis` (`src/ui/QuickCountView.tsx`), bez zmian
w przepływie na komputerze. Zapis tym samym zdarzeniem `PHYSICAL_COUNT` co spis na komputerze.

Szczegóły, które były decyzjami, a nie oczywistościami:
- **Skaner:** Safari na iOS nie ma `BarcodeDetector`, więc ponyfill `barcode-detector`
  (zxing-wasm). Plik `.wasm` jest serwowany z naszych `assets/`, nie z CDN; biblioteka ładuje się
  dynamicznie tylko w tym trybie.
- **Własna klawiatura na ekranie** zamiast `<input>`: iOS ignoruje `focus()` bez gestu
  użytkownika, więc po skanie systemowa klawiatura by się nie otworzyła; do tego zoom pola.
- **Drugi skan dolicza** (półka + magazynek) — decyzja Ariela. „Popraw” zastępuje ostatnią
  liczbę (`base + n`), „Anuluj” nic nie zapisuje.
- **Blokada ponownego skanu:** ostatni kod jest ignorowany, dopóki nie zniknie z kadru (~0,6 s).
  Bez tego butelka trzymana przed aparatem po „Kolejny” liczyła się podwójnie.
- **Nieznane kody** (spoza snapshotu) liczone mimo to, do `unmatchedCounts` — poza ledgerem, bo
  nie ma wariantu, do którego dałoby się je przypiąć. Scalane po `id`.

## Rozważone opcje
- Natywna aplikacja iOS — odrzucone: koszt, App Store, osobne wydania.
- Tabela spisu z komputera w wersji responsywnej — odrzucone: za dużo decyzji na ekran.

## Konsekwencje
- Telefon sam z siebie trzyma dane w IndexedDB Safari, które kasuje je po ~7 dniach bez wizyty —
  stąd eksport pliku albo (od ADR 0002) synchronizacja z laptopem.
- Aparat wymaga HTTPS (GitHub Pages spełnia) i zgody użytkownika w Safari.
