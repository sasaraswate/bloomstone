'use client';

import { BarChart3Icon, TableIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ageLabel, type Comparison } from '@/lib/market';
import { dayLabel, rupees } from '@/lib/pricing';
import { ComparisonChart } from './comparison-chart';

/** Chart with a table view of the same numbers, plus a per-listing matrix. */
export function ComparisonView({ data }: { data: Comparison }) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const showYou = data.unit !== null;

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle as="h2">Nightly rates</CardTitle>
            <CardDescription>
              {data.summary.competitors} competitor listing
              {data.summary.competitors === 1 ? '' : 's'} in {data.property.city},{' '}
              {data.summary.observations} rate{data.summary.observations === 1 ? '' : 's'}, in{' '}
              {data.currency}. The latest capture per listing and night is used.
            </CardDescription>
          </div>
          <div className="flex gap-1" role="group" aria-label="View">
            <Button
              size="sm"
              variant={view === 'chart' ? 'secondary' : 'ghost'}
              aria-pressed={view === 'chart'}
              onClick={() => setView('chart')}
            >
              <BarChart3Icon aria-hidden="true" /> Chart
            </Button>
            <Button
              size="sm"
              variant={view === 'table' ? 'secondary' : 'ghost'}
              aria-pressed={view === 'table'}
              onClick={() => setView('table')}
            >
              <TableIcon aria-hidden="true" /> Table
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {view === 'chart' ? (
            <ComparisonChart data={data} />
          ) : (
            <div className="max-h-[480px] overflow-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">Nightly rates by date</caption>
                <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Night
                    </th>
                    {showYou ? (
                      <th scope="col" className="py-2 pr-3 text-right font-medium">
                        Your price
                      </th>
                    ) : null}
                    <th scope="col" className="py-2 pr-3 text-right font-medium">
                      Low
                    </th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">
                      Median
                    </th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">
                      High
                    </th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">
                      Listings
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      Fresh median
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.days.map((d) => (
                    <tr key={d.date} className="border-t">
                      <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                        {dayLabel(d.date)}
                      </th>
                      {showYou ? (
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {d.yourPrice ? rupees(d.yourPrice) : '—'}
                        </td>
                      ) : null}
                      <td className="py-1.5 pr-3 text-right tabular-nums">
                        {d.low ? rupees(d.low) : '—'}
                      </td>
                      <td className="py-1.5 pr-3 text-right font-medium tabular-nums">
                        {d.median ? rupees(d.median) : '—'}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">
                        {d.high ? rupees(d.high) : '—'}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">
                        {d.count}
                        {d.staleCount ? (
                          <span className="text-muted-foreground"> ({d.staleCount} stale)</span>
                        ) : null}
                      </td>
                      <td className="py-1.5 text-right tabular-nums">
                        {d.freshMedian ? rupees(d.freshMedian) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">By listing</CardTitle>
          <CardDescription>
            Each competitor&apos;s latest rate per night. Rates captured more than{' '}
            {data.staleAfterDays} days ago are marked stale (*) and are not used by competitor
            pricing rules.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="max-h-[480px] overflow-auto">
            <table className="text-sm">
              <caption className="sr-only">Competitor rates by listing and night</caption>
              <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="sticky left-0 bg-card py-2 pr-3 font-medium">
                    Night
                  </th>
                  {data.competitors.map((c) => (
                    <th
                      key={c.id}
                      scope="col"
                      className="min-w-28 py-2 pr-3 text-right font-medium"
                    >
                      <span className="block text-foreground">{c.name}</span>
                      <span className="block font-normal">
                        {[
                          c.locality,
                          c.bedrooms === null
                            ? null
                            : c.bedrooms === 0
                              ? 'studio'
                              : `${c.bedrooms} BR`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.days.map((d) => (
                  <tr key={d.date} className="border-t">
                    <th
                      scope="row"
                      className="sticky left-0 bg-card py-1.5 pr-3 text-left font-normal whitespace-nowrap"
                    >
                      {dayLabel(d.date)}
                    </th>
                    {data.competitors.map((c) => {
                      const cell = d.rates[c.id];
                      return (
                        <td
                          key={c.id}
                          className={`py-1.5 pr-3 text-right tabular-nums ${cell?.stale ? 'text-muted-foreground' : ''}`}
                          title={
                            cell
                              ? `Captured ${ageLabel(cell.ageDays)} · ${cell.source}${cell.minStay ? ` · min ${cell.minStay} nights` : ''}`
                              : undefined
                          }
                        >
                          {cell ? (
                            <>
                              {rupees(cell.rate)}
                              {cell.stale ? (
                                <>
                                  *<span className="sr-only"> (stale)</span>
                                </>
                              ) : null}
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
