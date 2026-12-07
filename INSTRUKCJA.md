# Instrukcja krok po kroku — Inwentaryzacja Glofox

> **Rytm:** sieć wymaga spisu **raz w tygodniu, najlepiej w niedzielę** (po zamknięciu
> lub przed otwarciem). Ten moduł robi jednym przejściem to, co trzeba oddać sieci
> (plik „WZÓR INWENTARYZACJA”) **oraz** kontrolę ubytków, której w tamtym pliku nie ma.

Panel otwierasz z linku, a **dane zapisują się same do wskazanego folderu** na dysku —
bez ręcznego eksportu co sesję i bez instalowania czegokolwiek. Folder jest kanonem;
w środku panel trzyma `inwentaryzacja.json` i podfolder `backups/` z kopiami dziennymi.
Folder wskazujesz **raz** (część A) — przeglądarka pamięta go po odświeżeniu.

> Auto-zapis do folderu działa w **Chrome/Edge**. W innych przeglądarkach (Firefox,
> Safari) panel działa, ale zapis idzie ręcznie przez „Eksportuj kopię (JSON)".

> Zasada nadrzędna: **manko = stan w Glofox − policzony stan z półki.** Darmowe rozdawanie
> jest niewidoczne dla Glofox (stan zostaje zawyżony), więc bez fizycznego policzenia
> towaru nic nie wykryjesz. Snapshoty i sprzedaża są tylko wsparciem.

---

## RYTM PRACY — co po czym (przeczytaj to raz)

Cały proces to **jedna pętla tygodniowa** plus drobna robota w tygodniu.

### Niedziela, sklep zamknięty (albo przed otwarciem)

1. **Snapshot — ZAWSZE PIERWSZY.** Bookmarklet na `app.glofox.com`, potem
   „Importuj snapshot" w panelu. Snapshot zamraża stan Glofoxa w tej sekundzie i to
   względem niego liczy się manko.
2. **Spis z natury.** Zakładka *Spis*: skanujesz EAN, wpisujesz policzone sztuki.
3. **Zapisz audyt do raportu** → **Wzór sieci (XLSX)**. To jest to, co oddajesz sieci.
4. *(opcjonalnie, drugie przejście po półkach)* **Daty ważności**.
5. *(opcjonalnie)* **Zamówienia** — ile domówić przed poniedziałkiem.

### W ciągu tygodnia

Przyszła dostawa → **w dniu przyjęcia** wczytujesz fakturę w zakładce *Dostawy*
(część D). Jednym przejściem zapisujesz ją **w panelu** i **w Glofoxie** — panel
przygotowuje plik, a bookmarklet „Glofox ← stany” wpisuje stany po twoim **TAK**.
Nie wbijasz niczego ręcznie dwa razy.

Nic więcej w tygodniu nie musisz robić.

### Co dostajesz i od kiedy

| Sygnał | Od kiedy działa | Skąd się bierze |
|--------|-----------------|-----------------|
| **Manko** (brakuje na półce) | już przy **pierwszym** spisie | `stan Glofox − policzone` |
| **Rozbieżność księgowa** | od **drugiego** snapshotu | `stan teraz − (stan poprz. + dostawy − sprzedaż)` |
| **Sprzedano w oknie**, **zużycie tygodniowe**, **Zamówienia** | od **drugiego** snapshotu | sprzedaż między dwoma snapshotami |
| **Powtarzające się manka** | od **drugiego zapisanego audytu** | ten sam produkt ponad progiem dwa razy z rzędu |

Czyli: **pierwszy tydzień** to stan bazowy i pierwsze manko. Od **drugiego tygodnia**
dochodzi cała analityka — bo dopiero wtedy jest z czym porównywać.

### Dlaczego kolejność ma znaczenie

Manko to różnica między tym, co Glofox myśli, a tym, co leży na półce. Jeśli między
snapshotem a policzeniem coś się sprzeda albo dojedzie dostawa, różnica przestaje mówić
o ubytkach, a zaczyna mówić o twojej kolejności klikania. Dlatego: **zamknięty sklep,
snapshot, spis — jedno po drugim, bez przerw.**

---

## CZEGO NIE ROBIĆ (pięć sposobów, żeby zepsuć wynik)

1. **Snapshot w trakcie liczenia albo przy otwartym sklepie.** Każda sprzedaż między
   snapshotem a policzeniem półki wygląda jak manko.
2. **Dostawa wpisana do Glofoxa w niedzielę, a towar leży na półce od czwartku.**
   Snapshot jej nie widzi, półka widzi → wyjdzie fałszywa **nadwyżka**.
3. **Dostawa zapisana tylko w jednym miejscu.** Tylko w panelu (bez bookmarkletu
   „Glofox ← stany”) albo tylko ręcznie w Glofoxie → rozbieżność księgowa skacze bez
   powodu. Po imporcie faktury zawsze dociągnij stany do Glofoxa (część D, krok 11).
4. **Wpisywanie zer w niepoliczone pozycje.** Niepoliczona pozycja ma manko „—", i tak
   ma zostać. Zero znaczy „policzyłem i nie ma ani jednej sztuki”.
5. **Ręczne poprawianie znaku w pliku dla sieci.** U nas manko **dodatnie** = brakuje;
   w pliku sieci „Różnica” **ujemna** = brakuje. Eksport przelicza to sam.

---

## CZĘŚĆ A. Uruchomienie panelu (raz na stanowisku)

1. Otwórz w **Chrome lub Edge**:
   **https://arielkuzminski.github.io/glofox-inwentaryzacja/**
   (dodaj do zakładek — to cały „instalator”). Panel zostaw otwarty na czas pracy.
2. **Raz** kliknij u góry **„Wybierz folder danych"** i wskaż folder na dysku, np.
   `Dokumenty\Inwentaryzacja` (może być w OneDrive/Dropbox — wtedy masz jeszcze kopię
   w chmurze). Od tej pory każda zmiana zapisuje się tam sama, a badge u góry pokazuje
   **„Zapisywane do folderu … ✓"**.
   - W folderze powstaną: `inwentaryzacja.json` (bieżące dane) i `backups/`
     (kopie dzienne, ostatnie 8).
   - Następnym razem, jeśli przeglądarka poprosi o zgodę, kliknij
     **„Wznów zapis do folderu"**.
   - Masz już folder z poprzedniej sesji albo z innego komputera? Wskaż go tym samym
     przyciskiem — panel wczyta to, co w nim jest.
3. **Raz:** zakładka **Ustawienia** → wpisz **nazwę klubu** (trafia do nagłówka pliku
   dla sieci), **próg krótkiej daty** (domyślnie 30 dni) i **domyślną tolerancję** spisu.

> **Firefox/Safari** nie umieją zapisywać do folderu. Panel tam działa, ale dane
> siedzą tylko w przeglądarce — wymiana i kopie idą przez „Eksportuj kopię (JSON)”
> i „Importuj”.

> Panel i Glofox to dwie różne karty — panel **nie łączy się** z Glofox sam. Dane
> przenosisz plikiem `snapshot.json` (część B).

---

## CZĘŚĆ B. Pobranie danych z Glofox (snapshot)

Robisz to za każdym razem, gdy chcesz świeży stan + sprzedaż (np. przy każdej dostawie
i przy każdym spisie).

**Raz na stanowisku:** wejdź w panelu na zakładkę **„Pobierz dane"** i **przeciągnij**
przycisk **„Glofox → snapshot"** na **pasek zakładek** przeglądarki
(<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>, jeśli pasek schowany).

> **Uwaga:** to **pasek zakładek**, nie pasek adresu — Chrome wycina `javascript:`
> z paska adresu. I **nie klikaj** tego przycisku w naszym panelu: na tej stronie nie ma
> tokenu Glofoxa, więc skrypt poprosi o token bez sensu. Klikasz go dopiero
> **na karcie `app.glofox.com`**.

Potem za każdym razem:
1. Zaloguj się na **https://app.glofox.com** jako **ADMIN** → dashboard → **Store**.
2. Kliknij zakładkę **„Glofox → snapshot"** na pasku.
3. W okienku podaj **ile dni sprzedaży wstecz** pobrać (domyślnie 14 — przy spisie co
   niedzielę to z zapasem). Okno musi pokryć czas **od ostatniego snapshotu** — inaczej panel ostrzeże, że rozbieżność księgowa
   policzy się na za krótkim oknie.
4. **Jeśli wyskoczy prośba o token** — kliknij dowolną pozycję w menu Glofox (np.
   **Members**). Skrypt złapie świeży token z ruchu i ruszy dalej (do 25 s).
5. Skrypt pobiera produkty, sprzedaż, a od niedawna także **stawkę VAT każdego produktu**
   (osobne zapytanie na produkt). **To trwa dłużej niż dawniej — około minuty przy
   ~250 produktach.** W rogu strony widać licznik „VAT: 120/254”; poczekaj do końca,
   nie odświeżaj karty.
6. Pobierze się **`glofox-snapshot-RRRR-MM-DD.json`**. Gotowe.

> **Snapshot musi być świeży.** Dostawy i raporty „Katalog — kontrola” oraz „Audyt VAT”
> liczą się ze **stanu ze snapshotu**. Przed importem faktury i przed spisem pobierz nowy
> snapshot — inaczej „Było” w panelu aktualizacji będzie nieaktualne, a w raporcie VAT
> zobaczysz „brak danych o VAT” przy produktach dodanych po poprzednim pobraniu.

> Wariant awaryjny (bez paska zakładek): na karcie Glofox **F12 → Console**, wklej całą
> zawartość `src/bridge/glofox-grab.bookmarklet.js`, Enter. Patrz zakładka „Pobierz dane".

---

## CZĘŚĆ C. Pierwsza inwentaryzacja (stan bazowy)

1. Upewnij się, że masz podpięty folder danych (część A, krok 2) — badge „Zapisywane do folderu … ✓".
2. Kliknij u góry **„Importuj snapshot z bookmarkletu"** i wskaż `glofox-snapshot-...json`.
3. Zakładka **Stan / Snapshoty** — sprawdź, że produkty i stany się wczytały
   (wyszukiwarka po nazwie lub kodzie EAN).

> Nie musisz nic „eksportować" — od momentu podłączenia pliku wszystko zapisuje się tam
> samo. (Przycisk **„Eksportuj kopię (JSON)"** robi jedynie dodatkową kopię na wszelki wypadek.)

---

## CZĘŚĆ D. Bieżąca praca między spisami

### Gdy przyjdzie dostawa

Robisz to **w dniu przyjęcia towaru**, na świeżym snapshocie (część B). Całość to jedno
przejście: faktura → tabela dopasowań → zapis w panelu → zapis w Glofoxie.

1. **Pobierz świeży snapshot** i zaimportuj go (części B i C). Bez katalogu panel nie ma
   do czego dopasować pozycji z faktury.
2. Zakładka **Dostawy** → sekcja **„Import faktury dostawy”**.
3. **Wczytaj fakturę.** Wskaż plik **PDF** od dostawcy (pole „Plik z pozycjami”). Panel
   czyta go u ciebie w przeglądarce (nic nie wysyła) i rozpoznaje dostawcę po
   sprzedawcy z faktury. Obsługiwane układy: **Trec / Bodypak**, **WK DZIK**,
   **SFD (Allnutrition)**, **Coca-Cola HBC**. Numer faktury i dostawca wypełnią się same.
   > **Coca-Cola** liczy na fakturze **zgrzewki** (np. 6 zgrzewek „X12”). Panel sam
   > przelicza je na **sztuki** z oznaczenia w nazwie (X12 → 12 szt., X6 → 6 szt.) i bierze
   > cenę **za sztukę** z faktury — w kolumnie „Ilość (szt)” zobaczysz już sztuki (6 × 12 = 72).
   > Sprawdź to okiem; pojemności (0,5 / 0,75 / 1,5 l) panel rozróżnia, więc kaucje się
   > zgadzają.
   > **Nieznany układ faktury?** Panel napisze to wprost i niczego nie zgaduje. Wklej
   > wtedy pozycje w pole „Pozycje faktury” jako tekst `EAN;nazwa;ilość` (EAN może być
   > pusty), jedna pozycja w linii, i kliknij **Wczytaj pozycje** — albo wskaż plik
   > `.csv`/`.txt` z takimi liniami. Numer faktury wpisz wtedy ręcznie.
   > **Faktura korygująca** (korekta, „FK”, ujemne ilości) jest odrzucana komunikatem
   > „To jest faktura korygująca — import jej nie obsługuje”. Korektę popraw ręcznie
   > w Glofoxie.
4. **Sprawdź datę.** Pole **Data** to **data przyjęcia towaru** (nie data faktury) —
   panel podstawia datę z faktury, popraw ją, jeśli towar przyjechał innego dnia.
   Bez poprawnej daty (RRRR-MM-DD) dostawy nie da się zapisać. Jeśli data jest **sprzed
   ostatniego snapshotu**, panel ostrzeże: taka dostawa nie wejdzie do rozbieżności
   księgowej, bo stan ze snapshotu już ją zawiera.
5. **Przejrzyj ostrzeżenia parsera.** Gdy faktura nie zgadza się sama ze sobą (suma
   pozycji ≠ suma faktury, „nierozpoznany wiersz”, kaucje niezgodne z towarem, ilość ×
   cena ≠ wartość), nad tabelą pojawia się pomarańczowa ramka **„Parser faktury zgłosił
   ostrzeżenia”**. **Przycisk „Zapisz dostawę” jest wtedy zablokowany**, dopóki nie
   porównasz tabeli z papierową fakturą i nie zaznaczysz **„rozumiem, zapisz mimo to”**.
   To nie formalność — ostrzeżenie zwykle znaczy, że jakaś pozycja zginęła albo się
   zdublowała.
6. **Ta sama faktura drugi raz.** Jeśli numer faktury (i dostawca) już jest w ewidencji,
   panel pisze „Ta faktura była już wpisana dnia …; wpisać drugi raz?”. Zapis jest
   zablokowany, dopóki nie zaznaczysz **„tak, wpisz drugi raz”**. Zaznacz to tylko, gdy
   pierwszy wpis był pomyłką, którą już cofnąłeś.
7. **Tabela dopasowań.** Każda pozycja z faktury dostaje status:

   | Status | Co znaczy | Co robisz |
   |--------|-----------|-----------|
   | **dopasowano** | EAN albo nazwa pasują do jednego produktu z pewnością | nic — wchodzi do dostawy |
   | **do potwierdzenia** | panel podpowiada produkt, ale nie jest pewny (też gdy to karton/zgrzewka) | sprawdź podpowiedź i kliknij **potwierdź** albo wybierz inny produkt z listy (**szukaj w katalogu**) |
   | **nowy produkt** | nie ma go w katalogu | wypełnij cenę i VAT — patrz „Nowe produkty” niżej |
   | **pominięty** | sam wyłączyłeś pozycję | **przywróć**, jeśli to pomyłka |

   Przyciski przy wierszu: **potwierdź**, **pomiń**, **przywróć**, **nowy**.

   > **Remis wariantów:** gdy pasuje kilka wariantów równie dobrze (np. ten sam produkt
   > w dwóch smakach), panel **nie podpowiada żadnego** i **nie ma przycisku „potwierdź”**.
   > Wybierz właściwy wariant z listy rozwijanej w wierszu — dopiero wtedy wiersz może wejść
   > do dostawy. Panel nie losuje.
8. **Opakowania zbiorcze (karton, zgrzewka).** Gdy panel nie zna liczby sztuk w opakowaniu,
   wiersz ma pole **„szt/opak.”**. Wpisz, ile sztuk jest w jednym opakowaniu (np. karton
   shotów = 20, zgrzewka wody 0,85 l = 6) — panel pokaże `1 × 20 = 20`. **Panel sam
   nigdy nie zgaduje przelicznika.** Uwaga: wpisanie mnożnika **nie potwierdza**
   dopasowania — wiersz nadal czeka na osobne **potwierdź**. Podpowiedź: ile sztuk w
   opakowaniu, widać zwykle w wykazie kaucji na dole faktury.
9. **„Zapisz dostawę (N poz., M szt)”.** Do ewidencji panelu trafiają tylko wiersze
   **dopasowano** — z datą, numerem faktury i dostawcą. Jeśli faktura (SFD) podaje partie
   z datami ważności, panel dopisuje je od razu do zakładki **Daty ważności**.
10. **Panel „Aktualizacja stanu w Glofox po dostawie”** pojawia się pod tabelą:
    **Było** (ze snapshotu) → **Dostawa** → **Będzie**. Kliknij
    **„Pobierz plik aktualizacji”**.
11. **Wpisz stany do Glofoxa bookmarkletem „Glofox ← stany”.** (Przeciągasz go raz na
    pasek zakładek — przycisk jest w zakładce **Pobierz dane**, panel „Zapis stanów do
    Glofox”.) Potem:
    1. Zaloguj się na **app.glofox.com** jako ADMIN, wejdź w **Store**.
    2. Kliknij zakładkę **„Glofox ← stany”** i wskaż pobrany plik.
    3. Okno pokaże **„Było (Glofox teraz)”**, **„Będzie”** i **różnicę** dla każdego
       produktu. **„Było” to stan na żywo z Glofoxa**, a nie ze snapshotu — dostawa jest
       dodawana do tego, co jest w systemie w tej chwili, a stan każdego produktu jest
       czytany jeszcze raz tuż przed jego zapisem. Sprzedaż, która zdarzyła się po
       snapshocie, niczego nie psuje.
    4. Sprawdź i kliknij **TAK, zapisz**. Po zapisie bookmarklet czyta stany jeszcze raz
       i pisze „Zapisano i sprawdzono: N z N”. Czerwone ✗ znaczy, że coś się nie zapisało
       — odśwież listę w Glofoxie i sprawdź ten produkt.
    5. **Ochrona przed podwójnym zapisem** (działa w tej samej przeglądarce):
       - Ten sam plik wczytany **po pełnym, udanym zapisie** wywoła pytanie „ta partia była
         już w całości zapisana”. **OK = przerwij** (zalecane) — nic się nie zapisze.
         **Anuluj** zapisuje mimo to i dołoży dostawę drugi raz.
       - Jeśli zapis **został przerwany w połowie** (błąd, zamknięta karta), partia zostaje
         „w toku”. Ponowne wczytanie tego samego pliku **pominie wiersze już zapisane** (zobaczysz
         „Wiersze już zapisane wcześniej (pominę…)”) i dopisze tylko brakujące. Przycisk
         **„Zapisz mimo to całość”** dokłada wszystko od nowa — używaj go tylko świadomie.
       - **„Wygląda na już zapisane”.** Jeśli w pliku jest ten sam produkt z tą samą ilością,
         który ta przeglądarka zapisała **niedawno z INNEJ partii** (pamięć z ostatnich 7 dni),
         okno pokaże żółtą ramkę z listą takich wierszy i polem wyboru **„Pomiń …”** przy każdym.
         Domyślnie pominięte są wiersze zapisane **mniej niż 24 godziny temu** albo z **tej samej
         faktury**; starsze są tylko oznaczone. Przyciski: **„Pomiń wszystkie podejrzane”** i
         **„Zapisz wszystkie”**. Odznacz pole tylko wtedy, gdy na pewno przyjechała **druga**
         taka sama dostawa.
       - Raport po zapisie rozróżnia: **„Zapisano i sprawdzono”**, **„Pominięte jako już
         zapisane”** (z powodem: partia już zapisana albo „wygląda na już zapisane”) oraz
         **„Pominięte jako duplikat”** (nowy produkt, który już istnieje w Glofoxie).

> **Zgubiłeś plik aktualizacji?** W zakładce **Dostawy**, w **Historii dostaw**, jest **jeden
> przycisk na każdy zapis**: **„Pobierz plik aktualizacji dla faktury X (wpis #n), zapis z
> <data>”** (przy pierwszym zapisie faktury bez „wpis #n”; drugi zapis tej samej treści ma
> „wpis #2”). Plik jest zawsze **identyczny z oryginałem** (to samo `batchId`), więc bookmarklet
> nie zapisze go drugi raz bez pytania. **Cofnięte dostawy są odjęte** od pliku, a w pełni
> cofnięty zapis **nie ma przycisku**. W tabeli historii cofnięta dostawa ma napis
> **„cofnięta”**. Plik nie zawiera nowych produktów. **Dostawy zapisane przed wprowadzeniem
> tej funkcji nie mają przycisku** — dla nich trzeba mieć oryginalny plik.

> **Pomyłka w panelu?** W historii dostaw kliknij **„cofnij”** — dopisze korektę (−ilość)
> i poprawi rozbieżność księgową. Nic nie znika z ewidencji (ślad audytu zostaje); korekty
> widać w sekcji **„Korekty”** pod historią. **Cofnięcie nie zmienia Glofoxa** — jeśli
> stany już tam wpisałeś, popraw je w Glofoxie ręcznie.

> **Pojedyncza pozycja bez faktury** (np. dowóz od znajomego): w tej samej zakładce
> **Dostawy** wyszukaj produkt, wpisz ilość, datę i notatkę → **Dodaj dostawę**. Taką
> dostawę wpisz do Glofoxa ręcznie.

#### Nowe produkty (pozycje „nowy produkt”)

Towar, którego nie ma w katalogu, możesz założyć w Glofoxie **od razu z tej samej
faktury**:

1. W wierszu kliknij **nowy** (albo zostaw status „nowy produkt”). Pod wierszem pojawi
   się formularz: **nazwa** (zwykle `EAN NAZWA`, jeśli faktura ma EAN), **cena sprzedaży**
   i **VAT** (5 / 8 / 23 %). Cenę wpisujesz sam — faktura zawiera cenę zakupu, nie
   sprzedaży. Stan początkowy to ilość z faktury.
2. Jeśli panel znajdzie w katalogu podobną nazwę lub ten sam EAN, ostrzeże o możliwym
   **duplikacie** — zaznacz „to na pewno nowy produkt” dopiero, gdy sprawdziłeś.
3. Wiersz jest „gotowy do założenia”, gdy ma cenę i VAT. **Zapisz dostawę** wstawia go do
   pliku aktualizacji (w panelu „Nowe produkty (zostaną założone w Glofoxie)”).
4. Bookmarklet **„Glofox ← stany”** założy produkt w Glofoxie: skopiuje sąsiedni produkt
   z tej samej kategorii, ustawi stan i cenę, **potem osobnym zapytaniem ustawi VAT** i na
   końcu **sprawdzi, że VAT się zapisał**. Zwykły zapis produktu ignoruje podatek —
   dlatego bez tego kroku produkt miałby „brak VAT”. Jeśli produkt już istnieje w Glofoxie
   (ten sam EAN albo nazwa), bookmarklet go **pominie**.
5. Nowy produkt **nie trafia do ewidencji dostaw w panelu od razu** — nie ma go jeszcze
   w katalogu. Po założeniu pobierz **świeży snapshot**; stan wejdzie zwykłą drogą.
6. Na koniec zajrzyj do raportu **Audyt VAT** — nowy produkt nie może być na liście
   „Produkty bez VAT”.

### Podgląd sprzedaży (opcjonalnie)
- Zakładka **Sprzedaż**: ile sztuk i za ile zeszło per produkt oraz **per sprzedawca**
  (`sold_by`). Pamiętaj: to kontekst (rotacja, kto stał na kasie), **nie dowód manka** —
  darmowe rozdawanie nie tworzy linii sprzedaży.

### Raporty kontrolne (zakładka Raport)

Dwa raporty **tylko do odczytu** — niczego nie zmieniają w Glofoxie, wskazują, co warto
przejrzeć ręcznie. Liczą się ze **snapshotu**, więc przed ich użyciem pobierz świeży
(część B — pamiętaj, że teraz trwa dłużej, bo zbiera też VAT).

**Katalog — kontrola** (zakładka **Raport**, sekcja pod podsumowaniem):
- **Duplikaty** — ten sam EAN albo ta sama nazwa w dwóch produktach (np. „Craze Shot
  Lemon-Grape” raz z `[k]`, raz bez). Znaczek *błąd* = prawie na pewno pomyłka,
  *informacja* = do obejrzenia.
- **Konwencje nazw** — produkty nazwane inaczej niż reszta (np. EAN na początku zamiast
  na końcu).
- **Podejrzane** — nazwy wyglądające na literówkę albo pozostałość.
- Pusty raport = „Brak uwag — katalog wygląda spójnie.”

**Audyt VAT** (dalej w zakładce **Raport**):
- **Rozkład stawek** — ile produktów ma VAT 5 / 8 / 23 %.
- **Produkty bez VAT** — każdy taki produkt to błąd (zwykle świeżo założony i bez
  ustawionej stawki). **Kaucje** nie mają VAT celowo i są pomijane (pod listą widać
  „Wyjątki bez VAT (kaucje)”).
- **„brak danych o VAT: N”** — snapshot jest za stary albo zapytanie o VAT dla tych
  produktów się nie udało. Pobierz świeży snapshot.

---

---

## CZĘŚĆ E. Przeprowadzenie spisu (wykrycie manka)

Najlepiej **przy zamkniętym sklepie** (sprzedaż w trakcie liczenia zaburza wynik).

1. Pobierz **świeży snapshot** (część B) i **zaimportuj** go („Importuj snapshot…").
   Plik danych masz podłączony cały czas — historia wraca sama.
2. Zakładka **Audyt (spis)**.
3. Wybierz **najnowszy snapshot** i ustaw **próg tolerancji** (np. 0 = każde manko liczy się;
   2 = drobne pomyłki liczenia ignorujemy). Jeśli okno sprzedaży snapshotu nie pokrywa
   przerwy — pojawi się **ostrzeżenie** (pobierz snapshot z większym zakresem dni).
4. **Licz ze skanerem (najszybciej):** ustaw kursor w polu **„Skanuj / szukaj"** (jest
   sfokusowane samo) i zeskanuj kod EAN z produktu:
   - skan ustawi fokus na polu spisu danego wariantu → wpisz policzoną liczbę → **Enter**
     (zatwierdza i wraca do skanowania),
   - albo włącz **„tryb +1"** — wtedy każdy skan dolicza 1 sztukę (dobre przy małych ilościach).
   Bez skanera: wpisz nazwę/EAN, Enter znajdzie wiersz; wpisuj ilości i przeskakuj Enterem.
   - Licznik **„policzono X / N"** pokazuje postęp; filtry **„tylko policzone"** /
     **„tylko oznaczone"** zawężają widok.
   - **Spis zapisuje się na bieżąco do pliku — F5 ani zamknięcie karty nic nie kasuje**,
     możesz przerwać i wrócić (wybierz ten sam snapshot).
5. Moduł na żywo liczy: **Manko** (stan Glofox − spis), **Wartość (zł)**, **Sprzedano
   (okno)**, **Rozbieżność księgowa**.
6. Gdy skończysz — **„Zapisz audyt do raportu"** (zamraża wynik jako dowód). Opcjonalnie
   **„Eksportuj CSV"** — czytelny plik do Excela dla szefa/księgowej.

---

## CZĘŚĆ E1. Szybki spis telefonem (iPhone)

Liczysz z telefonem w ręce: skan kodu aparatem → nazwa i stan w Glofoxie → wpisujesz,
ile stoi → **Kolejny** → następny produkt.

**Raz na telefonie**
1. Otwórz w Safari `https://arielkuzminski.github.io/glofox-inwentaryzacja/#szybki-spis`.
2. Udostępnij → **Do ekranu początkowego**. Od teraz to ikona „Spis”.
3. Ustawienia → Safari → Aparat → **Zezwalaj**, żeby nie pytało o aparat przy każdym wejściu.

**Każdy spis — z laptopem (zalecane, bez plików)**
1. Na laptopie: pobierz i zaimportuj snapshot (CZĘŚĆ B), potem **📱 Połącz telefon** — pojawi się kod QR.
2. Na iPhonie: **Aparat** → skieruj na kod → stuknij w link (albo w szybkim spisie
   „🔗 Połącz z laptopem”). Telefon dostaje katalog i stany, na górze widać „🟢 Laptop połączony”.
3. Liczysz jak niżej. Każde „Kolejny” trafia od razu do zakładki *Spis* na laptopie
   (na laptopie: „odebrano N wpisów · ostatni: …”). Pliku na koniec nie trzeba.
4. Gdy połączenie padnie („🟠 Brak połączenia — N wpisów czeka”), liczysz dalej — telefon dośle
   wpisy sam, kiedy laptop wróci. Laptop nie może zasnąć ani mieć zamkniętej karty.
5. Po spisie: na laptopie zakładka *Spis* → „Aktualizuj stan Glofox” (CZĘŚĆ E). Sesję kończy
   **Zakończ sesję** na laptopie.

Laptop jest jedyną bazą — telefon sparowany to tylko skaner i wpisywanie.

**Każdy spis — sam telefon z plikiem (awaryjnie)**
1. Na komputerze pobierz snapshot (CZĘŚĆ B) i prześlij plik na telefon (AirDrop, mail).
2. Na telefonie: **Wgraj snapshot** → wskaż plik.
3. **Skanuj**. Ten sam produkt w drugim miejscu (półka + magazynek) skanujesz jeszcze raz —
   liczby się **sumują**, ekran pokazuje „Już policzone 6 → 10”.
4. Pomyłka w liczbie: **Popraw** przy komunikacie po zapisie (zastępuje ostatnią liczbę).
   Zły produkt przed zapisem: **Anuluj**.
5. Kod nieczytelny albo produkt bez kodu: wpisz kod lub kawałek nazwy w pole pod aparatem.
6. Kod spoza Glofoxa: ekran „Nie ma w Glofoxie” — policz i tak, trafi na osobną listę.
7. Na koniec **Koniec skanowania → Zakończ i wyślij plik** i prześlij plik na komputer.

**Na komputerze**: „Importuj snapshot z bookmarkletu” → plik z telefonu (scala się, nic nie
kasuje) → zakładka *Spis* → „Aktualizuj stan Glofox” jak w CZĘŚCI E. Nieznane kody są na dole
zakładki *Spis*.

> Safari kasuje dane strony po ok. 7 dniach bez wizyty — wysyłaj plik od razu po spisie.

## CZĘŚĆ E2. Krótkie daty ważności

Sieć wymaga kolumn „Krótka data ważności” i „Ilość sztuk z krótką datą”. Wpisujesz je
w osobnej zakładce — **spis zostaje czysty**, żeby skanowanie szło szybko.

1. Zakładka **Daty ważności** → wyszukaj produkt → **Wybierz**.
2. Wpisz **datę z opakowania** i **ilość sztuk**, opcjonalnie uwagę (np. „przecena −30%”)
   → **Dodaj partię**.
3. Lista pokazuje status: **przeterminowane** / **krótka data** (w progu z Ustawień) / **ok**.
4. Gdy towar zejdzie albo go wycofasz — kliknij **„wycofano"**. Partia znika z listy,
   ale ślad zostaje w pliku danych.

> Do eksportu dla sieci trafia **najbliższa data** i **suma sztuk** w progu — dokładnie
> jak w kolumnach F i G wzoru.

---

## CZĘŚĆ E3. Zamówienia (ile domówić)

Zakładka **Zamówienia** odpowiada na krok 4 instrukcji sieci („porównaj z poprzednim
tygodniem i oceń, czy złożyć zamówienie”).

- **Stan bieżący** = spis z natury, a gdy pozycji nie policzono — stan z Glofoxa
  (oznaczone dopiskiem; przy ubytkach Glofox zawyża).
- **Zużycie / tydz.** = sprzedaż z okna między dwoma ostatnimi snapshotami przeliczona
  na 7 dni. Przy pierwszym spisie jeszcze go nie ma — pojawi się po następnym.
- **Minimum** wpisujesz raz na produkt. Szybciej: **„min = zużycie tyg. (wszystkie)"**
  ustawi minima na poziomie tygodniowej rotacji; potem korygujesz ręcznie.
- **Do zamówienia** = minimum − stan bieżący. **Pokrycie < 1 tygodnia** (na czerwono)
  znaczy, że towar skończy się przed następną niedzielą.
- **Eksportuj zamówienie (CSV)** — lista tylko z pozycjami do domówienia.

---

## CZĘŚĆ E4. Oddanie wyników do sieci

W zakładce **Spis (audyt)** (albo później w **Raporcie**, przy zapisanym audycie):

- **„Wzór sieci (XLSX)"** — gotowy plik w układzie „WZÓR INWENTARYZACJA”: nazwa klubu
  i data w nagłówku, kolumny A–H, formuła w kolumnie „Różnica”. Otwierasz w Excelu
  i wysyłasz.
- **„Wzór sieci (CSV)"** — gdy sieć każe wklejać do arkusza online.
- Checkbox **„także pozycje bez stanu"** dokłada resztę katalogu (domyślnie eksport
  pomija pozycje, które mają stan 0 i nie były liczone).

> **Uwaga na znak!** W naszym panelu **manko dodatnie = brakuje na półce**.
> W pliku sieci jest odwrotnie: **„Różnica” ujemna = brakuje**. Eksport przelicza to
> automatycznie — nie poprawiaj ręcznie.

---

## CZĘŚĆ E5. Kopie zapasowe i drugi komputer

**Kopie robią się same.** Przy pierwszym zapisie danego dnia panel odkłada
`backups/inwentaryzacja-RRRR-MM-DD.json` i trzyma **8 ostatnich**. Przycisk
**„Zrób kopię teraz"** wymusza kopię poza kolejnością (nadpisuje dzisiejszą).

**Chcesz wrócić do stanu sprzed tygodnia?** Kliknij **„Importuj"**, wskaż plik
z `backups/` — panel **scali** go z bieżącym stanem (nic nie przepadnie).

**Praca na dwóch komputerach (np. recepcja + biuro):**
1. Na komputerze A: **„Eksportuj kopię (JSON)"** albo po prostu skopiuj
   `inwentaryzacja.json` z folderu danych (pendrive, OneDrive, mail).
2. Na komputerze B: **„Importuj"** i wskaż ten plik.
3. Panel pokaże, co doszło: *„Scalono plik z 2026-08-30: +280 zdarzeń, +1 audytów,
   +3 partie"*. Praca z obu komputerów jest razem — nic się nie nadpisuje.
4. Ten sam plik możesz zaimportować drugi raz; wyjdzie **+0 zdarzeń**.

> Jedyny wyjątek: partia z krótką datą **wycofana** na jednym komputerze zostaje
> wycofana po scaleniu (import starszego pliku nie „wskrzesi” zdjętego towaru).

---

## CZĘŚĆ F. Następny raz

1. Otwórz link do panelu. Jeśli badge pokazuje **„Wznów zapis do folderu"** —
   kliknij go (przeglądarka prosi o zgodę). Dane wczytają się z folderu same.
2. Dalej normalnie: pobierz snapshot (B), dostawy (D), spis (E), daty ważności (E2),
   zamówienia (E3), plik dla sieci (E4). Nic nie eksportujesz „na zapas” — wszystko
   zapisuje się na bieżąco do pliku danych.

> Tylko w przeglądarce bez auto-zapisu (np. Firefox): wracasz przyciskiem **„Importuj"**
> do ostatniego raportu i na końcu **„Eksportuj kopię (JSON)"**, jak w starym trybie.

---

## Jak czytać wyniki

| Sygnał | Co znaczy | Co robić |
|--------|-----------|----------|
| **Manko dodatnie** ⚠ | Na półce jest mniej niż mówi Glofox | Realny ubytek: kradzież / rozdawanie / stłuczka / błąd liczenia |
| Manko ujemne | Na półce jest więcej niż w Glofox | Niewbita sprzedaż, niewprowadzona dostawa, pomyłka w liczeniu |
| **Rozbieżność księgowa ≠ 0** | Stan Glofox ruszył inaczej niż (poprz. + dostawy − sprzedaż) | Błąd ewidencji w samym Glofox (ręczna korekta stanu, write-off) |
| **Powtarzające się manko** ⚠⚠ | Ten sam produkt znika dwa spisy z rzędu (Raport) | Najmocniejszy sygnał: pomyłka w liczeniu się nie powtarza. Sprawdź, kto stał na kasie (Sprzedaż) |
| Pokrycie < 1 tyg. (Zamówienia) | Towar skończy się przed następną niedzielą | Domów przy najbliższym zamówieniu |
| Dużo „linii bez dopasowania" w Console | Nazwy sprzedaży nie pasują do katalogu | Sprawdź, czy nie zmieniono nazw produktów; zgłoś do dostrojenia |

---

## Najczęstsze problemy

- **401 / okienko o token** → token w localStorage był nieaktualny. Kliknij coś w menu
  Glofox (np. Members), żeby skrypt złapił świeży token z żywego ruchu. Jeśli dalej nie idzie
  — wyloguj się i zaloguj ponownie do Glofox.
- **Pusto po imporcie** → zaimportowano zły plik. Snapshot zaczyna się od `capturedAt`,
  raport od `generatedAt`. Panel sam rozpoznaje typ — sprawdź komunikat u góry.
- **Stary stan po odświeżeniu** → to kopia awaryjna z przeglądarki. „Wyczyść stan" zaczyna
  od zera (najpierw zrób kopię, jeśli chcesz go zachować!).
- **Spis na kilku stanowiskach** → licz, gdzie chcesz, a potem przenieś plik i zaimportuj —
  panel scala pracę z obu komputerów (część E5).
- **Nie widzę przycisku „Wybierz folder danych"** → jesteś w Firefoksie/Safari. Wejdź
  w Chrome lub Edge, albo pracuj na eksporcie/imporcie JSON.
- **„To jest faktura korygująca — import jej nie obsługuje”** → korekta (albo ujemne
  ilości na fakturze) nie może wejść jako dostawa. Popraw stany ręcznie w Glofoxie.
- **„Nieznany układ faktury”** → panel nie rozpoznał dostawcy (obsługuje Trec/Bodypak,
  WK DZIK, SFD, Coca-Cola HBC). Nie próbuje zgadywać. Wklej pozycje jako `EAN;nazwa;ilość` (jedna w linii,
  EAN może być pusty) i zaimportuj jak zwykłą fakturę. Nowy układ można dodać — wyślij
  fakturę razem z oczekiwanymi sumami.
- **„Nierozpoznany wiersz” / suma pozycji ≠ suma faktury** → parser nie odczytał części
  pozycji. Nie zapisuj dostawy na ślepo: porównaj tabelę z fakturą, brakującą pozycję
  dopisz przez CSV albo dostawą ręczną.
- **Pozycja „do potwierdzenia” zamiast „dopasowano”** → nazwa na fakturze różni się od
  nazwy w Glofoxie. Sprawdź podpowiedź i kliknij **potwierdź** albo wybierz właściwy
  produkt z listy.
- **W panelu aktualizacji „Pominięto: … (produktu nie ma w katalogu (snapshot))”** →
  snapshot jest starszy niż produkt. Pobierz świeży snapshot, zaimportuj go i dopiero wtedy
  zapisuj stany. Dostawa dla pominiętej pozycji nie pójdzie do Glofoxa.
- **Bookmarklet pyta „ta partia była już w całości zapisana”** → ten plik już wpisałeś.
  Kliknij **OK (przerwij)**. Anuluj tylko wtedy, gdy pierwszy zapis naprawdę nie przeszedł.
- **Bookmarklet pokazuje „Wiersze już zapisane wcześniej (pominę…)”** → poprzedni zapis tego
  pliku został przerwany w połowie. To normalne: zapisze się tylko to, czego brakowało.
- **Bookmarklet pokazuje żółtą ramkę „Wygląda na już zapisane”** → ten sam produkt z tą samą
  ilością był zapisany niedawno z innej partii (np. tę samą fakturę wpisałeś w panelu drugi
  raz). Zaznaczone wiersze zostaną pominięte. Odznacz je tylko wtedy, gdy to naprawdę druga,
  osobna dostawa.
- **Nie ma przycisku „potwierdź” przy wierszu** → remis wariantów: wybierz właściwy wariant
  z listy rozwijanej w wierszu.
- **W Historii dostaw brak przycisku pliku dla starej dostawy** → została zapisana przed
  wprowadzeniem tej funkcji albo cała została cofnięta. Użyj oryginalnego pliku.
- **Panel: „Zapisz dostawę” jest szary** → sprawdź: (a) data przyjęcia jest poprawna,
  (b) są wiersze „dopasowano” albo nowe produkty z ceną i VAT, (c) nie ma niezaznaczonego
  „rozumiem, zapisz mimo to” (ostrzeżenia parsera) ani „tak, wpisz drugi raz” (faktura
  już wpisana).
- **Bookmarklet pisze „stan zmienił się od snapshotu”** (⚠ przy pozycji) → ktoś sprzedał
  towar po pobraniu snapshotu. Dla dostaw to nic złego — dostawa dodaje się do stanu na
  żywo. Dla zapisu ze spisu sprawdź kolumnę „Było”.
- **Snapshot trwa i trwa** → zbiera teraz VAT każdego produktu (około minuty). Poczekaj na
  licznik „VAT: N/M”, nie odświeżaj karty.
- **W raporcie „Audyt VAT” dużo „brak danych o VAT”** → snapshot jest sprzed zmiany albo
  stary. Pobierz nowy.
