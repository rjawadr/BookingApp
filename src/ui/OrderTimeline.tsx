import { orderStatusLabel, type StatusEventDTO } from '../../shared/contracts.ts';

export function OrderTimeline({
  events,
  className = '',
}: {
  events: StatusEventDTO[];
  className?: string;
}) {
  if (events.length === 0) return null;

  return (
    <section className={`card-surface rounded-[24px] p-5 ${className}`}>
      <h2 className="type-heading text-sm font-extrabold text-[var(--gf-ink)]">Status Timeline</h2>
      <ol className="mt-3 space-y-3 border-s-2 border-[var(--gf-brand-border)] ps-4">
        {events.map((event) => (
          <li key={event.id} className="relative">
            <span className="absolute -start-[21px] top-1 h-2.5 w-2.5 rounded-full bg-[var(--gf-brand)]" />
            <p className="text-xs font-extrabold text-[var(--gf-ink)]">{orderStatusLabel(event.status)}</p>
            <p className="text-[11px] text-[var(--gf-ink-muted)]">
              {new Date(event.at).toLocaleString()}
              {event.actorName ? ` · ${event.actorName}` : ''}
            </p>
            {event.note && <p className="mt-0.5 text-xs text-[var(--gf-ink)]">{event.note}</p>}
            {event.photoData && (
              <img
                src={event.photoData}
                alt="Delivery confirmation"
                className="mt-2 max-h-40 rounded-xl border border-[var(--gf-border)] object-cover"
              />
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
