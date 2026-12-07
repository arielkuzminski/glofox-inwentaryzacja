# ADR 0002 — Synchronizacja laptop ↔ telefon przez WebRTC (PeerJS)

- Status: przyjęty (2026-12-07)

## Kontekst
Po ADR 0001 snapshot trzeba było przenieść na telefon plikiem, a spis z powrotem plikiem na
laptopa. Ariel chce „magicznego” połączenia: laptop pokazuje kod QR, telefon go skanuje i od tej
chwili oba urządzenia synchronizują się na żywo. Moduł to statyczna strona na GitHub Pages, bez
backendu — a przeglądarka nie potrafi sama nasłuchiwać połączeń.

## Decyzja
WebRTC data channel przez bibliotekę **PeerJS** (`peerjs@1.5.5`) i jej publiczny broker
`0.peerjs.com`. Broker tylko kojarzy urządzenia; dane płyną bezpośrednio między nimi
(szyfrowane DTLS), a gdy sieci się nie widzą — przez TURN PeerJS (`eu-0/us-0.turn.peerjs.com`,
domyślna konfiguracja biblioteki). Kod: `src/sync/peerLink.ts`.

## Rozważone opcje
| Opcja | Werdykt |
|---|---|
| Bluetooth (Web Bluetooth) | **Niemożliwe**: Safari na iOS nie wspiera, WebKit oznaczył jako WONTFIX. |
| Ta sama sieć lokalna bez pośrednika | Niemożliwe w przeglądarce — strona nie otworzy gniazda serwera. |
| Własny pośrednik na Vercelu (polling, szyfrowanie kluczem z QR) | Pewniejszy na LTE, ale to nowy serwer do utrzymania. Plan B. |
| Supabase Realtime | Odrzucone — projekt Supabase należy do kogoś innego (ReceptionHub). |
| Plik JSON (stan z ADR 0001) | Zostaje jako ścieżka awaryjna. |
| **PeerJS (WebRTC + publiczny broker)** | **Wybrane** — zero własnej infrastruktury, dane P2P. |

Wzorzec podpatrzony w PairDrop/Snapdrop (AirDrop w przeglądarce): serwer tylko do zestawienia
połączenia, dane bezpośrednio, kod QR jako parowanie.

## Konsekwencje
- **Zależność od darmowego brokera PeerJS.** Jeśli padnie — parowanie nie ruszy; zostaje plik.
- **Najpewniej w tym samym Wi-Fi.** Telefon na LTE potrzebuje TURN PeerJS, który bywał niedostępny.
- **Laptop musi mieć otwartą kartę i nie zasypiać.** Telefon trzyma niewysłane wpisy i dośle je
  po wznowieniu (ADR 0003).
- Broker widzi tylko losowe identyfikatory i adresy IP, nie widzi katalogu ani spisu.
- PeerJS i `qrcode` ładują się dynamicznie — kto nie paruje, nie pobiera ich.
