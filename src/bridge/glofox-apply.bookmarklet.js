/*
 * GLOFOX STOCK APPLY — zapis stanów ze spisu do Glofoxa (bookmarklet, odpalany NA app.glofox.com).
 *
 * Panel inwentaryzacji przygotowuje plik `glofox-aktualizacja-stanow-*.json` (było/będzie).
 * Ten skrypt: wczytuje plik → pobiera AKTUALNE stany z Glofoxa → pokazuje podsumowanie
 * „było (na żywo) / będzie / różnica" → po kliknięciu TAK zapisuje przez
 * POST /products/upsert (pełny obiekt produktu, zmieniony tylko `stock`) → kontrolny odczyt.
 *
 * Potwierdzone 2026-11-07: upsert przyjmuje płaski obiekt produktu z listview;
 * stan = presentations[].stock; brak pola w body = ryzyko wyczyszczenia, więc
 * ZAWSZE wysyłamy pełny obiekt. Auth jak w glofox-grab (token z żywego ruchu).
 */
(async function glofoxApply() {
  const LIST_URL = "https://app.glofox.com/products/listview/1/9999/null/1";
  const UPSERT_URL = "https://app.glofox.com/products/upsert";

  // --- 1. Plik aktualizacji ----------------------------------------------
  function pickFile() {
    return new Promise((resolve) => {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.accept = "application/json,.json";
      inp.style.display = "none";
      inp.addEventListener("change", () => resolve(inp.files && inp.files[0]));
      inp.addEventListener("cancel", () => resolve(null));
      document.body.appendChild(inp);
      inp.click();
    });
  }
  let plan;
  try {
    const file = await pickFile();
    if (!file) return;
    plan = JSON.parse(await file.text());
  } catch (e) {
    alert("glofox-apply: nie da się odczytać pliku (" + (e && e.message ? e.message : e) + ").");
    return;
  }
  if (
    !plan ||
    plan.kind !== "glofox-stock-update" ||
    (plan.schemaVersion !== 1 && plan.schemaVersion !== 2) ||
    !Array.isArray(plan.items)
  ) {
    alert("glofox-apply: to nie jest plik aktualizacji stanów z panelu (glofox-aktualizacja-stanow-*.json).");
    return;
  }

  // --- Ochrona przed podwójnym zapisem (dostawy, schemaVersion 2) --------
  // Dostawa to PRZYROST — wczytanie tego samego pliku drugi raz podwoiłoby stany.
  // W localStorage app.glofox.com (per przeglądarka) pamiętamy:
  //   BATCH_KEY — partie ZAKOŃCZONE (wszystko zapisane i sprawdzone),
  //   WIP_KEY   — partie W TOKU (zapamiętane PRZED pierwszym upsertem; zostają, gdy cokolwiek padło),
  //   ROWS_KEY  — klucze zapisanych wierszy "batchId::productId::presentationId[#n]".
  // Ponowne wczytanie pliku pomija już zapisane wiersze i dopisuje tylko brakujące.
  const BATCH_KEY = "glofox-apply-batches";
  const WIP_KEY = "glofox-apply-wip";
  const ROWS_KEY = "glofox-apply-rows";
  function readList(key) {
    try {
      const a = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(a) ? a : [];
    } catch (e) {
      return [];
    }
  }
  function addToList(key, v, max) {
    try {
      const a = readList(key);
      if (a.indexOf(v) < 0) a.push(v);
      localStorage.setItem(key, JSON.stringify(a.slice(-max)));
    } catch (e) {
      /* brak localStorage — trudno, zostaje ostrzeżenie w oknie */
    }
  }
  function removeFromList(key, v) {
    try {
      localStorage.setItem(key, JSON.stringify(readList(key).filter((x) => x !== v)));
    } catch (e) {
      /* noop */
    }
  }
  // LOG zapisanych wierszy (dostawy): ostrzeżenie „wygląda na już zapisane”, gdy plik z INNYM batchId
  // niesie ten sam produkt + wariant + deltę (np. faktura zaimportowana ponownie z innym zestawem wierszy).
  // TTL 7 dni, max 500 wpisów. Wpisy starsze niż SOFT_AGE_MS są tylko oznaczane (bez domyślnego pominięcia).
  const LOG_KEY = "glofox-apply-log";
  const LOG_TTL_MS = 7 * 24 * 3600 * 1000;
  const LOG_MAX = 500;
  const SOFT_AGE_MS = 24 * 3600 * 1000;
  function readLog() {
    const now = Date.now();
    return readList(LOG_KEY).filter((e) => e && typeof e.at === "number" && now - e.at <= LOG_TTL_MS);
  }
  function appendLog(e) {
    try {
      const a = readLog();
      a.push(e);
      localStorage.setItem(LOG_KEY, JSON.stringify(a.slice(-LOG_MAX)));
    } catch (err) {
      /* brak localStorage — tylko ostrzeżenie przepadnie */
    }
  }
  function ago(ms) {
    const min = Math.floor(ms / 60000);
    if (min < 1) return "przed chwilą";
    if (min < 60) return min + " min temu";
    const h = Math.floor(ms / 3600000);
    if (h < 48) return h + " h temu";
    return Math.floor(h / 24) + " dni temu";
  }
  const normS = (v) => (typeof v === "string" ? v.trim().toLowerCase() : "");
  const batchDone = (id) => !!id && readList(BATCH_KEY).indexOf(id) >= 0;
  let includeSaved = false; // „zapisz mimo to całość” (świadomy wybór)
  if (plan.batchId && batchDone(plan.batchId)) {
    // OK = przerwij (bezpieczniej), Anuluj = zapisz mimo to.
    if (
      confirm(
        "glofox-apply: ta partia (" + plan.batchId + ") była już w całości zapisana w tej przeglądarce.\n" +
          "Zapis drugi raz DOŁOŻY dostawę jeszcze raz (stany urosną dwukrotnie).\n\n" +
          "OK = przerwij (zalecane), Anuluj = zapisz mimo to.",
      )
    ) {
      return;
    }
    includeSaved = true;
  }

  // <<NORM-COPY
  // KOPIA logiki z src/model/match.ts (parse / normalizeForMatch / extractEan) i stripEan
  // z src/storage/franchise.ts — bookmarklet nie importuje modułów. Zgodność normalizeForMatch
  // pilnuje test w applyBookmarklet.test.ts; zmieniasz tu → zmień tam (i odwrotnie).
  function stripEan(name) {
    return name.replace(/(^|\s)\d{8,14}(?=\s|$)/g, "$1").replace(/\s{2,}/g, " ").trim();
  }
  function extractEan(name) {
    const m = /(^|\s)(\d{8,14})(?=\s|$)/.exec(name);
    return m ? m[2] : null;
  }
  function foldDiacritics(s) {
    return s.replace(/ł/g, "l").replace(/Ł/g, "L").normalize("NFD").replace(/\p{M}/gu, "");
  }
  const K_RE = /[[(]\s*k\s*[\])]/i;
  const SIZE_RE = /(\d+(?:[.,]\d+)?)\s*(ml|kg|mg|g|l|szt|caps|cap|tabs|tab|iu)(?![a-z0-9])/g;
  const NOISE = new Set(["jar", "szt"]);
  function parseName(name) {
    let s = foldDiacritics(stripEan(String(name || ""))).toLowerCase();
    const kaucja = K_RE.test(s);
    s = s.replace(new RegExp(K_RE.source, "gi"), " ");
    const sizes = new Map();
    s = s.replace(SIZE_RE, (_m, num, unit) => {
      const u = unit === "caps" ? "cap" : unit === "tabs" ? "tab" : unit;
      sizes.set(u, num.replace(",", ".").replace(/^0+(?=\d)/, ""));
      return " ";
    });
    const tokens = s.split(/[^a-z0-9]+/).filter((t) => t && !NOISE.has(t));
    return { tokens, sizes, kaucja };
  }
  function normalizeForMatch(name) {
    return parseName(name).tokens.join(" ");
  }
  // NORM-COPY>>

  // Klucz duplikatu: te same słowa (kolejność bez znaczenia), gramatury i znacznik kaucji.
  // „X” i „X [k]” to RÓŻNE produkty (kaucja) — NIE są duplikatem; „80 ml” ≠ „100 ml”.
  function dupKey(name) {
    const p = parseName(name);
    if (!p.tokens.length) return "";
    const sizes = [...p.sizes].map(([u, n]) => u + n).sort().join(",");
    return (p.kaucja ? "k" : "-") + "|" + sizes + "|" + p.tokens.slice().sort().join(" ");
  }
  // Kategorie produktu to ZBIÓR id w polu `categories` (tablica; `_categories` to rozwinięte obiekty).
  const catSet = (v) => (Array.isArray(v) ? v.map(String).sort() : []);
  const catKey = (p) => JSON.stringify(catSet(p.categories));

  // --- Auth: token z ŻYWEGO ruchu Glofox -------------------------------
  // Glofox trzyma świeży token w pamięci (refresh flow); localStorage bywa
  // NIEAKTUALNY → wcześniejsze skanowanie storage dawało 401. Łapiemy token
  // z requestów, które Glofox wysyła sam (patch fetch + XHR), a storage to fallback.
  const auth = { token: "", branchId: "" };

  function jwtPayload(token) {
    const p = String(token || "").split(".");
    if (p.length < 2) return null;
    try {
      const b64 = p[1].replace(/-/g, "+").replace(/_/g, "/");
      const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
      return JSON.parse(atob(padded));
    } catch {
      return null;
    }
  }
  function pickJwt(raw) {
    const s = String(raw || "");
    const m =
      s.match(/Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)/i) ||
      s.match(/\b([\w-]+\.[\w-]+\.[\w-]+)\b/);
    return m && m[1] ? m[1] : "";
  }
  function isExpired(token) {
    const p = jwtPayload(token);
    if (!p || !p.exp) return false; // brak exp → nie odrzucamy
    return Date.now() / 1000 >= p.exp - 30; // 30 s zapasu
  }
  function setToken(raw) {
    const t = pickJwt(raw);
    if (!t || isExpired(t)) return false;
    const p = jwtPayload(t);
    const b = p && p.user ? p.user.branch_id : "";
    if (!b) return false;
    auth.token = t;
    auth.branchId = String(b);
    return true;
  }
  function readHeaders(h) {
    try {
      if (!h) return;
      if (h instanceof Headers) return void setToken(h.get("authorization"));
      if (Array.isArray(h))
        return void h.forEach((pair) => {
          if (String(pair[0]).toLowerCase() === "authorization") setToken(pair[1]);
        });
      if (typeof h === "object")
        Object.keys(h).forEach((k) => {
          if (k.toLowerCase() === "authorization") setToken(h[k]);
        });
    } catch {
      /* noop */
    }
  }
  // Patch: łap Authorization z requestów Glofox (axios używa XHR → setRequestHeader).
  const _fetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      readHeaders(init && init.headers);
      if (input && input.headers) readHeaders(input.headers);
    } catch {
      /* noop */
    }
    return _fetch.apply(this, arguments);
  };
  const _setHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    if (String(k).toLowerCase() === "authorization") setToken(v);
    return _setHeader.apply(this, arguments);
  };

  function scanStorage() {
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i += 1) {
        const val = store.getItem(store.key(i));
        if (!val) continue;
        if (setToken(val)) return true;
        try {
          const o = JSON.parse(val);
          if (setToken(o.token || o.accessToken || o.access_token || o.id_token))
            return true;
        } catch {
          /* not json */
        }
      }
    }
    return false;
  }
  function waitForToken(ms) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (auth.token || Date.now() - t0 > ms) {
          clearInterval(iv);
          resolve(!!auth.token);
        }
      }, 250);
    });
  }

  // Najpierw spróbuj niewygasłego tokenu ze storage (szybka ścieżka).
  scanStorage();

  async function ensureToken() {
    if (auth.token) return;
    alert(
      "glofox-apply: potrzebuję świeżego tokenu. Kliknij dowolną pozycję w menu " +
        "Glofox (np. Members / Reports) — złapię token i ruszę dalej (do 25 s).",
    );
    if (!(await waitForToken(25000))) {
      throw new Error(
        "Brak tokenu. Upewnij się, że jesteś zalogowany, kliknij coś w Glofox i spróbuj ponownie.",
      );
    }
  }

  // Jedno miejsce na żądania do Glofoxa: nagłówki + ponowienie po 401 (token padł →
  // czekamy na świeży z żywego ruchu). raw=true: odpowiedź może mieć PUSTE ciało
  // (assigned-taxes) — res.json() by wybuchło, więc czytamy tekst (pusty/nie-JSON → null).
  async function request(method, url, body, raw) {
    const isPost = method === "POST";
    const call = () =>
      fetch(url, {
        ...(isPost ? { method } : {}),
        credentials: "include",
        headers: {
          Authorization: `Bearer ${auth.token}`,
          "x-glofox-branch-id": auth.branchId,
          "x-glofox-source": "dashboard",
          Accept: "application/json, text/plain, */*",
          ...(isPost ? { "Content-Type": "application/json;charset=UTF-8" } : {}),
        },
        ...(isPost ? { body: JSON.stringify(body) } : {}),
      });
    await ensureToken();
    let res = await call();
    if (res.status === 401) {
      auth.token = "";
      await ensureToken();
      res = await call();
    }
    if (!res.ok) throw new Error(`${isPost ? "" : url + " → "}HTTP ${res.status}`);
    if (!raw) return res.json();
    const txt = await res.text();
    try {
      return txt ? JSON.parse(txt) : null;
    } catch (e) {
      return null;
    }
  }
  const getJson = (url) => request("GET", url);
  const postJson = (url, body) => request("POST", url, body);
  const postRaw = (url, body) => request("POST", url, body, true);

  // --- 2. Stany NA ŻYWO ---------------------------------------------------
  function indexLive(raw) {
    const arr = Array.isArray(raw) ? raw : raw?.data ?? raw?.products ?? [];
    const m = new Map();
    for (const item of arr) {
      const p = item.Product || item;
      if (p && p._id && Array.isArray(p.presentations)) m.set(p._id, p);
    }
    return m;
  }
  function findPres(p, presentationId) {
    return p.presentations.find((x) => String(x.id ?? x._id) === String(presentationId));
  }

  let live;
  try {
    await ensureToken();
    if (plan.branchId && String(plan.branchId) !== auth.branchId) {
      alert(
        "glofox-apply: plik jest z innego klubu (branch " + plan.branchId +
          "), a jesteś zalogowany w " + auth.branchId + ". Przerywam.",
      );
      return;
    }
    live = indexLive(await getJson(LIST_URL));
  } catch (e) {
    alert("glofox-apply: " + (e && e.message ? e.message : e));
    return;
  }

  // --- Wiersze: walidacja + klucze idempotencji ----------------------------
  const VIEW_URL = "https://app.glofox.com/products/view/";
  const rows = [];
  const missing = [];
  const invalid = [];
  const occ = new Map();
  const savedKeys = new Set(readList(ROWS_KEY));
  const signed = (n) => (n > 0 ? "+" + n : String(n));
  for (const it of plan.items) {
    const isDelta = typeof it.delta === "number";
    let key = "";
    if (plan.batchId && isDelta) {
      const base = plan.batchId + "::" + it.productId + "::" + it.presentationId;
      const n = occ.get(base) || 0;
      occ.set(base, n + 1);
      key = n ? base + "#" + n : base; // ten sam wariant kilka razy w pliku = osobne klucze
    }
    const p = live.get(it.productId);
    const pres = p && findPres(p, it.presentationId);
    if (!pres) {
      missing.push(it);
      continue;
    }
    const now = Number(pres.stock ?? 0);
    let err = "";
    if (isDelta) {
      if (!Number.isInteger(it.delta)) err = "delta nie jest liczbą całkowitą (" + it.delta + ")";
      else if (it.delta < 0 && plan.schemaVersion === 2) err = "ujemna delta w dostawie (" + it.delta + ")";
      else if (now + it.delta < 0) err = "stan spadłby poniżej zera (" + now + " " + signed(it.delta) + ")";
    } else if (!Number.isInteger(it.will) || it.will < 0) {
      err = "spis musi być liczbą całkowitą ≥ 0 (" + it.will + ")";
    }
    if (err) {
      invalid.push(it.name + ": " + err);
      continue;
    }
    if (isDelta) {
      // Dostawa: przyrost do stanu NA ŻYWO (bez dryfu — nie zależy od snapshotu).
      rows.push({ it, key, now, delta: it.delta, will: now + it.delta, drift: false, isDelta: true });
    } else {
      rows.push({ it, key, now, delta: it.will - now, will: it.will, drift: now !== it.was, isDelta: false });
    }
  }
  const newProds = Array.isArray(plan.newProducts) ? plan.newProducts : [];
  // „Wygląda na już zapisane”: ten sam produkt+wariant+delta w logu z INNEJ partii. invoiceNo/supplier
  // z pliku czytamy defensywnie: gdy obie strony je mają i faktury się różnią, to nie ten sam zapis.
  const planInvoice = normS(plan.invoiceNo);
  const planSupplier = normS(plan.supplier);
  function findSuspect(r) {
    const now = Date.now();
    let best = null;
    for (const e of readLog()) {
      if (e.productId !== r.it.productId || String(e.presentationId) !== String(r.it.presentationId) || e.delta !== r.delta) continue;
      if (plan.batchId && e.batchId === plan.batchId) continue; // ta sama partia → idempotencja wierszy
      const ei = normS(e.invoiceNo);
      const es = normS(e.supplier);
      if (planInvoice && ei && planInvoice !== ei) continue; // inna faktura: ta sama ilość jest legalna
      if (planInvoice && ei && planSupplier && es && planSupplier !== es) continue; // ten sam numer, inny dostawca
      const strong = !!planInvoice && !!ei;
      const cand = { entry: e, age: now - e.at, strong };
      if (!best || (cand.strong && !best.strong) || (cand.strong === best.strong && cand.age < best.age)) best = cand;
    }
    return best;
  }
  for (const r of rows) {
    if (!r.isDelta || r.delta === 0) continue;
    const sus = findSuspect(r);
    if (sus) {
      r.suspect = sus;
      // młody wpis albo ta sama faktura → domyślnie pomiń; starszy (≥ 24 h) → tylko oznacz
      r.skipSuspect = sus.strong || sus.age < SOFT_AGE_MS;
    }
  }
  let skipSaved = !includeSaved;
  const isSaved = (r) => skipSaved && !!r.key && savedKeys.has(r.key);
  const changed = () => rows.filter((r) => r.delta !== 0);
  const writable = () => changed().filter((r) => !isSaved(r) && !r.skipSuspect);
  const suspectRows = () => changed().filter((r) => r.suspect && !isSaved(r));
  const alreadySaved = () => changed().filter(isSaved);
  const same = rows.length - changed().length;

  // --- 3. Podsumowanie + TAK ---------------------------------------------
  const css =
    "position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.55);" +
    "display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif;";
  const root = document.createElement("div");
  root.style.cssText = css;
  const box = document.createElement("div");
  box.style.cssText =
    "background:#fff;color:#111;border-radius:10px;padding:20px;width:min(860px,94vw);" +
    "max-height:88vh;display:flex;flex-direction:column;gap:12px;box-shadow:0 10px 40px rgba(0,0,0,.4)";
  root.appendChild(box);

  function el(tag, text, style) {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text; // textContent: nazwy z Glofoxa nigdy jako HTML
    if (style) e.style.cssText = style;
    return e;
  }
  const sign = signed;
  const close = () => root.remove();

  box.appendChild(el("h2", "Aktualizacja stanów w Glofox", "margin:0;font-size:18px"));
  const info = el("div", "", "color:#444");
  box.appendChild(info);
  const scroller = el("div", null, "overflow:auto;border:1px solid #ddd;border-radius:6px");
  box.appendChild(scroller);
  const foot = el("div", null, "display:flex;gap:8px;justify-content:flex-end;align-items:center");
  box.appendChild(foot);

  function btn(label, bg, onClick) {
    const b = el("button", label,
      "padding:8px 14px;border:0;border-radius:6px;cursor:pointer;font-weight:600;color:#fff;background:" + bg);
    b.addEventListener("click", onClick);
    return b;
  }

  function renderTable() {
    scroller.textContent = "";
    const t = el("table", null, "border-collapse:collapse;width:100%");
    const head = el("tr");
    for (const h of ["Produkt", "Było (Glofox teraz)", "Będzie", "Różnica", ""]) {
      head.appendChild(el("th", h, "text-align:left;padding:6px 8px;background:#f3f3f3;position:sticky;top:0"));
    }
    t.appendChild(head);
    for (const r of writable()) {
      const tr = el("tr");
      const td = (v, s) => tr.appendChild(el("td", v, "padding:5px 8px;border-top:1px solid #eee;" + (s || "")));
      td(r.it.name);
      td(String(r.now));
      td(String(r.will), "font-weight:600");
      td(sign(r.delta), "font-weight:700;color:" + (r.delta > 0 ? "#0a7a2f" : "#b00020"));
      td(r.drift ? "⚠ stan zmienił się od snapshotu (było " + r.it.was + ")" : "", "color:#a65d00;font-size:12px");
      t.appendChild(tr);
    }
    scroller.appendChild(t);
  }

  function renderInfo() {
    const w = writable();
    const drift = w.filter((r) => r.drift).length;
    info.textContent =
      w.length + " produktów do zmiany" +
      (newProds.length ? ", " + newProds.length + " NOWYCH produktów do założenia (z VAT)" : "") +
      (same ? ", " + same + " bez zmiany (spis = Glofox)" : "") +
      (missing.length ? ", " + missing.length + " nie ma w Glofoxie (pominę)" : "") +
      (drift ? ". ⚠ W " + drift + " pozycjach stan zmienił się od snapshotu (np. sprzedaż) — sprawdź kolumnę „Było”." : ".");
  }
  renderInfo();

  if (!plan.branchId) {
    box.insertBefore(
      el("div", "⚠ Plik nie zawiera branchId — nie mogę sprawdzić, czy to plik dla tego klubu. Upewnij się, że jesteś w dobrym klubie.",
        "font-size:12px;color:#a65d00"),
      scroller,
    );
  }
  if (invalid.length) {
    box.insertBefore(
      el("div", "Odrzucone (niepoprawne wartości w pliku, nie zapiszę): " + invalid.join("; "), "font-size:12px;color:#b00020"),
      scroller,
    );
  }
  if (missing.length) {
    box.insertBefore(
      el("div", "Pominięte (brak w Glofoxie): " + missing.map((m) => m.name + " → " + (typeof m.delta === "number" ? "+" + m.delta : m.will)).join("; "),
        "font-size:12px;color:#a65d00"),
      scroller,
    );
  }
  let savedNote = null;
  const overrideBtn = alreadySaved().length
    ? btn("Zapisz mimo to całość", "#a65d00", () => {
        skipSaved = false; // świadomy wybór: dołóż także wiersze, które już były zapisane
        if (savedNote) savedNote.remove();
        overrideBtn.remove();
        renderInfo();
        renderTable();
        refreshGo();
      })
    : null;
  if (overrideBtn) {
    savedNote = el("div", "Wiersze już zapisane wcześniej (pominę, żeby nie dołożyć drugi raz): " +
      alreadySaved().map((r) => r.it.name + " " + sign(r.delta)).join("; "), "font-size:12px;color:#0a5aa6");
    box.insertBefore(savedNote, scroller);
  }

  const suspects = suspectRows();
  if (suspects.length) {
    const sbox = el("div", null, "font-size:12px;color:#a65d00;border:1px solid #e6c27a;border-radius:6px;padding:8px");
    sbox.appendChild(el("div",
      "⚠ Wygląda na już zapisane: ten sam produkt i ilość zostały zapisane niedawno z innej partii. Zaznaczone wiersze pominę; odznacz, żeby zapisać mimo to.",
      "font-weight:600;margin-bottom:4px"));
    const boxes = [];
    const refreshAll = () => {
      renderInfo();
      renderTable();
      refreshGo();
    };
    for (const r of suspects) {
      const label = el("div", null, "display:block;margin:2px 0"); // div, nie <label>: bez podwójnego przełączenia
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !!r.skipSuspect;
      cb.setAttribute("aria-label", "Pomiń " + r.it.name);
      cb.addEventListener("change", () => {
        r.skipSuspect = cb.checked;
        refreshAll();
      });
      boxes.push([r, cb]);
      label.appendChild(cb);
      label.appendChild(document.createTextNode(
        " " + r.it.name + " " + sign(r.delta) + " — wygląda na już zapisane " + ago(r.suspect.age) +
          (r.suspect.strong ? " (ta sama faktura)" : "") + " (partia " + (r.suspect.entry.batchId || "?") + ")"));
      sbox.appendChild(label);
    }
    const setAll = (skip) => {
      for (const [r, cb] of boxes) {
        r.skipSuspect = skip;
        cb.checked = skip;
      }
      refreshAll();
    };
    const brow = el("div", null, "display:flex;gap:8px;margin-top:6px");
    brow.appendChild(btn("Pomiń wszystkie podejrzane", "#a65d00", () => setAll(true)));
    brow.appendChild(btn("Zapisz wszystkie", "#555", () => setAll(false)));
    sbox.appendChild(brow);
    box.insertBefore(sbox, scroller);
  }

  if (!writable().length && !newProds.length && !overrideBtn && !suspects.length) {
    scroller.appendChild(el("p",
      invalid.length ? "Nic do zapisania — wszystkie wiersze zostały odrzucone." : "Nic do zapisania — spis zgadza się ze stanem w Glofoxie.",
      "padding:12px;margin:0"));
    foot.appendChild(btn("Zamknij", "#555", close));
    document.body.appendChild(root);
    return;
  }
  renderTable();
  if (newProds.length) {
    box.insertBefore(
      el("div", "Nowe produkty: " + newProds.map((n) => n.name + " — " + n.price + " zł, stan " + n.stock + ", VAT " + n.vatRate + "%").join("; "),
        "font-size:12px;color:#0a5aa6"),
      scroller,
    );
  }

  const status = el("span", "", "margin-right:auto;color:#444");
  foot.appendChild(status);
  const cancel = btn("Anuluj", "#555", close);
  const goLabel = () => "TAK, zapisz (" + writable().length + " zmian" + (newProds.length ? ", " + newProds.length + " nowych" : "") + ")";
  const go = btn(goLabel(), "#0a7a2f", async () => {
    go.disabled = true;
    cancel.disabled = true;
    if (overrideBtn) overrideBtn.disabled = true;
    go.style.opacity = cancel.style.opacity = ".5";
    const toWrite = writable();
    const failed = [];
    const finalExpected = new Map();
    let done = 0;
    let newPhaseError = "";
    let controlError = "";
    const created = [];
    const skippedDup = []; // duplikat to osobna kategoria raportu — nie psuje statusu „zakończona”
    let bad = [];
    try {
      // Odczyt listy przed zapisem (tryb spisu: obiekt do wysyłki ma być najświeższy i pełny).
      const fresh = indexLive(await getJson(LIST_URL));
      // Partia „w toku” — zapamiętana ZANIM poleci pierwszy upsert: gdy cokolwiek padnie dalej,
      // ponowne wczytanie pliku nie podwoi już zapisanych wierszy.
      if (plan.batchId) addToList(WIP_KEY, plan.batchId, 200);
      for (const r of toWrite) {
        status.textContent = "Zapisuję " + (done + 1) + " / " + toWrite.length + "…";
        try {
          let p;
          if (r.isDelta) {
            // Dostawa: świeży odczyt TEGO produktu tuż przed jego zapisem (sprzedaż z kasy nie ginie).
            p = indexLive(await getJson(VIEW_URL + encodeURIComponent(r.it.productId))).get(r.it.productId);
          } else {
            p = fresh.get(r.it.productId);
          }
          const pres = p && findPres(p, r.it.presentationId);
          if (!pres) throw new Error("produkt zniknął z Glofoxa");
          const base = Number(pres.stock ?? 0);
          const next = r.isDelta ? base + r.delta : r.it.will;
          if (next < 0) throw new Error("stan spadłby poniżej zera (" + base + " " + sign(r.delta) + ")");
          pres.stock = next;
          r.expected = next;
          // Ten sam wariant bywa w pliku kilka razy: poprawny stan końcowy to OSTATNIA zapisana wartość.
          finalExpected.set(r.it.productId + "::" + r.it.presentationId, next);
          await postJson(UPSERT_URL, p);
          r.written = true;
          if (r.key) addToList(ROWS_KEY, r.key, 5000); // wiersz zapisany — retry go pominie
          if (r.isDelta) {
            appendLog({
              productId: r.it.productId,
              presentationId: String(r.it.presentationId),
              delta: r.delta,
              batchId: plan.batchId,
              at: Date.now(),
              invoiceNo: typeof plan.invoiceNo === "string" ? plan.invoiceNo : undefined,
              supplier: typeof plan.supplier === "string" ? plan.supplier : undefined,
            });
          }
        } catch (e) {
          failed.push(r.it.name + ": " + (e && e.message ? e.message : e));
        }
        done += 1;
      }

      // Nowe produkty: duplikat? → upsert bez _id (kopia sąsiada) → assigned-taxes → kontrola price-breakdown.
      // Własny try: błąd tej fazy NIE może zatrzeć informacji o już zapisanych deltach.
      if (newProds.length) {
        let live2 = null;
        let taxList = [];
        try {
          live2 = indexLive(await getJson(LIST_URL));
          const taxesRes = await getJson(`https://app.glofox.com/2.2/branches/${auth.branchId}/taxes`);
          taxList = (taxesRes && taxesRes.taxes) || [];
        } catch (e) {
          newPhaseError = "Nowe produkty: nie wykonano (" + (e && e.message ? e.message : e) + ")";
        }
        for (const np of live2 ? newProds : []) {
          status.textContent = "Zakładam: " + np.name + "…";
          try {
            const npEan = np.ean || extractEan(np.name);
            const npKey = dupKey(np.name);
            const dup = [...live2.values()].find(
              (p) => (npEan && extractEan(p.name || "") === npEan) || (npKey && dupKey(p.name) === npKey),
            );
            if (dup) {
              skippedDup.push(np.name + ": już istnieje w Glofoxie (" + dup.name + ") — pominięto jako duplikat");
              continue;
            }
            const matches = taxList.filter((t) => Number(t.rate) === Number(np.vatRate));
            if (!matches.length) throw new Error("brak stawki VAT " + np.vatRate + "% w Glofoxie");
            if (matches.length > 1) {
              throw new Error("niejednoznaczna stawka VAT " + np.vatRate + "% (" + matches.length + " pozycje w Glofoxie) — wskaż właściwą ręcznie");
            }
            const tax = matches[0];
            // Produkt wzorcowy: wskazany jawnie, albo — tylko gdy brak — produkt z TĄ SAMĄ MARKĄ
            // (całe pierwsze słowo, nie podciąg) i jedną wspólną kategorią. Bez zgadywania „pierwszego z listy”.
            let nb = null;
            if (np.neighborProductId) {
              nb = live2.get(np.neighborProductId);
              if (!nb) throw new Error("produkt wzorcowy " + np.neighborProductId + " nie istnieje w Glofoxie — wskaż neighborProductId");
            } else {
              const brand = parseName(np.name).tokens[0];
              let cands = brand ? [...live2.values()].filter((p) => parseName(p.name).tokens[0] === brand) : [];
              if (Array.isArray(np.categories)) cands = cands.filter((p) => catKey(p) === JSON.stringify(catSet(np.categories)));
              if (!cands.length) throw new Error("brak produktu wzorcowego — wskaż neighborProductId");
              if (new Set(cands.map(catKey)).size > 1) {
                throw new Error("niejednoznaczna kategoria produktów tej marki — wskaż neighborProductId");
              }
              nb = cands[0];
            }
            const obj = JSON.parse(JSON.stringify(nb));
            for (const k of ["_id", "created", "modified", "_expanded", "_categories"]) delete obj[k];
            obj.name = np.name;
            obj.description = np.name;
            // Z prezentacji sąsiada tylko dozwolone pola — bez barcode/sku/itp. sąsiada.
            const src0 = nb.presentations[0] || {};
            const pr = { id: Date.now(), name: src0.name != null ? src0.name : "" };
            if (src0.description !== undefined) pr.description = src0.description;
            pr.retail_price = np.price;
            pr.stock = np.stock;
            pr.wholesale_price = 0;
            pr._toggle = true;
            obj.presentations = [pr];
            const resp = await postJson(UPSERT_URL, obj);
            const newId = resp && resp.Product && resp.Product._id;
            if (!newId) throw new Error("Glofox nie zwrócił _id nowego produktu");
            live2.set(newId, Object.assign({}, obj, { _id: newId })); // kolejne wiersze pliku widzą go jako istniejący
            try {
              await postRaw(`https://app.glofox.com/2.2/branches/${auth.branchId}/taxes/products/${newId}/assigned-taxes`, {
                tax_ids: [tax.id],
              });
            } catch (e) {
              throw new Error("założony; assigned-taxes nie przeszło — ustaw VAT ręcznie dla " + np.name + " (" + (e && e.message ? e.message : e) + ")");
            }
            // Kontrola VAT: jedyny wiarygodny odczyt to price-breakdown (/products/view ma zawsze puste taxIds).
            let applied = null;
            try {
              const pb = await postRaw(`https://app.glofox.com/2.2/branches/${auth.branchId}/price-breakdown`, {
                products: [{ service_type: "products", service_id: newId, price: np.price, discount_ids: [], unit_price: np.price, quantity: 1 }],
              });
              applied = pb && pb.taxes && pb.taxes.products && pb.taxes.products[0] && pb.taxes.products[0].applied_taxes;
            } catch (e) {
              applied = null;
            }
            if (!applied || !applied.some((t) => Number(t.rate) === Number(np.vatRate))) {
              throw new Error("założony, kontrola VAT nie potwierdziła — VAT " + np.vatRate + "% NIE zapisał się (lub nie da się go odczytać), sprawdź ręcznie dla " + np.name);
            }
            created.push(np.name);
          } catch (e) {
            failed.push("NOWY " + np.name + ": " + (e && e.message ? e.message : e));
          }
        }
      }

      // Kontrolny odczyt — własny try: jego błąd nie kasuje informacji o zapisanych wierszach.
      try {
        const after = indexLive(await getJson(LIST_URL));
        for (const r of toWrite) {
          if (!r.written) continue;
          const p = after.get(r.it.productId);
          const pres = p && findPres(p, r.it.presentationId);
          const vk = r.it.productId + "::" + r.it.presentationId;
          const want = finalExpected.has(vk) ? finalExpected.get(vk) : r.expected !== undefined ? r.expected : r.will;
          if (!pres || Number(pres.stock) !== want) {
            bad.push(r.it.name + " (jest " + (pres ? pres.stock : "?") + ", miało być " + want + ")");
          }
        }
      } catch (e) {
        controlError = e && e.message ? e.message : String(e);
      }

      scroller.textContent = "";
      const writtenCount = toWrite.filter((r) => r.written).length;
      const stockFailed = toWrite.length - writtenCount;
      const ok = writtenCount - bad.length;
      const allOk = !controlError && !newPhaseError && stockFailed === 0 && bad.length === 0 && created.length + skippedDup.length === newProds.length;
      scroller.appendChild(el("p",
        (controlError ? "Zapisano (bez kontroli): " + writtenCount : "Zapisano i sprawdzono: " + ok) +
          " z " + toWrite.length + " produktów" +
          (newProds.length ? "; nowych założonych z VAT: " + created.length + " z " + newProds.length : "") + ".",
        "padding:12px 12px 0;margin:0;font-weight:700;color:" + (allOk ? "#0a7a2f" : "#b00020")));
      // Pominięte jako już zapisane: wiersze z tej samej partii (idempotencja) + „wygląda na już zapisane”.
      const skippedRows = [];
      for (const r of changed()) {
        if (isSaved(r)) skippedRows.push([r, "partia już zapisana"]);
        else if (r.skipSuspect) skippedRows.push([r, "wygląda na już zapisane " + ago(r.suspect.age)]);
      }
      if (skippedRows.length) {
        scroller.appendChild(el("p", "Pominięte jako już zapisane: " + skippedRows.length, "padding:2px 12px;margin:0;color:#0a5aa6"));
        for (const [r, why] of skippedRows) {
          scroller.appendChild(el("p", "↷ " + r.it.name + " " + sign(r.delta) + " (" + why + ")", "padding:0 12px 0 24px;margin:0;color:#0a5aa6;font-size:12px"));
        }
      }
      if (skippedDup.length) {
        scroller.appendChild(el("p", "Pominięte jako duplikat: " + skippedDup.length, "padding:2px 12px;margin:0;color:#0a5aa6"));
        for (const line of skippedDup) scroller.appendChild(el("p", "↷ " + line, "padding:0 12px 0 24px;margin:0;color:#0a5aa6;font-size:12px"));
      }
      if (controlError) {
        scroller.appendChild(el("p", "✗ Kontrolny odczyt nie powiódł się: " + controlError + ". Sprawdź stany w Glofoxie ręcznie — zapisy wyżej poszły.", "padding:2px 12px;margin:0;color:#b00020"));
      }
      if (newPhaseError) {
        scroller.appendChild(el("p", "✗ " + newPhaseError, "padding:2px 12px;margin:0;color:#b00020"));
      }
      for (const line of failed.concat(bad)) {
        scroller.appendChild(el("p", "✗ " + line, "padding:2px 12px;margin:0;color:#b00020"));
      }
      status.textContent = "";
      // Partia zakończona dopiero po PEŁNYM sukcesie; inaczej zostaje „w toku” (retry dopisze tylko brakujące).
      if (plan.batchId && allOk) {
        addToList(BATCH_KEY, plan.batchId, 200);
        removeFromList(WIP_KEY, plan.batchId);
      }
    } catch (e) {
      scroller.textContent = "";
      const wrote = toWrite.filter((r) => r.written);
      scroller.appendChild(el("p", "Błąd: " + (e && e.message ? e.message : e) +
        (wrote.length ? ". Zapisano już " + wrote.length + " z " + toWrite.length + " produktów (" + wrote.map((r) => r.it.name).join(", ") + ")" : "") +
        ". Część produktów mogła zostać zapisana — odśwież listę w Glofoxie.", "padding:12px;margin:0;color:#b00020"));
    }
    foot.textContent = "";
    foot.appendChild(btn("Zamknij", "#555", close));
  });
  function refreshGo() {
    go.textContent = goLabel();
    go.disabled = !writable().length && !newProds.length;
  }
  refreshGo();
  foot.appendChild(cancel);
  if (overrideBtn) foot.appendChild(overrideBtn);
  foot.appendChild(go);
  document.body.appendChild(root);
})();
