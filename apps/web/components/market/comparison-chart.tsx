'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { niceTicks, runs, tickLabel, type Comparison } from '@/lib/market';
import { dayLabel, rupees } from '@/lib/pricing';

/** Categorical slots 1 and 2 of the reference palette (validated pair). */
const YOU = '#257de0';
const MARKET = '#f47230';
const M = { top: 12, right: 16, bottom: 28, left: 60 };
const H = 280;

/**
 * Your nightly price against imported competitor rates: the low–high range as a band, the
 * median as a line, your price as a line. Crosshair tooltip lists every series; nights where
 * every competitor rate is stale get a hollow marker. Gaps mean no data for that night.
 */
export function ComparisonChart({ data }: { data: Comparison }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setWidth(Math.max(320, Math.round(e!.contentRect.width))),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const days = data.days;
  const n = days.length;
  const plotW = width - M.left - M.right;
  const plotH = H - M.top - M.bottom;
  const x = (i: number) => M.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);

  const { ticks, y } = useMemo(() => {
    const vals = days.flatMap((d) =>
      [d.low, d.high, d.yourPrice].filter((v): v is string => v !== null).map(Number),
    );
    const t = vals.length ? niceTicks(Math.min(...vals), Math.max(...vals)) : [0, 1000];
    const lo = t[0]!;
    const hi = t.at(-1)!;
    return { ticks: t, y: (v: number) => M.top + plotH - ((v - lo) / (hi - lo || 1)) * plotH };
  }, [days, plotH]);

  const linePath = (pts: { i: number; v: number }[]) =>
    pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const point = (i: number, v: string | null) => (v === null ? null : { i, v: Number(v) });

  const medianRuns = runs(days.map((d, i) => point(i, d.median)));
  const yourRuns = runs(days.map((d, i) => point(i, d.yourPrice)));
  const bandRuns = runs(
    days.map((d, i) =>
      d.low !== null && d.high !== null ? { i, lo: Number(d.low), hi: Number(d.high) } : null,
    ),
  );
  const bandPath = (pts: { i: number; lo: number; hi: number }[]) => {
    if (pts.length === 1) {
      const p = pts[0]!;
      return `M${x(p.i) - 3},${y(p.hi)}H${x(p.i) + 3}V${y(p.lo)}H${x(p.i) - 3}Z`;
    }
    const top = pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i)},${y(p.hi)}`).join('');
    const bottom = [...pts]
      .reverse()
      .map((p) => `L${x(p.i)},${y(p.lo)}`)
      .join('');
    return `${top}${bottom}Z`;
  };

  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 70))));

  function onMove(e: PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * width;
    const i = Math.round(((px - M.left) / plotW) * (n - 1));
    setActive(Math.min(n - 1, Math.max(0, i)));
  }
  function onKey(e: KeyboardEvent<SVGSVGElement>) {
    if (e.key === 'ArrowRight') setActive((a) => Math.min(n - 1, (a ?? -1) + 1));
    else if (e.key === 'ArrowLeft') setActive((a) => Math.max(0, (a ?? n) - 1));
    else if (e.key === 'Escape') setActive(null);
    else return;
    e.preventDefault();
  }

  const a = active !== null ? days[active] : null;
  const showYou = data.unit !== null;

  return (
    <div className="flex flex-col gap-2">
      <ul
        className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground"
        aria-label="Legend"
      >
        {showYou ? (
          <li className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded" style={{ background: YOU }} aria-hidden="true" />
            Your price ({data.unit!.code})
          </li>
        ) : null}
        <li className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded" style={{ background: MARKET }} aria-hidden="true" />
          Competitor median
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span
            className="h-3 w-4 rounded-sm"
            style={{ background: MARKET, opacity: 0.2 }}
            aria-hidden="true"
          />
          Competitor low–high
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span
            className="size-2.5 rounded-full border-2 bg-card"
            style={{ borderColor: MARKET }}
            aria-hidden="true"
          />
          All rates that night are stale (over {data.staleAfterDays} days old)
        </li>
      </ul>
      <div ref={wrap} className="relative w-full">
        <svg
          width={width}
          height={H}
          viewBox={`0 0 ${width} ${H}`}
          role="img"
          aria-label={`Nightly price comparison for ${data.property.name}, ${dayLabel(data.from)} to ${dayLabel(days.at(-1)?.date ?? data.from)}. Use the table view for every value; arrow keys move between nights.`}
          tabIndex={0}
          onPointerMove={onMove}
          onPointerLeave={() => setActive(null)}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
          className="block touch-pan-y outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={M.left}
                x2={width - M.right}
                y1={y(t)}
                y2={y(t)}
                stroke="var(--border)"
                strokeWidth={1}
              />
              <text
                x={M.left - 8}
                y={y(t)}
                textAnchor="end"
                dominantBaseline="middle"
                className="fill-muted-foreground text-[11px]"
              >
                {tickLabel(t)}
              </text>
            </g>
          ))}
          {days.map((d, i) =>
            i % labelEvery === 0 ? (
              <text
                key={d.date}
                x={x(i)}
                y={H - 8}
                textAnchor={i === 0 ? 'start' : 'middle'}
                className="fill-muted-foreground text-[11px]"
              >
                {dayLabel(d.date).replace(/^\w+, /, '')}
              </text>
            ) : null,
          )}
          {bandRuns.map((r, k) => (
            <path key={`b${k}`} d={bandPath(r)} fill={MARKET} fillOpacity={0.18} />
          ))}
          {medianRuns.map((r, k) => (
            <path
              key={`m${k}`}
              d={linePath(r)}
              fill="none"
              stroke={MARKET}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {showYou
            ? yourRuns.map((r, k) => (
                <path
                  key={`y${k}`}
                  d={linePath(r)}
                  fill="none"
                  stroke={YOU}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ))
            : null}
          {days.map((d, i) =>
            d.median !== null && d.count > 0 && d.staleCount === d.count ? (
              <circle
                key={`s${d.date}`}
                cx={x(i)}
                cy={y(Number(d.median))}
                r={4}
                fill="var(--card)"
                stroke={MARKET}
                strokeWidth={2}
              />
            ) : null,
          )}
          {a && active !== null ? (
            <g aria-hidden="true">
              <line
                x1={x(active)}
                x2={x(active)}
                y1={M.top}
                y2={M.top + plotH}
                stroke="var(--foreground)"
                strokeOpacity={0.4}
                strokeWidth={1}
              />
              {a.median !== null ? (
                <circle
                  cx={x(active)}
                  cy={y(Number(a.median))}
                  r={4}
                  fill={MARKET}
                  stroke="var(--card)"
                  strokeWidth={2}
                />
              ) : null}
              {showYou && a.yourPrice !== null ? (
                <circle
                  cx={x(active)}
                  cy={y(Number(a.yourPrice))}
                  r={4}
                  fill={YOU}
                  stroke="var(--card)"
                  strokeWidth={2}
                />
              ) : null}
            </g>
          ) : null}
        </svg>
        {a && active !== null ? (
          <div
            role="status"
            className="pointer-events-none absolute top-2 z-10 w-56 rounded-md border bg-card p-2 text-xs shadow-md"
            style={
              x(active) > width / 2 ? { right: width - x(active) + 12 } : { left: x(active) + 12 }
            }
          >
            <p className="font-medium">{dayLabel(a.date)}</p>
            {showYou ? <Row color={YOU} label="Your price" value={rupees(a.yourPrice)} /> : null}
            <Row color={MARKET} label="Median" value={rupees(a.median)} />
            <p className="mt-0.5 text-muted-foreground">
              {a.count
                ? `Low ${rupees(a.low)} · high ${rupees(a.high)} · ${a.count} listing${a.count === 1 ? '' : 's'}${
                    a.staleCount ? ` (${a.staleCount} stale)` : ''
                  }`
                : 'No competitor rates for this night'}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Row({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <p className="flex items-center justify-between gap-2">
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <span className="h-0.5 w-3 rounded" style={{ background: color }} aria-hidden="true" />
        {label}
      </span>
      <span className="font-semibold tabular-nums">{value}</span>
    </p>
  );
}
