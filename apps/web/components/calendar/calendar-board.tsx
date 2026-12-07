'use client';

import { LogInIcon, LogOutIcon, PlusIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { shortDate, STATUS_LABELS, STATUS_VARIANTS } from '@/lib/bookings';
import {
  BLOCK_LABELS,
  dayRole,
  daysIn,
  placement,
  type CalendarBlock,
  type CalendarBooking,
  type CalendarData,
  type CalendarUnit,
  type CalendarView,
} from '@/lib/calendar';
import { cn } from '@/lib/utils';
import { BlockPanelBody, BookingPanelBody, CreatePanelBody } from './calendar-panels';
import { SidePanel } from './side-panel';

type Selected =
  | { kind: 'booking'; booking: CalendarBooking }
  | { kind: 'block'; block: CalendarBlock }
  | { kind: 'new'; unit: CalendarUnit; date: string }
  | null;

type Item =
  | { kind: 'booking'; id: string; start: string; end: string; booking: CalendarBooking }
  | { kind: 'block'; id: string; start: string; end: string; block: CalendarBlock };

const BOOKING_STYLE: Record<string, string> = {
  confirmed: 'bg-primary text-primary-foreground border-primary',
  checked_in: 'bg-sky-700 text-white border-sky-700',
  checked_out: 'bg-muted text-muted-foreground border-border',
  pending: 'border-2 border-dashed border-warning bg-warning/10 text-warning',
  inquiry: 'border border-dashed border-muted-foreground/50 bg-card text-muted-foreground',
  cancelled: 'bg-card text-muted-foreground line-through border-border',
  no_show: 'bg-card text-muted-foreground line-through border-border',
};
const BLOCK_STYLE: Record<CalendarBlock['blockType'], string> = {
  owner: 'calendar-hatch bg-foreground/10 text-foreground border-foreground/30',
  maintenance: 'calendar-hatch bg-warning/15 text-warning border-warning/40',
  hold: 'bg-muted text-muted-foreground border-border',
  external: 'border border-dashed border-destructive/60 bg-destructive/10 text-destructive',
};

/** Assign overlapping items on one unit to separate lanes (rows) so none hides another. */
function lanes(items: Item[]): (Item & { lane: number })[] {
  const ends: string[] = [];
  return [...items]
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
    .map((it) => {
      let lane = ends.findIndex((e) => e <= it.start);
      if (lane === -1) lane = ends.length;
      ends[lane] = it.end;
      return { ...it, lane };
    });
}

const weekday = (d: string, style: 'narrow' | 'short') =>
  new Intl.DateTimeFormat('en-IN', { weekday: style, timeZone: 'UTC' }).format(
    new Date(`${d}T00:00:00Z`),
  );

export function CalendarBoard({
  data,
  view,
  canBook,
  canBlock,
  canWriteBookings,
}: {
  data: CalendarData;
  view: CalendarView;
  canBook: boolean;
  canBlock: boolean;
  canWriteBookings: boolean;
}) {
  const [selected, setSelected] = useState<Selected>(null);
  const days = useMemo(() => daysIn(data.from, data.to), [data.from, data.to]);
  const closed = useMemo(
    () => new Set(data.closed.map((c) => `${c.unitId}|${c.date}`)),
    [data.closed],
  );
  const conflictIds = useMemo(
    () => new Set(data.conflicts.flatMap((c) => c.items.map((i) => i.id))),
    [data.conflicts],
  );
  const unitById = useMemo(() => new Map(data.units.map((u) => [u.id, u])), [data.units]);
  const feedLabel = useMemo(
    () => new Map(data.sync.feeds.map((f) => [f.id, f.label])),
    [data.sync.feeds],
  );
  /** Short name for a block: the source site for imported ones ("Airbnb"), else its type. */
  const blockName = (b: CalendarBlock) =>
    b.blockType === 'external'
      ? (b.calendarFeedId && feedLabel.get(b.calendarFeedId)) || BLOCK_LABELS.external
      : BLOCK_LABELS[b.blockType];
  const itemsByUnit = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const b of data.bookings) {
      m.set(b.unitId, [
        ...(m.get(b.unitId) ?? []),
        { kind: 'booking', id: b.id, start: b.checkIn, end: b.checkOut, booking: b },
      ]);
    }
    for (const b of data.blocks) {
      m.set(b.unitId, [
        ...(m.get(b.unitId) ?? []),
        { kind: 'block', id: b.id, start: b.startDate, end: b.endDate, block: b },
      ]);
    }
    return m;
  }, [data.bookings, data.blocks]);
  const groups = useMemo(() => {
    const m = new Map<string, CalendarUnit[]>();
    for (const u of data.units) m.set(u.propertyName, [...(m.get(u.propertyName) ?? []), u]);
    return [...m.entries()];
  }, [data.units]);

  const canCreate = canBook || canBlock;
  const open = (s: Selected) => setSelected(s);
  const describe = (it: Item) =>
    it.kind === 'booking'
      ? `${it.booking.guestName ?? 'Guest'}, ${it.booking.reference}, ${STATUS_LABELS[it.booking.status]}, ${it.booking.channelName}. Check-in ${shortDate(it.start)}, check-out ${shortDate(it.end)}`
      : `${blockName(it.block)}${it.block.blockType === 'external' ? ' (imported)' : ''}${it.block.reason ? ` (${it.block.reason})` : ''}: nights ${shortDate(it.start)} to ${shortDate(it.end)}`;

  const panelTitle =
    selected?.kind === 'booking'
      ? (selected.booking.guestName ?? selected.booking.reference)
      : selected?.kind === 'block'
        ? blockName(selected.block)
        : selected?.kind === 'new'
          ? `New on ${shortDate(selected.date)}`
          : '';

  const panel = (
    <SidePanel
      open={selected !== null}
      onOpenChange={(o) => !o && setSelected(null)}
      title={panelTitle}
      description={
        selected?.kind === 'booking'
          ? `${selected.booking.reference} · ${shortDate(selected.booking.checkIn)} → ${shortDate(selected.booking.checkOut)}`
          : undefined
      }
    >
      {selected?.kind === 'booking' ? (
        <BookingPanelBody id={selected.booking.id} canWrite={canWriteBookings} />
      ) : selected?.kind === 'block' ? (
        <BlockPanelBody
          block={selected.block}
          unit={unitById.get(selected.block.unitId)}
          canWrite={canBlock}
          onDone={() => setSelected(null)}
        />
      ) : selected?.kind === 'new' ? (
        <CreatePanelBody
          unit={selected.unit}
          date={selected.date}
          canBook={canBook}
          canBlock={canBlock}
          onDone={() => setSelected(null)}
        />
      ) : null}
    </SidePanel>
  );

  if (data.units.length === 0) {
    return <p className="text-sm text-muted-foreground">No units match these filters.</p>;
  }

  // ---------------------------------------------------------------- day view
  if (view === 'day') {
    const date = data.from;
    return (
      <>
        <div className="flex flex-col gap-4">
          {groups.map(([property, list]) => (
            <section key={property} aria-label={property} className="rounded-lg border bg-card">
              <h2 className="border-b px-4 py-2 text-sm font-semibold">{property}</h2>
              <ul className="divide-y">
                {list.map((u) => {
                  const items = itemsByUnit.get(u.id) ?? [];
                  const isClosed = closed.has(`${u.id}|${date}`);
                  const busyTonight = items.some(
                    (it) =>
                      it.start <= date &&
                      date < it.end &&
                      (it.kind === 'block'
                        ? it.block.blockType !== 'external'
                        : ['confirmed', 'checked_in', 'checked_out'].includes(it.booking.status)),
                  );
                  return (
                    <li key={u.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
                      <div className="w-40 shrink-0">
                        <p className="font-medium">{u.code}</p>
                        <p className="truncate text-xs text-muted-foreground">{u.name}</p>
                      </div>
                      <div className="flex flex-1 flex-wrap items-center gap-2">
                        {items.map((it) => {
                          const role = dayRole(it.start, it.end, date);
                          if (!role) return null;
                          return (
                            <button
                              key={it.id}
                              type="button"
                              onClick={() =>
                                open(
                                  it.kind === 'booking'
                                    ? { kind: 'booking', booking: it.booking }
                                    : { kind: 'block', block: it.block },
                                )
                              }
                              className={cn(
                                'flex items-center gap-1.5 rounded-md border px-2 py-1 text-left text-sm',
                                it.kind === 'booking'
                                  ? BOOKING_STYLE[it.booking.status]
                                  : BLOCK_STYLE[it.block.blockType],
                                conflictIds.has(it.id) && 'ring-2 ring-destructive',
                              )}
                              aria-label={`${role === 'arrives' ? 'Arrives' : role === 'departs' ? 'Departs' : 'Staying'}: ${describe(it)}`}
                            >
                              {role === 'arrives' ? (
                                <LogInIcon className="size-4" aria-hidden="true" />
                              ) : role === 'departs' ? (
                                <LogOutIcon className="size-4" aria-hidden="true" />
                              ) : null}
                              <span className="font-medium">
                                {role === 'arrives'
                                  ? 'Arrives'
                                  : role === 'departs'
                                    ? 'Departs'
                                    : 'Staying'}
                              </span>
                              <span className="truncate">
                                {it.kind === 'booking'
                                  ? (it.booking.guestName ?? it.booking.reference)
                                  : blockName(it.block)}
                              </span>
                            </button>
                          );
                        })}
                        {isClosed ? <Badge variant="outline">Closed</Badge> : null}
                        {!busyTonight && !isClosed ? (
                          <span className="text-sm text-success">Free tonight</span>
                        ) : null}
                      </div>
                      {canCreate && !busyTonight ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => open({ kind: 'new', unit: u, date })}
                          aria-label={`Add booking or block for ${u.code} on ${shortDate(date)}`}
                        >
                          <PlusIcon aria-hidden="true" /> Add
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
        {panel}
      </>
    );
  }

  // ---------------------------------------------------------------- timeline (week, month)
  const dayWidth = view === 'week' ? '7.5rem' : '2.6rem';
  const cols = `repeat(${days.length * 2}, minmax(0, 1fr))`;
  const minWidth = `calc(10rem + ${days.length} * ${dayWidth})`;
  const year = data.today.slice(0, 4);

  return (
    <>
      <div
        className="overflow-x-auto rounded-lg border bg-card"
        role="region"
        aria-label="Reservation calendar"
        tabIndex={0}
      >
        <div style={{ minWidth }}>
          <div className="sticky top-0 z-20 flex border-b bg-card">
            <div className="sticky left-0 z-30 w-28 sm:w-40 shrink-0 border-r bg-card px-3 py-2 text-xs font-medium text-muted-foreground">
              Unit
            </div>
            <div className="grid flex-1" style={{ gridTemplateColumns: cols }}>
              {days.map((d) => (
                <div
                  key={d}
                  className={cn(
                    'col-span-2 border-l px-1 py-1 text-center text-xs',
                    d === data.today && 'bg-primary/10 font-semibold text-primary',
                    weekday(d, 'short').startsWith('S') && d !== data.today && 'bg-muted/50',
                  )}
                >
                  <div className="text-muted-foreground">
                    {weekday(d, view === 'week' ? 'short' : 'narrow')}
                  </div>
                  <div className="tabular-nums">
                    {view === 'week' ? shortDate(d, year) : Number(d.slice(8))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {groups.map(([property, list]) => (
            <div key={property}>
              <div
                className="sticky left-0 z-20 border-b bg-muted/40 px-3 py-1 text-xs font-semibold"
                style={{ width: 'max-content' }}
              >
                {property}
              </div>
              {list.map((u) => {
                const placed = lanes(
                  (itemsByUnit.get(u.id) ?? []).filter((it) =>
                    placement(it.start, it.end, data.from, data.to),
                  ),
                );
                const laneCount = Math.max(1, ...placed.map((p) => p.lane + 1));
                return (
                  <div key={u.id} className="flex border-b last:border-b-0">
                    <div className="sticky left-0 z-20 flex w-28 sm:w-40 shrink-0 flex-col justify-center border-r bg-card px-3 py-1">
                      <span className="text-sm font-medium">{u.code}</span>
                      <span className="truncate text-xs text-muted-foreground" title={u.name}>
                        {u.name}
                      </span>
                    </div>
                    <div
                      className="grid flex-1"
                      style={{
                        gridTemplateColumns: cols,
                        gridTemplateRows: `repeat(${laneCount}, 2.25rem)`,
                      }}
                    >
                      {days.map((d, i) => {
                        const isClosed = closed.has(`${u.id}|${d}`);
                        const cls = cn(
                          'border-l',
                          d === data.today && 'bg-primary/5',
                          isClosed && 'calendar-hatch bg-muted',
                        );
                        const style = {
                          gridColumn: `${2 * i + 1} / span 2`,
                          gridRow: `1 / span ${laneCount}`,
                        };
                        return canCreate ? (
                          <button
                            key={d}
                            type="button"
                            className={cn(
                              cls,
                              'hover:bg-accent focus-visible:bg-accent focus-visible:outline-none',
                            )}
                            style={style}
                            onClick={() => open({ kind: 'new', unit: u, date: d })}
                            aria-label={`Add for ${u.code} on ${shortDate(d)}${isClosed ? ' (closed)' : ''}`}
                          />
                        ) : (
                          <div key={d} className={cls} style={style} aria-hidden="true" />
                        );
                      })}
                      {placed.map((it) => {
                        const p = placement(it.start, it.end, data.from, data.to)!;
                        const label =
                          it.kind === 'booking'
                            ? (it.booking.guestName ?? it.booking.reference)
                            : (it.block.reason ?? blockName(it.block));
                        return (
                          <button
                            key={it.id}
                            type="button"
                            title={describe(it)}
                            aria-label={describe(it)}
                            onClick={() =>
                              open(
                                it.kind === 'booking'
                                  ? { kind: 'booking', booking: it.booking }
                                  : { kind: 'block', block: it.block },
                              )
                            }
                            className={cn(
                              'z-[1] my-1 flex min-w-0 items-center overflow-hidden border px-1.5 text-left text-xs font-medium shadow-xs',
                              p.startsBefore ? 'rounded-l-none border-l-0' : 'rounded-l-md',
                              p.endsAfter ? 'rounded-r-none border-r-0' : 'rounded-r-md',
                              it.kind === 'booking'
                                ? BOOKING_STYLE[it.booking.status]
                                : BLOCK_STYLE[it.block.blockType],
                              conflictIds.has(it.id) && 'ring-2 ring-destructive ring-offset-1',
                            )}
                            style={{
                              gridColumn: `${p.colStart} / ${p.colEnd}`,
                              gridRow: `${it.lane + 1}`,
                            }}
                          >
                            <span className="truncate">{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <ul
        aria-label="Legend"
        className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground"
      >
        {(['confirmed', 'checked_in', 'pending', 'inquiry', 'checked_out'] as const).map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <span
              className={cn('inline-block h-3 w-5 rounded-sm border', BOOKING_STYLE[s])}
              aria-hidden="true"
            />
            <Badge variant={STATUS_VARIANTS[s]} className="sr-only">
              {STATUS_LABELS[s]}
            </Badge>
            {STATUS_LABELS[s]}
          </li>
        ))}
        {(['owner', 'maintenance', 'hold', 'external'] as const).map((t) => (
          <li key={t} className="flex items-center gap-1.5">
            <span
              className={cn('inline-block h-3 w-5 rounded-sm border', BLOCK_STYLE[t])}
              aria-hidden="true"
            />
            {BLOCK_LABELS[t]}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span
            className="calendar-hatch inline-block h-3 w-5 rounded-sm border bg-muted"
            aria-hidden="true"
          />
          Closed
        </li>
        <li>
          Bars run from the arrival afternoon to the departure morning: a check-out day is not a
          booked night.
        </li>
      </ul>
      {panel}
    </>
  );
}
