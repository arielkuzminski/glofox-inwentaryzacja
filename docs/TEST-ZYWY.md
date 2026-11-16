# Test żywy na app.glofox.com — lista kontrolna

**Dla kogo:** dla Ciebie, przy komputerze, w klubie. **Ile to trwa:** ok. 45–60 minut.
**Kolejność wykonania: przygotowanie → A (kroki A0–A2) → D → A3 → B → C.** (D2 wykonujesz w środku D.)
**Po co:** sprawdzamy na prawdziwym Glofoxie, że zapis stanów, zakładanie produktu z VAT
i import faktury działają tak, jak w testach — **zanim** użyjesz ich przy prawdziwej dostawie.

> **Zasada nadrzędna: dotykamy w Glofoxie najwyżej DWÓCH rzeczy** — jednego zwykłego,
> taniego produktu (test A) i jednego produktu testowego „TEST NIE KUPOWAĆ” (test B).
> Test C (prawdziwa faktura) **nic nie zapisuje w Glofoxie**.
> Robimy to po zamknięciu sklepu albo przed otwarciem — wtedy nikt nie sprzedaje
> w trakcie testu i liczby się zgadzają.

---

## 0. Przygotowanie (raz, ok. 10 minut)

1. Otwórz panel w **Chrome lub Edge**:
   **https://arielkuzminski.github.io/glofox-inwentaryzacja/** — i upewnij się, że u góry
   widać **„Zapisywane do folderu … ✓”** (jeśli jest „Wznów zapis do folderu” — kliknij go).
2. **Zrób kopię zapasową:** kliknij u góry **„Zrób kopię teraz”**. Zapamiętaj, że kopia
   leży w folderze danych w `backups\`. (Gdyby coś poszło krzywo, wrócisz do niej
   przyciskiem **„Importuj”**.)
3. Wejdź w zakładkę **Pobierz dane**. Są tam **dwa przyciski do przeciągnięcia**
   na pasek zakładek przeglądarki (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>, jeśli pasek jest schowany):
   - **„Glofox → snapshot”** (pobiera dane z Glofoxa),
   - **„Glofox ← stany”** (wpisuje stany do Glofoxa — dopiero po Twoim **TAK**).

   Przeciągnij **oba** na pasek zakładek. To **pasek zakładek, nie pasek adresu**.
   **Nie klikaj ich w samym panelu** — działają tylko na karcie Glofoxa.
4. Na osobnej karcie wejdź na **https://app.glofox.com**, zaloguj się jako **admin**
   i przejdź na **Store**.
5. Kliknij zakładkę **„Glofox → snapshot”**. Zostaw domyślną liczbę dni. Jeśli
   wyskoczy prośba o token — kliknij w menu Glofox dowolną pozycję (np. **Members**).
   **Poczekaj do końca — to trwa około minuty**, bo skrypt sprawdza VAT każdego
   produktu (w rogu widać licznik „VAT: N/M”). Nie odświeżaj karty.
6. Wróć do panelu → **„Importuj snapshot z bookmarkletu”** → wskaż pobrany plik
   `glofox-snapshot-….json`. W zakładce **Stan / Snapshoty** sprawdź, że produkty się wczytały.

✅ **Gotowe, gdy:** snapshot jest wczytany, a w zakładce **Raport → Audyt VAT** widać
rozkład stawek (VAT 5 / 8 / 23 %), a **nie** napis „brak danych o VAT” przy większości produktów.

---

## Test A — zapis stanu: +1 i powrót do stanu wyjściowego

**Co sprawdzamy:** czy zapis do Glofoxa działa (okno było/będzie, TAK, kontrola po zapisie)
i czy potrafimy go **cofnąć**, nie zostawiając śladu w stanach.

> Dlaczego tak okrężnie? Plik dostawy dodaje tylko **plus** (przyrost). Powrotu do stanu
> sprzed testu **nie robimy ujemną dostawą** — to nie jest dozwolone. Robimy go **spisem**:
> ustawiamy w Glofoxie dokładnie taki stan, jaki był na początku.

### A0. Wybór produktu

Wybierz **zwykły, tani produkt** (np. baton, żel), który:
- ma w nazwie **kod EAN** i **mały stan** (1–5 sztuk),
- **nie jest** kaucją, wodą na wagę ani produktem z wieloma wariantami,
- na pewno nie zostanie sprzedany w trakcie testu.

**Zapisz sobie:** nazwa ………………… · EAN ………………… · **stan wyjściowy N = ………**

### A1. Test „nic do zapisania” (sam odczyt, nic nie zmienia)

Najpierw sprawdzamy samo połączenie, bez zmiany czegokolwiek.

1. Panel → zakładka **Spis (audyt)** → wybierz świeży snapshot. Policz **tylko ten jeden
   produkt** na wartość **N** (tyle, ile pokazuje Glofox).
2. Kliknij **„Aktualizuj stan Glofox”** → **„Pobierz plik aktualizacji”**. (Panel napisze „Brak różnic” —
   wtedy przycisk pobierania jest wyszarzony i ten krok pomiń; przejdź do A2.)

### A2. Dostawa +1

1. Panel → **Dostawy** → **Import faktury dostawy**. W pole „Pozycje faktury” wklej **jedną linię**:

   ```
   <EAN produktu>;<nazwa produktu>;1
   ```

   (np. `5902114041809;PROTEIN BOOGIE BAR PEANUT BUTTER;1`) → **Wczytaj pozycje**.
2. Pojawi się tabela i pola nad nią. Wpisz **Numer faktury: `TEST-A1`** (dzięki temu panel
   zapamięta tę „fakturę” i będzie można odtworzyć plik z historii). Sprawdź, że **Data**
   to dzisiejsza data (to data przyjęcia towaru).
3. W tabeli wiersz powinien mieć status **dopasowano** i **właściwy produkt**. Jeśli jest
   „do potwierdzenia” (np. pasuje kilka wariantów) — sprawdź nazwę i kliknij **potwierdź**.
   Nie powinno być pomarańczowych ostrzeżeń.
4. Kliknij **„Zapisz dostawę (1 poz., 1 szt)”**. Pod tabelą pojawi się panel
   **„Aktualizacja stanu w Glofox po dostawie”**: **Było N → Dostawa +1 → Będzie N+1**.
5. Kliknij **„Pobierz plik aktualizacji”** i **zachowaj ten plik** — przyda się w teście D.
6. Przejdź na kartę **app.glofox.com** (Store) i kliknij zakładkę **„Glofox ← stany”**. Wskaż
   pobrany plik.
7. W oknie sprawdź: **jeden** produkt, kolumny **Było (Glofox teraz) = N**, **Będzie = N+1**,
   różnica **+1**. Jeśli widzisz **cokolwiek innego** (inny produkt, inne liczby, więcej
   pozycji) — kliknij **Anuluj** i przejdź do części „Gdy coś pójdzie źle”.
8. Kliknij **„TAK, zapisz (1 zmian)”**.

✅ **Powodzenie:** okno kończy się zielonym **„Zapisano i sprawdzono: 1 z 1 produktów.”**
Na karcie Glofox odśwież Store — produkt ma stan **N+1**.

> **Zachowaj plik z kroku 5 i nie przechodź jeszcze do A3** — za chwilę (test D)
> wczytamy go drugi raz, żeby sprawdzić, że nic się nie zapisze podwójnie.

### A3. Powrót do stanu wyjściowego (spis)

1. Na karcie Glofox kliknij **„Glofox → snapshot”** i pobierz **nowy snapshot** (znów ok. minuty).
   W panelu zaimportuj go.
2. Panel → **Spis (audyt)** → wybierz **ten nowy snapshot** → policz **tylko ten produkt**
   na **N** (stan wyjściowy z A0).
3. **„Aktualizuj stan Glofox”** → panel pokaże **Było N+1 → Będzie N → Różnica −1** →
   **„Pobierz plik aktualizacji”**.
4. Na karcie Glofox: **„Glofox ← stany”** → wskaż plik → w oknie sprawdź **Było N+1, Będzie N,
   różnica −1** → **„TAK, zapisz”**.
5. W panelu → **Dostawy**, w historii znajdź dostawę +1 (z notatką `TEST-A1`) i kliknij **„cofnij”**
   — ewidencja panelu też wraca do zera (ślad korekty zostaje, to normalne). Jeśli w teście D2
   zapisałeś w panelu drugi wpis `TEST-A1`, cofnij **także jego** (to wpis tylko w panelu —
   do Glofoxa nic nie poszło). W pełni cofnięty zapis traci w historii przycisk
   „Pobierz plik aktualizacji”, a dostawa dostaje napis „cofnięta”.

✅ **Powodzenie:** „Zapisano i sprawdzono: 1 z 1”, a w Glofoxie produkt znów ma **dokładnie N**.

---

## Test B — nowy produkt testowy z VAT

**Co sprawdzamy:** czy bookmarklet zakłada produkt, **ustawia VAT** i sam to sprawdza.
(To najważniejszy test: zwykły zapis produktu **ignoruje VAT** — dlatego ma być osobny krok.)

1. Panel → **Dostawy** → **Import faktury dostawy** → w pole wklej:

   ```
   ;TEST NIE KUPOWAĆ;1
   ```

   → **Wczytaj pozycje**. (Stan początkowy będzie **1** — panel nie przyjmuje zera.)
   Wpisz **Numer faktury: `TEST-B1`**.
2. W wierszu kliknij **nowy** (jeśli status nie jest już „nowy produkt”). Pod wierszem:
   - nazwa: **TEST NIE KUPOWAĆ**,
   - **Cena sprzedaży: 1,00**,
   - **VAT: 23%**.

   Powinno pojawić się **„gotowy do założenia”**. Jeśli panel ostrzega o duplikacie —
   to znaczy, że produkt testowy już jest (z poprzedniego testu); przerwij i napisz.
3. Kliknij **„Zapisz dostawę (0 poz., 0 szt, nowych: 1)”** → pod spodem w panelu
   **„Nowe produkty (zostaną założone w Glofoxie)”** zobaczysz: TEST NIE KUPOWAĆ · 1,00 zł · 23% · stan 1.
4. **„Pobierz plik aktualizacji”** → na karcie Glofox **„Glofox ← stany”** → wskaż plik.
5. Okno pokaże u góry niebieską linijkę **„Nowe produkty: TEST NIE KUPOWAĆ — 1 zł, stan 1, VAT 23%”**
   i przycisk **„TAK, zapisz (0 zmian, 1 nowych)”**. Kliknij go.

✅ **Powodzenie:** na końcu **„Zapisano i sprawdzono: … nowych założonych z VAT: 1 z 1.”**
Czerwone **✗ … VAT … NIE zapisał się** oznacza porażkę — patrz „Gdy coś pójdzie źle”.

### Niezależna kontrola VAT

1. Na karcie Glofox pobierz **świeży snapshot** („Glofox → snapshot”, ok. minuty), zaimportuj go w panelu.
2. Panel → **Raport → Audyt VAT**:
   - **TEST NIE KUPOWAĆ nie może być** na liście **„Produkty bez VAT”**,
   - w **Rozkładzie stawek** liczba produktów z **VAT 23%** jest o **1 większa** niż przed testem.

### Sprzątanie po teście B (obowiązkowe)

Produkt testowy **nie może zostać** w sklepie (klient mógłby go kupić, a w spisie wyszedłby jako manko).

1. Na **app.glofox.com → Store** znajdź **TEST NIE KUPOWAĆ**.
2. Otwórz go i **usuń** albo **dezaktywuj/zarchiwizuj** (nazwa opcji zależy od wersji panelu Glofoxa —
   szukaj przy produkcie przycisku **Usuń / Delete / Archive / Wyłącz**).
3. Jeśli **nie znajdziesz** żadnej takiej opcji: ustaw **stan 0** i **nie sprzedawaj** go, a mnie napisz,
   że usunięcie wymaga innej drogi. **Nie próbuj** niczego kombinować przez inne zakładki.
4. Pobierz jeszcze raz snapshot i sprawdź w panelu (**Stan / Snapshoty**, wyszukiwarka „TEST”),
   że produktu nie ma albo ma stan 0.

---

## Test C — prawdziwa faktura (FS 363): tylko panel, **zero zapisu do Glofoxa**

**Co sprawdzamy:** czy panel poprawnie czyta prawdziwy PDF (25 pozycji, 5 kaucji, netto
1 327,46 zł) i dopasowuje produkty. **Niczego nie wysyłamy do Glofoxa.**

> **Najbezpieczniej:** zrób ten test w **oknie incognito** (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>N</kbd>)
> — **bez wybierania folderu danych**. Zaimportuj tam świeży snapshot. Dzięki temu dostawy
> z testu **nie trafią** do prawdziwego pliku danych klubu. Po zamknięciu okna wszystko znika.
> (Jeśli robisz to w zwykłym oknie — masz kopię z kroku 0.2, ale wpisy dostaw z testu
> zostaną w ewidencji i będziesz musiał je „cofnąć” po jednym.)

1. W oknie incognito otwórz panel, zaimportuj świeży snapshot (**Importuj snapshot z bookmarkletu**).
2. **Dostawy** → **Import faktury dostawy** → w polu **„Plik z pozycjami”** wskaż **PDF faktury FS 363**
   (plik zapisany z Pobranych).
3. Sprawdź nad tabelą:
   - numer faktury **FS 363/SH/KSA/11/2026**, **Data** 2026-11-13 (to data faktury — przy
     prawdziwej dostawie ustawiłbyś tu dzień przyjęcia towaru),
   - **brak pomarańczowej ramki „Parser faktury zgłosił ostrzeżenia”** (suma pozycji zgadza się
     z fakturą, 1 327,46 zł),
   - może się pojawić **ostrzeżenie o dacie sprzed ostatniego snapshotu** — to normalne dla
     starej faktury i w tym teście je ignorujemy.
4. Sprawdź w tabeli:
   - **25 wierszy**,
   - większość **dopasowano**, część **do potwierdzenia** albo **nowy produkt** (spodziewamy się ok. 21
     dopasowań i ok. 4 nowych — dokładna liczba zależy od katalogu),
   - pozycje z **„(k)”** w nazwie dopasowują się do produktów z **[k]**.
5. Kliknij **potwierdź** przy 2–3 wierszach „do potwierdzenia”, żeby sprawdzić, że przycisk działa.
   (Wiersze z kartonem/zgrzewką wymagają mnożnika **i** osobnego „potwierdź”; tu ich nie ma.)
6. Kliknij **„Zapisz dostawę”** → pojawi się panel **Było / Dostawa / Będzie**.
   **NIE klikaj „Glofox ← stany”.** Plik aktualizacji możesz pobrać i obejrzeć, ale **nie wgrywaj go**.
7. Zamknij okno incognito.

✅ **Powodzenie:** 25 pozycji, sumy bez ostrzeżeń, dopasowania sensowne, panel „Było → Dostawa → Będzie”
pokazuje poprawne liczby. **W Glofoxie nic się nie zmieniło.**

**Bonus (30 sekund), jeszcze przed zamknięciem okna:** wczytaj ten sam PDF **jeszcze raz** i spróbuj
kliknąć „Zapisz dostawę” — przycisk ma być **szary**, a nad tabelą ma być komunikat
**„Ta faktura była już wpisana dnia … ; wpisać drugi raz?”**. Dopiero zaznaczenie
**„tak, wpisz drugi raz”** go odblokowuje. **Nie zaznaczaj** — to tylko sprawdzenie blokady.

---

## Test D — to samo drugi raz (nic nie może się zapisać podwójnie)

**Co sprawdzamy:** czy bookmarklet nie dołoży dostawy podwójnie — raz gdy wczytasz **ten sam plik**
(D1), raz gdy ta sama faktura trafi do panelu **drugi raz** i powstanie **nowy** plik (D2).
Robisz to **zaraz po teście A (krok A2)**, w **tej samej przeglądarce** (pamięć zapisanych
partii trzyma się w przeglądarce, na karcie Glofoxa).

### D1. Ten sam plik

1. Na karcie **app.glofox.com** (Store) kliknij zakładkę **„Glofox ← stany”** i wskaż **ten sam plik**
   z kroku A2.5.
2. Wyskoczy okienko: **„ta partia (…) była już w całości zapisana w tej przeglądarce … OK = przerwij
   (zalecane), Anuluj = zapisz mimo to”**. Kliknij **OK**.
3. Okno bookmarkletu się **nie otwiera**, nic się nie zapisuje. Odśwież Store — stan produktu nadal **N+1**.

✅ **Powodzenie D1:** pytanie „w całości zapisana”, po **OK** stan bez zmian.

**Wariant bez pliku (opcjonalnie):** w panelu → **Dostawy → Historia dostaw** kliknij przycisk
**„Pobierz plik aktualizacji dla faktury TEST-A1, zapis z …”**. Plik jest identyczny z oryginałem
(to samo `batchId`), więc bookmarklet też zapyta „ta partia była już zapisana” — kliknij **OK**.

### D2. Ta sama faktura wpisana w panelu drugi raz (nowa partia)

1. Panel → **Dostawy → Import faktury dostawy** → wklej **tę samą linię** co w A2
   (`<EAN>;<nazwa>;1`) → **Wczytaj pozycje** → **Numer faktury: `TEST-A1`**.
2. Panel ostrzeże: **„Ta faktura była już wpisana dnia …; wpisać drugi raz?”**, a **„Zapisz dostawę”** będzie
   szary. Zaznacz **„tak, wpisz drugi raz”** i kliknij **„Zapisz dostawę”**. Powstaje **nowa partia**
   (w historii drugi przycisk, z dopiskiem **„wpis #2”**, bo treść ta sama).
3. **„Pobierz plik aktualizacji”** (z panelu pod tabelą, albo przyciskiem **„… (wpis #2) …”** z historii).
4. Na karcie Glofox: **„Glofox ← stany”** → wskaż ten **nowy** plik. Tym razem **nie** będzie pytania
   o całą partię (to inna partia) — za to w oknie pojawi się **żółta ramka
   „⚠ Wygląda na już zapisane: ten sam produkt i ilość zostały zapisane niedawno z innej partii …”**
   z naszym produktem i polem **„Pomiń …” zaznaczonym**. Zostaw zaznaczone.
5. Okno nie ma nic do zapisania (przycisk **„TAK, zapisz (0 zmian)”**) — kliknij **Anuluj/Zamknij**.
   Odśwież Store: stan nadal **N+1**.

✅ **Powodzenie D2:** żółte ostrzeżenie „Wygląda na już zapisane”, pominięcie zaznaczone domyślnie,
stan w Glofoxie bez zmian.

> **Nigdy nie klikaj „Anuluj” w okienku „ta partia była już w całości zapisana”** i **nie odznaczaj**
> pominięcia w teście D2 ani nie klikaj „Zapisz wszystkie” — produkt dostałby kolejne +1 (stan N+2).
>
> Gdyby zapis A2 kiedyś przerwał się w połowie (błąd, zamknięta karta), ponowne wczytanie pliku zachowa się
> inaczej: okno pokaże **„Wiersze już zapisane wcześniej (pominę…)”** i zapisze tylko brakujące wiersze.
> To też jest poprawne — ale w tym teście spodziewamy się pytania „w całości zapisana”.
>
> Po D2 pamiętaj o **cofnięciu** drugiego wpisu `TEST-A1` w panelu (opis w A3.5).

---

## Kryteria powodzenia — całość

| Test | Zielone, gdy |
|------|--------------|
| Przygotowanie | snapshot wczytany, Audyt VAT pokazuje rozkład stawek |
| A | okno było/będzie zgodne, „Zapisano i sprawdzono: 1 z 1”, po powrocie stan = N |
| D1 | drugi raz ten sam plik → pytanie „w całości zapisana”, po OK nic się nie zmienia |
| D2 | ta sama faktura w panelu drugi raz → „Wygląda na już zapisane” z zaznaczonym pominięciem, stan bez zmian |
| B | „nowych założonych z VAT: 1 z 1”, TEST nie jest w „Produkty bez VAT”, po sprzątaniu go nie ma |
| C | 25 pozycji, brak ostrzeżeń, ta sama faktura drugi raz zablokowana, **żaden** zapis do Glofoxa |

Wszystko zielone = można użyć importu faktury przy prawdziwej dostawie.

---

## Gdy coś pójdzie źle

**Zatrzymaj się. Nie powtarzaj zapisu.** Powtórzony zapis to najczęstszy sposób, żeby
zepsuć stany (dostawa zapisałaby się drugi raz).

1. **Nie klikaj „TAK” ponownie i nie wgrywaj tego samego pliku jeszcze raz.**
   Jeśli bookmarklet zapyta „ta partia była już zapisana” — kliknij **OK (przerwij)**.
2. **Zrób zrzut ekranu okna wyniku** (z czerwonymi ✗ albo komunikatem o błędzie) i **zrzut
   produktu w Glofoxie** (Store, stan produktu).
3. **Odśwież** Store w Glofoxie i sprawdź stan ręcznie — zapis mógł przejść tylko częściowo.
4. **Nie poprawiaj niczego „na szybko”** w Glofoxie ani w panelu. Napisz do mnie, dołącz
   zrzuty, numer testu (A/B/C) i godzinę. Razem ustalimy, co dokładnie jest w Glofoxie.
5. Jeśli koniecznie trzeba przywrócić panel: **„Importuj”** → plik z `backups\` z kroku 0.2
   (panel scala, nic nie przepadnie). Glofoxa to **nie** cofa.

Typowe objawy:
- **„Było” w oknie bookmarkletu ≠ N** → ktoś sprzedał albo zmienił stan po snapshocie.
  Anuluj, pobierz świeży snapshot i zacznij ten test od nowa.
- **Czerwone ✗ „VAT … NIE zapisał się”** → produkt jest założony, ale bez VAT. Nie zakładaj drugiego.
  Napisz do mnie i zrób zrzut; VAT ustawimy ręcznie.
- **„Pominięte (brak w Glofoxie)”** → produktu nie ma w Glofoxie pod tym id (stary snapshot). Pobierz nowy.
- **Okno z żółtą ramką „Wygląda na już zapisane” w teście, w którym go nie spodziewasz** (np. w teście B) →
  ten sam produkt z tą samą ilością był zapisany niedawno z innej partii. Zostaw pominięcie zaznaczone
  i napisz do mnie.
- **Okno nie pojawia się / „potrzebuję świeżego tokenu”** → kliknij dowolną pozycję w menu Glofox
  (np. Members) i poczekaj kilka sekund; potem kliknij zakładkę jeszcze raz.

---

## Czego NIE robić

- **Nie rób testu przy otwartym sklepie** ani gdy ktoś sprzedaje — zmieni stan w trakcie.
- **Nie dotykaj więcej niż dwóch produktów w Glofoxie** (jeden zwykły w teście A, jeden testowy w B).
- **Nie używaj kaucji ani wody z wariantami** do testu A.
- **Nie wgrywaj do Glofoxa pliku z testu C** (to prawdziwa faktura — dostawa mogła już być wpisana).
- **Nie klikaj „TAK” drugi raz** po błędzie i **nie wgrywaj tego samego pliku ponownie**.
- **Nie rób ujemnej „dostawy”** ani nie edytuj pliku aktualizacji ręcznie. Powrót robimy spisem (A3).
- **Nie zostawiaj „TEST NIE KUPOWAĆ”** w sklepie po teście.
- **Nie klikaj bookmarkletów w samym panelu** — działają tylko na karcie `app.glofox.com`.
- **Nie przechodź dalej, gdy okno „Było/Będzie” pokazuje coś, czego się nie spodziewasz.** Anuluj.
- **Nie wklejaj tokenu Glofoxa** do panelu, czatu ani maila.
