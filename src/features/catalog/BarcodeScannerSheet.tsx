import { useEffect, useRef, useState } from 'react';
import { CameraOff, ScanBarcode } from 'lucide-react';
import { hapticSuccess, hapticTap } from '../../lib/haptics.ts';
import { Sheet } from '../../ui/Sheet.tsx';

interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
}

export function BarcodeScannerSheet({
  open,
  onClose,
  onDetected,
}: {
  open: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');

  useEffect(() => {
    if (!open) return;
    setCameraError(null);
    setManualCode('');

    let active = true;
    let stopStream: (() => void) | undefined;
    let stopReader: (() => void) | undefined;

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('The camera cannot be used right now. Type the barcode number below instead.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        stopStream = () => stream.getTracks().forEach((t) => t.stop());

        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();

        const BD = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike })
          .BarcodeDetector;

        if (BD) {
          const detector = new BD({ formats: ['ean_13', 'ean_8', 'code_128', 'qr_code'] });
          const tick = async () => {
            if (!active) return;
            const codes = await detector.detect(video).catch(() => []);
            if (codes[0]?.rawValue) {
              active = false;
              stopStream?.();
              hapticSuccess();
              onDetected(codes[0].rawValue);
              return;
            }
            if (active) requestAnimationFrame(() => void tick());
          };
          void tick();
        } else {
          // Loaded on demand: large, and only needed without native BarcodeDetector.
          const { BrowserMultiFormatReader } = await import('@zxing/browser');
          if (!active) return;
          const reader = new BrowserMultiFormatReader();
          const controls = await reader.decodeFromVideoElement(video, (result) => {
            if (result && active) {
              active = false;
              controls.stop();
              stopStream?.();
              hapticSuccess();
              onDetected(result.getText());
            }
          });
          if (!active) controls.stop();
          else stopReader = () => controls.stop();
        }
      } catch {
        setCameraError('Camera access was not allowed. Type the barcode number below instead.');
      }
    };

    void start();

    return () => {
      active = false;
      stopReader?.();
      stopStream?.();
    };
  }, [open, onDetected]);

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const code = manualCode.trim();
    if (!code) return;
    hapticTap();
    onDetected(code);
  };

  return (
    <Sheet open={open} onClose={onClose} title="Scan or Type Barcode">
      <div className="space-y-4">
        {cameraError ? (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] p-6 text-center text-xs text-[var(--gf-ink-muted)]">
            <CameraOff className="h-7 w-7 text-[var(--gf-ink-muted)]" />
            <p className="font-semibold text-[var(--gf-ink)]">{cameraError}</p>
          </div>
        ) : (
          <div className="relative overflow-hidden rounded-2xl bg-[#061A40] aspect-[4/3]">
            <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
            <div className="pointer-events-none absolute inset-6 rounded-2xl border-2 border-[#00A3FF]/80 shadow-[0_0_0_999px_rgba(6,26,64,0.28)]" />
            <span className="absolute bottom-3 start-1/2 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur">
              Point camera at pack barcode
            </span>
          </div>
        )}

        <form onSubmit={submitManual} className="flex gap-2">
          <input
            type="text"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder="Or type the barcode number…"
            className="min-h-11 flex-1 rounded-2xl border border-[var(--gf-border)] bg-[var(--gf-canvas)] px-3.5 font-mono-code text-xs font-semibold"
          />
          <button
            type="submit"
            className="tap-press inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-[var(--gf-brand)] px-4 text-xs font-extrabold text-white"
          >
            <ScanBarcode className="h-4 w-4" />
            Find Item
          </button>
        </form>
      </div>
    </Sheet>
  );
}
