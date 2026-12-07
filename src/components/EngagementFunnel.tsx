import { pct } from "@/lib/newsletter";

type Stage = {
  label: string;
  count: number | null; // null when Kit wasn't tracking this stage
  rate: number;
  bar: string; // Tailwind background class
};

/**
 * Received → Opened → Clicked for one sent email, modelled on Kit's own
 * engagement funnel. Bar heights are relative to the number received.
 */
export function EngagementFunnel({
  received,
  opened,
  openRate,
  clicked,
  clickRate,
}: {
  received: number;
  opened: number | null;
  openRate: number;
  clicked: number | null;
  clickRate: number;
}) {
  const stages: Stage[] = [
    { label: "Received", count: received, rate: 100, bar: "bg-brand-soft" },
    { label: "Opened", count: opened, rate: openRate, bar: "bg-brand-light" },
    { label: "Clicked", count: clicked, rate: clickRate, bar: "bg-brand" },
  ];

  return (
    <div className="grid grid-cols-3 gap-3 sm:gap-6">
      {stages.map((s) => {
        const rate = s.rate === 100 ? "100%" : pct(s.rate);
        return (
          <div key={s.label} className="flex min-w-0 flex-col">
            <div className="text-xs font-medium text-slate-500">{s.label}</div>
            {s.count === null ? (
              <div className="mt-1 text-sm text-slate-400">Not tracked</div>
            ) : (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-xl font-semibold tabular-nums text-ink sm:text-2xl">
                  {s.count.toLocaleString()}
                </span>
                <span className="rounded-full bg-brand-wash px-2 py-0.5 text-xs font-medium tabular-nums text-brand-deep">
                  {rate}
                </span>
              </div>
            )}
            {/* mt-auto keeps the bars on one baseline when a heading wraps */}
            <div className="mt-auto flex h-36 items-end pt-4 sm:h-44">
              {s.count !== null && (
                <div
                  className={`w-full rounded-t-sm ${s.bar}`}
                  // Keep a sliver visible even for very small rates.
                  style={{ height: `${Math.max(s.rate, 2)}%` }}
                  role="img"
                  aria-label={`${s.label}: ${s.count.toLocaleString()} (${rate})`}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
