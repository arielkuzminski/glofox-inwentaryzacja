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
  // Zapisane partie pamiętamy w localStorage app.glofox.com (per przeglądarka).
  const BATCH_KEY = "glofox-apply-batches";
  function batchSeen(id) {
    try {
      return !!id && (JSON.parse(localStorage.getItem(BATCH_KEY) || "[]") || []).indexOf(id) >= 0;
    } catch (e) {
      return false;
    }
  }
  function rememberBatch(id) {
    try {
      if (!id) return;
      const a = JSON.parse(localStorage.getItem(BATCH_KEY) || "[]") || [];
      a.push(id);
      localStorage.setItem(BATCH_KEY, JSON.stringify(a.slice(-200)));
    } catch (e) {
      /* brak localStorage — trudno, zostaje ostrzeżenie w oknie */
    }
  }
  if (plan.batchId && batchSeen(plan.batchId)) {
    // OK = przerwij (bezpieczniej), Anuluj = zapisz mimo to.
    if (
      confirm(
        "glofox-apply: ta partia (" + plan.batchId + ") była już zapisana w tej przeglądarce.\n" +
          "Zapis drugi raz DOŁOŻY dostawę jeszcze raz (stany urosną dwukrotnie).\n\n" +
          "OK = przerwij (zalecane), Anuluj = zapisz mimo to.",
      )
    ) {
      return;
    }
  }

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

  async function getJson(url) {
    const call = () =>
      fetch(url, {
        credentials: "include",
        headers: {
          Authorization: `Bearer ${auth.token}`,
          "x-glofox-branch-id": auth.branchId,
          "x-glofox-source": "dashboard",
          Accept: "application/json, text/plain, */*",
        },
      });
    await ensureToken();
    let res = await call();
    if (res.status === 401) {
      auth.token = ""; // token padł → poczekaj na świeży z żywego ruchu
      await ensureToken();
      res = await call();
    }
    if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
    return res.json();
  }


  async function postJson(url, body) {
    const call = () =>
      fetch(url, {
        method: "POST",
        credentials: "include",
        headers: {
          Authorization: `Bearer ${auth.token}`,
          "x-glofox-branch-id": auth.branchId,
          "x-glofox-source": "dashboard",
          Accept: "application/json, text/plain, */*",
          "Content-Type": "application/json;charset=UTF-8",
        },
        body: JSON.stringify(body),
      });
    await ensureToken();
    let res = await call();
    if (res.status === 401) {
      auth.token = "";
      await ensureToken();
      res = await call();
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  // POST, po którym Glofox odpowiada PUSTYM ciałem (assigned-taxes) — res.json() by wybuchło.
  async function postRaw(url, body) {
    const call = () =>
      fetch(url, {
        method: "POST",
        credentials: "include",
        headers: {
          Authorization: `Bearer ${auth.token}`,
          "x-glofox-branch-id": auth.branchId,
          "x-glofox-source": "dashboard",
          Accept: "application/json, text/plain, */*",
          "Content-Type": "application/json;charset=UTF-8",
        },
        body: JSON.stringify(body),
      });
    await ensureToken();
    let res = await call();
    if (res.status === 401) {
      auth.token = "";
      await ensureToken();
      res = await call();
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const txt = await res.text();
    try {
      return txt ? JSON.parse(txt) : null;
    } catch (e) {
      return null;
    }
  }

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

  const rows = [];
  const missing = [];
  for (const it of plan.items) {
    const p = live.get(it.productId);
    const pres = p && findPres(p, it.presentationId);
    if (!pres) {
      missing.push(it);
      continue;
    }
    const now = Number(pres.stock ?? 0);
    if (typeof it.delta === "number") {
      // Dostawa: przyrost do stanu NA ŻYWO (bez dryfu — nie zależy od snapshotu).
      rows.push({ it, now, delta: it.delta, will: now + it.delta, drift: false, isDelta: true });
    } else {
      rows.push({ it, now, delta: it.will - now, will: it.will, drift: now !== it.was, isDelta: false });
    }
  }
  const newProds = Array.isArray(plan.newProducts) ? plan.newProducts : [];
  const toWrite = rows.filter((r) => r.delta !== 0);
  const same = rows.length - toWrite.length;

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
  const sign = (n) => (n > 0 ? "+" + n : String(n));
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
    for (const r of toWrite) {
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

  const drift = toWrite.filter((r) => r.drift).length;
  info.textContent =
    toWrite.length + " produktów do zmiany" +
    (newProds.length ? ", " + newProds.length + " NOWYCH produktów do założenia (z VAT)" : "") +
    (same ? ", " + same + " bez zmiany (spis = Glofox)" : "") +
    (missing.length ? ", " + missing.length + " nie ma w Glofoxie (pominę)" : "") +
    (drift ? ". ⚠ W " + drift + " pozycjach stan zmienił się od snapshotu (np. sprzedaż) — sprawdź kolumnę „Było”." : ".");

  if (!toWrite.length && !newProds.length) {
    scroller.appendChild(el("p", "Nic do zapisania — spis zgadza się ze stanem w Glofoxie.", "padding:12px;margin:0"));
    foot.appendChild(btn("Zamknij", "#555", close));
    document.body.appendChild(root);
    return;
  }
  if (missing.length) {
    box.insertBefore(
      el("div", "Pominięte (brak w Glofoxie): " + missing.map((m) => m.name + " → " + (typeof m.delta === "number" ? "+" + m.delta : m.will)).join("; "),
        "font-size:12px;color:#a65d00"),
      scroller,
    );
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
  const go = btn("TAK, zapisz (" + toWrite.length + " zmian" + (newProds.length ? ", " + newProds.length + " nowych" : "") + ")", "#0a7a2f", async () => {
    go.disabled = true;
    cancel.disabled = true;
    go.style.opacity = cancel.style.opacity = ".5";
    const failed = [];
    const finalExpected = new Map();
    let done = 0;
    try {
      // Odczyt tuż przed zapisem: obiekt do wysyłki ma być NAJŚWIEŻSZY (pełny, ze wszystkimi polami).
      const fresh = indexLive(await getJson(LIST_URL));
      for (const r of toWrite) {
        status.textContent = "Zapisuję " + (done + 1) + " / " + toWrite.length + "…";
        try {
          const p = fresh.get(r.it.productId);
          const pres = p && findPres(p, r.it.presentationId);
          if (!pres) throw new Error("produkt zniknął z Glofoxa");
          // Dostawa liczona od świeżego stanu tuż przed zapisem; spis = wartość absolutna.
          // (Ten sam wariant dwa razy w pliku sumuje się, bo `p` to jeden obiekt z `fresh`.)
          pres.stock = r.isDelta ? Number(pres.stock ?? 0) + r.delta : r.it.will;
          r.expected = pres.stock;
          // Ten sam wariant bywa w pliku kilka razy: poprawny stan końcowy to OSTATNIA zapisana wartość.
          finalExpected.set(r.it.productId + "::" + r.it.presentationId, pres.stock);
          await postJson(UPSERT_URL, p);
        } catch (e) {
          failed.push(r.it.name + ": " + (e && e.message ? e.message : e));
        }
        done += 1;
      }
      // Nowe produkty: duplikat? → upsert bez _id (kopia sąsiada) → assigned-taxes → kontrola price-breakdown.
      const created = [];
      if (newProds.length) {
        const live2 = indexLive(await getJson(LIST_URL));
        const taxesRes = await getJson(`https://app.glofox.com/2.2/branches/${auth.branchId}/taxes`);
        const taxList = (taxesRes && taxesRes.taxes) || [];
        const normN = (v) => String(v || "").toLowerCase().replace(/\s+/g, " ").trim();
        for (const np of newProds) {
          status.textContent = "Zakładam: " + np.name + "…";
          try {
            const dup = [...live2.values()].find(
              (p) => (np.ean && String(p.name || "").indexOf(np.ean) >= 0) || normN(p.name) === normN(np.name),
            );
            if (dup) throw new Error("już istnieje w Glofoxie (" + dup.name + ") — pominięto");
            const tax = taxList.find((t) => Number(t.rate) === Number(np.vatRate));
            if (!tax) throw new Error("brak stawki VAT " + np.vatRate + "% w Glofoxie");
            let nb = np.neighborProductId ? live2.get(np.neighborProductId) : null;
            if (!nb) {
              const w0 = normN(np.name).split(" ").filter((w) => !/^\d{8,14}$/.test(w))[0];
              nb = [...live2.values()].find((p) => normN(p.name).indexOf(w0) >= 0) || [...live2.values()][0];
            }
            if (!nb) throw new Error("brak produktu wzorcowego");
            const obj = JSON.parse(JSON.stringify(nb));
            for (const k of ["_id", "created", "modified", "_expanded", "_categories"]) delete obj[k];
            obj.name = np.name;
            obj.description = np.name;
            const pr = JSON.parse(JSON.stringify(nb.presentations[0]));
            delete pr._id;
            pr.id = Date.now();
            pr.retail_price = np.price;
            pr.stock = np.stock;
            pr.wholesale_price = 0;
            pr._toggle = true;
            obj.presentations = [pr];
            const resp = await postJson(UPSERT_URL, obj);
            const newId = resp && resp.Product && resp.Product._id;
            if (!newId) throw new Error("Glofox nie zwrócił _id nowego produktu");
            await postRaw(`https://app.glofox.com/2.2/branches/${auth.branchId}/taxes/products/${newId}/assigned-taxes`, {
              tax_ids: [tax.id],
            });
            // Kontrola VAT: jedyny wiarygodny odczyt to price-breakdown (/products/view ma zawsze puste taxIds).
            const pb = await postRaw(`https://app.glofox.com/2.2/branches/${auth.branchId}/price-breakdown`, {
              products: [{ service_type: "products", service_id: newId, price: np.price, discount_ids: [], unit_price: np.price, quantity: 1 }],
            });
            const applied = pb && pb.taxes && pb.taxes.products && pb.taxes.products[0] && pb.taxes.products[0].applied_taxes;
            if (!applied || !applied.some((t) => Number(t.rate) === Number(np.vatRate))) {
              throw new Error("produkt założony, ale VAT " + np.vatRate + "% NIE zapisał się — ustaw ręcznie");
            }
            created.push(np.name);
          } catch (e) {
            failed.push("NOWY " + np.name + ": " + (e && e.message ? e.message : e));
          }
        }
      }
      // Kontrolny odczyt.
      const after = indexLive(await getJson(LIST_URL));
      const bad = [];
      for (const r of toWrite) {
        const p = after.get(r.it.productId);
        const pres = p && findPres(p, r.it.presentationId);
        const vk = r.it.productId + "::" + r.it.presentationId;
        const want = finalExpected.has(vk) ? finalExpected.get(vk) : r.expected !== undefined ? r.expected : r.will;
        if (!pres || Number(pres.stock) !== want) {
          bad.push(r.it.name + " (jest " + (pres ? pres.stock : "?") + ", miało być " + want + ")");
        }
      }
      scroller.textContent = "";
      const stockFailed = failed.filter((x) => x.indexOf("NOWY ") !== 0).length;
      const ok = toWrite.length - stockFailed - bad.length;
      const allOk = ok === toWrite.length && created.length === newProds.length;
      scroller.appendChild(el("p",
        "Zapisano i sprawdzono: " + ok + " z " + toWrite.length + " produktów" +
          (newProds.length ? "; nowych założonych z VAT: " + created.length + " z " + newProds.length : "") + ".",
        "padding:12px 12px 0;margin:0;font-weight:700;color:" + (allOk ? "#0a7a2f" : "#b00020")));
      for (const line of failed.concat(bad)) {
        scroller.appendChild(el("p", "✗ " + line, "padding:2px 12px;margin:0;color:#b00020"));
      }
      status.textContent = "";
      if (plan.batchId && (ok > 0 || created.length > 0)) rememberBatch(plan.batchId);
    } catch (e) {
      scroller.textContent = "";
      scroller.appendChild(el("p", "Błąd: " + (e && e.message ? e.message : e) +
        ". Część produktów mogła zostać zapisana — odśwież listę w Glofoxie.", "padding:12px;margin:0;color:#b00020"));
    }
    foot.textContent = "";
    foot.appendChild(btn("Zamknij", "#555", close));
  });
  foot.appendChild(cancel);
  foot.appendChild(go);
  document.body.appendChild(root);
})();
