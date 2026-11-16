# Glofox — Moduł Inwentaryzacji

SPA (Vite + React + TypeScript) bez backendu, hostowana statycznie na GitHub Pages. Dane wchodzą i wychodzą przez bookmarklety uruchamiane na `app.glofox.com`. Opis: `README.md`, instrukcja operacyjna: `INSTRUKCJA.md`.

## Komendy
- `npm test` — vitest (ok. 400 testów; przed uruchomieniem generuje bookmarklety)
- `npm run typecheck` — `tsc -b --noEmit`
- `npm run build` — build produkcyjny
- `npm run dev` + `npm run e2e` — smoke test Playwright (WSL: pełny chrome, `libnspr4 libnss3 libasound2`)

## Zasady
- **Nowa wiedza o API Glofoxa → dopisz do almanachu `~/repos/glofox-endpointy.md`** w tej samej sesji (endpointy, pułapki, wyniki sondowania, id stawek VAT). Szczegóły w `~/repos/CLAUDE.md`.
- `src/bridge/bookmarklet.generated.ts` jest **generowany** przez `scripts/build-bookmarklet.mjs` — nie edytuj, edytuj `src/bridge/*.bookmarklet.js`.
- Logika w czystych funkcjach w `src/model` (stan wejściowy → nowy stan); ledger jest append-only. Testy w `__tests__`, po polsku, `describe/it/expect` importowane z vitest.
- Każdy zapis do Glofoxa: świeży odczyt tuż przed, pełny obiekt produktu, ostrzeżenie o dryfcie, wyraźne „TAK" użytkownika, kontrolny odczyt po. Najpierw test no-op na jednym produkcie.
- VAT produktu: odczyt wiarygodny tylko przez `price-breakdown` (`/products/view` zawsze pokazuje puste `taxIds`); zapis przez `assigned-taxes` (patrz almanach).
- Tokena JWT nigdy nie zapisujemy w repo ani w plikach panelu. Dane klientów i faktur tylko w `real_data/` (w `.gitignore`).
- Push do `main` odpala deploy na GitHub Pages — pytaj użytkownika przed pushem.

## Plan prac
Plan etapowy (dostawy z faktury, nowe produkty z VAT, audyt VAT, porządki w katalogu): `~/.claude/plans/super-stw-rz-plan-improvementu-calm-lamport.md`. Postęp odhaczamy w tym pliku planu.

## Dostawy z faktury (stan 2026-11-16)
- Parsery faktur: `src/model/invoice.ts` (rejestr per dostawca: Trec/Bodypak, WK DZIK, SFD, Coca-Cola HBC); nowy dostawca = jeden obiekt `InvoiceParser`. Korekty i ujemne ilości = błąd, nie dostawa.
- Dopasowanie nazw: `src/model/match.ts` (`rankMatches`); import: `src/model/invoiceImport.ts` + `src/ui/InvoiceImport.tsx`.
- Zapis do Glofoxa: plik `schemaVersion 2` (`delta`, `batchId`, `newProducts`) → bookmarklet `src/bridge/glofox-apply.bookmarklet.js`. `batchId` jest zapisany na zdarzeniach ledgera (plik odtwarzany per batchId).
- Test żywy przy userze: `docs/TEST-ZYWY.md`. Instrukcja dla menadżera: `INSTRUKCJA.md`.
