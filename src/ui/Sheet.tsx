import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';

function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

function project(velocityPxPerSec: number, decelerationRate = 0.996): number {
  return ((velocityPxPerSec / 1000) * decelerationRate) / (1 - decelerationRate);
}

/**
 * Interruptible fluid bottom sheet with 1:1 pointer tracking, rubber-band top
 * boundary, and momentum-projected spring snap.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const offsetY = useRef(0);
  const velocityY = useRef(0);
  const rafId = useRef<number | null>(null);
  const dragState = useRef<{
    pointerId: number;
    startY: number;
    startOffset: number;
    samples: Array<{ y: number; t: number }>;
  } | null>(null);
  const [rendered, setRendered] = useState(open);

  const stopAnim = useCallback(() => {
    if (rafId.current !== null) {
      cancelAnimationFrame(rafId.current);
      rafId.current = null;
    }
  }, []);

  const applyTransform = useCallback((y: number) => {
    offsetY.current = y;
    const el = sheetRef.current;
    if (el) {
      el.style.transform = `translate3d(0, ${y}px, 0)`;
    }
  }, []);

  const animateTo = useCallback(
    (targetY: number, initialVelocity = 0, onDone?: () => void) => {
      stopAnim();
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reduced) {
        applyTransform(targetY);
        onDone?.();
        return;
      }

      let pos = offsetY.current;
      let vel = initialVelocity;
      // Critically/lightly damped spring (response ~0.3s)
      const stiffness = 360;
      const damping = 34;
      let last = performance.now();

      const step = (now: number) => {
        const dt = Math.min(0.032, (now - last) / 1000);
        last = now;
        const force = -stiffness * (pos - targetY);
        const accel = force - damping * vel;
        vel += accel * dt;
        pos += vel * dt;
        velocityY.current = vel;
        applyTransform(pos);

        if (Math.abs(pos - targetY) < 0.5 && Math.abs(vel) < 6) {
          applyTransform(targetY);
          velocityY.current = 0;
          rafId.current = null;
          onDone?.();
          return;
        }
        rafId.current = requestAnimationFrame(step);
      };
      rafId.current = requestAnimationFrame(step);
    },
    [applyTransform, stopAnim],
  );

  useEffect(() => {
    if (open) {
      setRendered(true);
      requestAnimationFrame(() => {
        const h = sheetRef.current?.offsetHeight || 420;
        applyTransform(h);
        animateTo(0, 0);
      });
    } else if (rendered) {
      const h = sheetRef.current?.offsetHeight || 420;
      animateTo(h, velocityY.current, () => setRendered(false));
    }
    return stopAnim;
  }, [open, rendered, animateTo, applyTransform, stopAnim]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!rendered) return null;

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input, textarea, select, a')) return;
    stopAnim();
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    dragState.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startOffset: offsetY.current,
      samples: [{ y: e.clientY, t: now }],
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragState.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const delta = e.clientY - drag.startY;
    const raw = drag.startOffset + delta;
    const h = sheetRef.current?.offsetHeight || 420;
    const next = raw < 0 ? -rubberband(-raw, h, 0.35) : raw;
    applyTransform(next);

    const now = performance.now();
    drag.samples.push({ y: e.clientY, t: now });
    if (drag.samples.length > 5) drag.samples.shift();
  };

  const onPointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragState.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragState.current = null;

    const samples = drag.samples;
    let vel = 0;
    if (samples.length >= 2) {
      const first = samples[0];
      const last = samples[samples.length - 1];
      const dt = Math.max(8, last.t - first.t) / 1000;
      vel = (last.y - first.y) / dt;
    }

    const h = sheetRef.current?.offsetHeight || 420;
    const projected = offsetY.current + project(vel, 0.996);
    if (projected > h * 0.35 || vel > 750) {
      animateTo(h, vel, onClose);
    } else {
      animateTo(0, vel);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 bg-black/35 backdrop-blur-[2px] transition-opacity duration-200 ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUpOrCancel}
        onPointerCancel={onPointerUpOrCancel}
        style={{ willChange: 'transform', touchAction: 'none' }}
        className="relative z-10 w-full max-w-lg rounded-t-[28px] border border-white/60 bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2.5 shadow-2xl sm:rounded-[28px]"
      >
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-stone-300" aria-hidden="true" />
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="type-heading text-base font-extrabold text-[var(--gf-ink)]">{title}</h2>
          <button
            type="button"
            aria-label="Close sheet"
            onClick={onClose}
            className="tap-press flex h-10 w-10 items-center justify-center rounded-full bg-[var(--gf-surface-muted)] text-[var(--gf-ink-muted)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
