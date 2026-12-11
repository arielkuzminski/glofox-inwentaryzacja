# Glofox — Moduł Inwentaryzacji

## 🚫 Nie ma gałęzi testowych (decyzja Ariela, 2026-12-11)
Każda zmiana idzie od razu na gałąź główną (main/master) i od razu na produkcję. Nie twórz gałęzi `feat/*`, `staging`, „testowych” ani worktree na dłużej niż jedna sesja — skończoną pracę scal i wypchnij w tej samej sesji. W repo wtyczek push na gałąź główną to nie koniec: od razu `glofox-license-api/tools/release.sh <slug>`, żeby klienci dostali tę samą wersję, którą testuje Ariel.
Powód: wygląd „Klub” (Task Manager 1.36, Bulk 5.6) przez tygodnie leżał na `feat/klub-ui` — Ariel miał go u siebie, klienci nie, a poprawka limitu API trafiła tylko na gałąź główną.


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
