'use client';

import { DownloadIcon, UploadIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { capturedLabel, type ImportPreview } from '@/lib/market';
import { dayLabel, rupees } from '@/lib/pricing';

async function post(text: string, dryRun: boolean): Promise<ImportPreview> {
  const res = await fetch(`/api/v1/market/rates/import?dryRun=${dryRun}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'text/csv' },
    body: text,
  });
  const body = (await res.json().catch(() => ({}))) as ImportPreview & {
    error?: { message?: string };
  };
  if (!res.ok) throw new Error(body.error?.message ?? 'Upload failed. Please try again.');
  return body;
}

/** CSV import in two steps: a preview that saves nothing, then the real import. */
export function CompetitorImport({ staleAfterDays }: { staleAfterDays: number }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [preview, setPreview] = useState<ImportPreview>();
  const [done, setDone] = useState<ImportPreview>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function choose(f: File) {
    setBusy(true);
    setError(undefined);
    setPreview(undefined);
    setDone(undefined);
    try {
      const text = await f.text();
      setFile({ name: f.name, text });
      setPreview(await post(text, true));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed. Please try again.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  async function confirm() {
    if (!file) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await post(file.text, false);
      if (r.ok) {
        setDone(r);
        setPreview(undefined);
        setFile(undefined);
        router.refresh();
      } else setPreview(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const reset = () => {
    setPreview(undefined);
    setFile(undefined);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Import rates from CSV</CardTitle>
        <CardDescription>
          One row per listing and night: competitor_name, city, stay_date (YYYY-MM-DD),
          nightly_rate, currency, min_stay, captured_at (when you saw the rate) and source. Listings
          that don&apos;t exist yet are added. You see a preview before anything is saved.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href="/api/v1/market/rates/template" download>
              <DownloadIcon aria-hidden="true" /> Download template
            </a>
          </Button>
          <Button onClick={() => input.current?.click()} disabled={busy}>
            <UploadIcon aria-hidden="true" /> {busy && !preview ? 'Checking…' : 'Choose CSV file'}
          </Button>
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            aria-label="CSV file of competitor rates"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void choose(f);
            }}
          />
        </div>

        {error ? <Alert variant="error">{error}</Alert> : null}
        {done ? (
          <Alert variant="success">
            Imported {done.ratesCreated} rate{done.ratesCreated === 1 ? '' : 's'}
            {done.newCompetitors?.length
              ? ` and ${done.newCompetitors.length} new listing${done.newCompetitors.length === 1 ? '' : 's'}`
              : ''}
            {done.duplicates ? `; ${done.duplicates} already saved, skipped` : ''}.
          </Alert>
        ) : null}

        {preview && !preview.ok ? (
          <div className="flex flex-col gap-2">
            <Alert variant="error">
              {file?.name} has {preview.issues?.length} problem
              {preview.issues?.length === 1 ? '' : 's'}. Nothing was saved. Fix the file and choose
              it again.
            </Alert>
            <div className="max-h-72 overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <caption className="sr-only">Validation errors</caption>
                <thead className="bg-muted text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-1.5 font-medium">
                      Row
                    </th>
                    <th scope="col" className="px-3 py-1.5 font-medium">
                      Column
                    </th>
                    <th scope="col" className="px-3 py-1.5 font-medium">
                      Problem
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {preview.issues?.map((i, k) => (
                    <tr key={k} className="border-t">
                      <td className="px-3 py-1.5 tabular-nums">{i.row || '—'}</td>
                      <td className="px-3 py-1.5 font-mono text-xs">{i.column ?? '—'}</td>
                      <td className="px-3 py-1.5">{i.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {preview?.ok ? (
          <section
            aria-label="Import preview"
            className="flex flex-col gap-3 rounded-md border p-3"
          >
            <h3 className="font-medium">Preview of {file?.name}: nothing saved yet</h3>
            <ul className="grid gap-1 text-sm sm:grid-cols-3">
              <li>
                <span className="font-semibold tabular-nums">{preview.rows}</span> rows read
              </li>
              <li>
                <span className="font-semibold tabular-nums">{preview.ratesCreated}</span> new rates
                {preview.duplicates ? ` (${preview.duplicates} already saved, skipped)` : ''}
              </li>
              <li>
                <span className="font-semibold tabular-nums">
                  {preview.newCompetitors?.length ?? 0}
                </span>{' '}
                new listings
              </li>
            </ul>
            {preview.newCompetitors?.length ? (
              <p className="text-sm text-muted-foreground">
                New: {preview.newCompetitors.map((c) => `${c.name} (${c.city})`).join(', ')}
              </p>
            ) : null}
            {preview.warnings?.map((w) => (
              <Alert key={w}>{w}</Alert>
            ))}
            {preview.ignoredColumns?.length ? (
              <p className="text-xs text-muted-foreground">
                Ignored columns: {preview.ignoredColumns.join(', ')}
              </p>
            ) : null}
            <div className="max-h-72 overflow-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">First rows of the file</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    {['Row', 'Listing', 'Night', 'Rate', 'Min stay', 'Captured', 'Source'].map(
                      (h) => (
                        <th key={h} scope="col" className="py-1.5 pr-3 font-medium">
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {preview.sample?.map((r) => (
                    <tr key={r.row} className="border-t">
                      <td className="py-1.5 pr-3 tabular-nums">{r.row}</td>
                      <td className="py-1.5 pr-3">
                        {r.name} <span className="text-muted-foreground">({r.city})</span>
                      </td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{dayLabel(r.stayDate)}</td>
                      <td className="py-1.5 pr-3 tabular-nums">
                        {r.currency === 'INR'
                          ? rupees(r.nightlyRate)
                          : `${r.currency} ${r.nightlyRate}`}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">{r.minStay ?? '—'}</td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">
                        {capturedLabel(r.capturedAt)}
                      </td>
                      <td className="py-1.5 pr-3">{r.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.rows! > (preview.sample?.length ?? 0) ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Showing the first {preview.sample?.length} of {preview.rows} rows.
                </p>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              Rates captured more than {staleAfterDays} days ago are kept but shown as stale, and
              competitor pricing rules ignore them.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={reset} disabled={busy}>
                Cancel
              </Button>
              <Button onClick={confirm} disabled={busy || preview.ratesCreated === 0}>
                {busy
                  ? 'Importing…'
                  : `Import ${preview.ratesCreated} rate${preview.ratesCreated === 1 ? '' : 's'}`}
              </Button>
            </div>
          </section>
        ) : null}
      </CardContent>
    </Card>
  );
}
