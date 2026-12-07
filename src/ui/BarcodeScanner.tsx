/// <reference types="vite/client" />
// Skaner kodów kreskowych z aparatu telefonu.
//
// Safari na iPhonie nie ma natywnego BarcodeDetector, więc ładujemy ponyfill
// (zxing-wasm). Plik .wasm jest serwowany z naszej strony, nie z CDN — w klubie
// nie chcemy zależeć od cudzego serwera. Wszystko ładuje się dopiero tutaj
// (dynamiczny import), więc wersja na komputer nie dźwiga 1 MB wasm.
//
// Strumień kamery żyje tak długo jak komponent: między produktami tylko wstrzymujemy
// dekodowanie (`active=false`), żeby Safari nie pytało o aparat przy każdym skanie.

import { useEffect, useRef, useState } from "react";

// qr_code: parowanie z laptopem tym samym aparatem.
const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "qr_code"];
const SCAN_INTERVAL_MS = 120;
/** Ile klatek z rzędu bez zablokowanego kodu, zanim wolno go zeskanować ponownie (~0,6 s). */
const UNBLOCK_FRAMES = 5;

interface Detector {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
}

let detectorPromise: Promise<Detector> | null = null;

async function createDetector(): Promise<Detector> {
  const native = (globalThis as { BarcodeDetector?: { new (o: unknown): Detector; getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
  if (native?.getSupportedFormats) {
    const supported = await native.getSupportedFormats();
    if (supported.includes("ean_13")) {
      return new native({ formats: FORMATS.filter((f) => supported.includes(f)) });
    }
  }
  const { BarcodeDetector, prepareZXingModule } = await import("barcode-detector/ponyfill");
  const { default: wasmUrl } = await import("zxing-wasm/reader/zxing_reader.wasm?url");
  prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) =>
        path.endsWith(".wasm") ? wasmUrl : prefix + path,
    },
  });
  return new BarcodeDetector({ formats: FORMATS as never });
}

function getDetector(): Promise<Detector> {
  detectorPromise ??= createDetector().catch((e) => {
    detectorPromise = null; // pozwól spróbować ponownie
    throw e;
  });
  return detectorPromise;
}

export function BarcodeScanner({
  active,
  onCode,
  ignoreCode = null,
}: {
  /** false = kamera dalej działa, ale nie dekodujemy (np. ekran produktu). */
  active: boolean;
  onCode: (code: string) => void;
  /**
   * Ostatnio zeskanowany kod. Po „Kolejny” butelka zwykle wciąż jest w kadrze — bez tej
   * blokady ten sam produkt otworzyłby się od razu drugi raz i policzył podwójnie.
   * Kod odblokowuje się, gdy zniknie z kadru na chwilę (UNBLOCK_FRAMES).
   */
  ignoreCode?: string | null;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const ignoreRef = useRef(ignoreCode);
  ignoreRef.current = ignoreCode;

  // Kamera: raz na montaż komponentu.
  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    void (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("Ta przeglądarka nie daje dostępu do aparatu. Otwórz stronę w Safari.");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play().catch(() => {});
        setReady(true);
      } catch (e) {
        const name = e instanceof DOMException ? e.name : "";
        setError(
          name === "NotAllowedError"
            ? "Brak zgody na aparat. Ustawienia → Safari → Aparat → Zezwalaj, potem odśwież stronę."
            : `Nie udało się włączyć aparatu (${name || String(e)}).`,
        );
      }
    })();
    void getDetector().catch(() => {}); // rozgrzej wasm równolegle z kamerą
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Pętla dekodowania: ten sam kod 2 razy z rzędu = pewny odczyt.
  useEffect(() => {
    if (!active || !ready) return;
    let stopped = false;
    let last: string | null = null;
    let busy = false;
    let blocked = ignoreRef.current;
    let framesWithoutBlocked = 0;
    const timer = setInterval(() => {
      const video = videoRef.current;
      if (busy || stopped || !video || video.readyState < 2) return;
      busy = true;
      getDetector()
        .then((d) => d.detect(video))
        .then((codes) => {
          if (stopped) return;
          const value = codes[0]?.rawValue?.trim() ?? null;
          if (blocked !== null) {
            if (value === blocked) {
              framesWithoutBlocked = 0;
              return;
            }
            framesWithoutBlocked += 1;
            if (framesWithoutBlocked >= UNBLOCK_FRAMES) blocked = null;
            else if (value === null) return;
          }
          if (value && value === last) {
            stopped = true;
            onCodeRef.current(value);
          }
          last = value;
        })
        .catch((e) => {
          setError(`Skaner nie wystartował: ${e instanceof Error ? e.message : String(e)}`);
          stopped = true;
        })
        .finally(() => {
          busy = false;
        });
    }, SCAN_INTERVAL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [active, ready]);

  return (
    <div className="qc-camera">
      <video ref={videoRef} playsInline muted autoPlay />
      <div className="qc-aim" aria-hidden="true" />
      {!ready && !error && <p className="qc-camera-msg">Włączam aparat…</p>}
      {error && <p className="qc-camera-msg qc-camera-err">{error}</p>}
    </div>
  );
}
