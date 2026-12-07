'use client';

import { DownloadIcon, UploadIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export interface CompetitorSummary {
  liveMarketData: boolean;
  items: {
    id: string;
    name: string;
    city: string | null;
    isActive: boolean;
    rates: number;
    firstNight: string | null;
    lastNight: string | null;
    newestCapturedAt: string | null;
    sources: string[];
  }[];
}

interface ImportResult {
  ok: boolean;
  rows?: number;
  competitorsCreated?: number;
  ratesCreated?: number;
  duplicates?: number;
  issues?: { row: number; column?: string; message: string }[];
}

const SOURCE_LABELS: Record<string, string> = { csv: 'CSV import', demo: 'demo data' };

/** Competitor rates the user imports by CSV. Nothing is fetched from OTA websites. */
export function CompetitorRates({
  data,
  canWrite,
}: {
  data: CompetitorSummary;
  canWrite: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<ImportResult>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    setBusy(true);
    setError(undefined);
    setResult(undefined);
    try {
      const res = await fetch('/api/v1/pricing/competitor-rates', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'text/csv' },
        body: await file.text(),
      });
      const body = (await res.json().catch(() => ({}))) as ImportResult & {
        error?: { message?: string };
      };
      if (!res.ok) throw new Error(body.error?.message ?? 'Upload failed. Please try again.');
      setResult(body);
      if (body.ok) router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed. Please try again.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Competitor rates</CardTitle>
        <CardDescription>
          Rates you collected yourself from sources you are allowed to use, imported by CSV.
          Bloomstone does not read Airbnb, Booking.com or other sites, and no live market data
          provider is connected. Rules use the latest rate per listing and night, for listings in
          the same city as the property.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <a href="/api/v1/pricing/competitor-rates/template">
                <DownloadIcon aria-hidden="true" /> CSV template
              </a>
            </Button>
            <Button onClick={() => input.current?.click()} disabled={busy}>
              <UploadIcon aria-hidden="true" /> {busy ? 'Importing…' : 'Import CSV'}
            </Button>
            <input
              ref={input}
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              aria-label="Competitor rates CSV file"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
              }}
            />
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Columns: competitor_name, city, stay_date (YYYY-MM-DD), nightly_rate; optional currency
          (default INR), captured_on (default today) and min_stay. The whole file is checked before
          anything is saved; rows already imported are skipped.
        </p>
        {error ? <Alert variant="error">{error}</Alert> : null}
        {result?.ok ? (
          <Alert variant="success">
            Imported {result.ratesCreated} rates from {result.rows} rows
            {result.competitorsCreated ? `, ${result.competitorsCreated} new listings` : ''}
            {result.duplicates ? `; ${result.duplicates} already present` : ''}.
          </Alert>
        ) : null}
        {result && !result.ok ? (
          <Alert variant="error">
            <div>
              <p className="font-medium">Nothing was imported. Fix these rows and try again:</p>
              <ul className="mt-1 list-disc pl-5 text-sm">
                {result.issues?.slice(0, 20).map((i, n) => (
                  <li key={n}>
                    Row {i.row}
                    {i.column ? `, ${i.column}` : ''}: {i.message}
                  </li>
                ))}
              </ul>
            </div>
          </Alert>
        ) : null}
        {data.items.length ? (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left">
                <tr>
                  <th className="p-2">Listing</th>
                  <th className="p-2">City</th>
                  <th className="p-2 text-right">Rates</th>
                  <th className="p-2">Nights covered</th>
                  <th className="p-2">Newest captured</th>
                  <th className="p-2">Source</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((c) => (
                  <tr key={c.id} className="border-t">
                    <td className="p-2">{c.name}</td>
                    <td className="p-2">{c.city ?? '—'}</td>
                    <td className="p-2 text-right tabular-nums">{c.rates}</td>
                    <td className="p-2">
                      {c.firstNight ? `${c.firstNight} → ${c.lastNight}` : '—'}
                    </td>
                    <td className="p-2">
                      {c.newestCapturedAt
                        ? new Date(c.newestCapturedAt).toLocaleDateString('en-IN')
                        : '—'}
                    </td>
                    <td className="p-2">
                      {c.sources.map((s) => SOURCE_LABELS[s] ?? s).join(', ') || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No competitor rates imported yet.</p>
        )}
      </CardContent>
    </Card>
  );
}
