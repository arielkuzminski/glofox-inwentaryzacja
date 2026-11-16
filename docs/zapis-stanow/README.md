# Zapis stanów magazynowych do Glofox (przetestowane 2026-11-07)

Endpoint dashboardu: `POST https://app.glofox.com/products/upsert`
- auth: `Authorization: Bearer <JWT admina>` + `x-glofox-branch-id` + `x-glofox-source: dashboard`
- body: PŁASKI obiekt produktu (nie opakowany): `_id`, `name`, `description`, `categories`,
  `presentations[{id, retail_price, stock, wholesale_price, _toggle}]`, `branch_id`, `namespace`, ...
- odpowiedź: opakowana `{"Product": {...}}`
- odczyt pełnych obiektów: `GET /products/listview/1/9999/null/1` -> `[{Product:{...}}]`
- stan = `presentations[0].stock`. Wysyłaj PEŁNY obiekt ze zmienionym tylko stock.

Przepływ: CSV (EAN;produkt;stan) -> `plan.py` (suchy przebieg, diff) -> `apply.py test` (no-op na 1 produkcie)
-> `apply.py all` -> kontrolny odczyt. Tokena NIE trzymać w plikach (skrypty czytają tok.txt, usuń po użyciu).
Skrypty to wersja jednorazowa (ścieżki do CSV/Downloads zaszyte) - do uogólnienia w aplikacji.

## Nowy produkt (potwierdzone 2026-11-07)
Ten sam `POST /products/upsert` **bez `_id`**: skopiuj obiekt sąsiedniego produktu tej samej linii
(bez `_id`, `created`, `modified`, `_expanded`, `_categories`), ustaw `name`/`description`
(konwencja `EAN NAZWA`) i `presentations:[{id: Date.now(), retail_price, stock, wholesale_price, _toggle:true}]`.
Przed dodaniem sprawdź duplikat EAN w listview.

## VAT produktu (potwierdzone 2026-11-16)
VAT NIE jest polem `upsert` — `taxIds`/`taxes` w body są ignorowane. Zapis idzie osobnym zapytaniem:
`POST /2.2/branches/{branchId}/taxes/products/{productId}/assigned-taxes` z body `{"tax_ids":["<id stawki>"]}`
(odpowiedź pusta, 200). Stawki klubu: `GET /2.2/branches/{branchId}/taxes` → `[{id,name,rate}]` (5/8/23%).
Jedyny wiarygodny odczyt VAT produktu: `POST /2.2/branches/{branchId}/price-breakdown`
(`applied_taxes`; pusta lista = brak VAT). `/products/view` i listview zawsze pokazują puste `taxIds`.
Pełny opis: `~/repos/glofox-endpointy.md`. Bookmarklet „Glofox ← stany” robi to automatycznie dla `newProducts` w pliku aktualizacji.

## Dostawy jako przyrost (schemaVersion 2)
Plik ze `schemaVersion: 2` ma w pozycjach `delta` (przyrost) i `batchId`. Bookmarklet liczy będzie = stan NA ŻYWO + delta
(odporne na sprzedaż między snapshotem a zapisem) i nie zapisze drugi raz tej samej partii bez potwierdzenia.
