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
Przed dodaniem sprawdź duplikat EAN w listview. VAT nie jest polem produktu (tylko cennik/faktura).
