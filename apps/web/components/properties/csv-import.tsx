'use client';

import { FileUpIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { errorMessage, ApiClientError } from '@/lib/api';
import type { ImportResult } from '@/lib/properties';

const MAX_BYTES = 2 * 1024 * 1024;

const rowCount = (r: ImportResult) =>
  typeof r.rows === 'number' ? r.rows : (r.summary?.rows ?? r.rows?.length ?? 0);

const INVENTORY_LABELS: Record<string, string> = {
  propertiesCreated: 'Properties to create',
  propertiesUpdated: 'Properties to update',
  propertiesUnchanged: 'Properties unchanged',
  unitsCreated: 'Units to create',
  unitsUpdated: 'Units to update',
  unitsUnchanged: 'Units unchanged',
};

const inventoryDone = (s: Record<string, number>) =>
  `Imported: ${s.propertiesCreated ?? 0} propert${s.propertiesCreated === 1 ? 'y' : 'ies'} and ${s.unitsCreated ?? 0} unit${s.unitsCreated === 1 ? '' : 's'} created, ${(s.propertiesUpdated ?? 0) + (s.unitsUpdated ?? 0)} updated.`;

async function postCsv(endpoint: string, csv: string, dryRun: boolean): Promise<ImportResult> {
  const res = await fetch(`${endpoint}${dryRun ? '?dryRun=true' : ''}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'text/csv' },
    body: csv,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiClientError(
      res.status,
      data.error?.code ?? 'UNKNOWN',
      data.error?.message ?? 'The import failed.',
    );
  }
  return data as ImportResult;
}

/**
 * Upload → check (dry run) → confirm. Nothing is written until the file is fully valid.
 * Used for inventory (default) and existing bookings.
 */
export function CsvImport({
  canWrite,
  endpoint = '/api/v1/properties/import',
  summaryLabels = INVENTORY_LABELS,
  describeDone = inventoryDone,
  readOnlyText = 'Your role can export inventory but not import it.',
}: {
  canWrite: boolean;
  endpoint?: string;
  summaryLabels?: Record<string, string>;
  describeDone?: (summary: Record<string, number>) => string;
  readOnlyText?: string;
}) {
  const router = useRouter();
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [check, setCheck] = useState<ImportResult>();
  const [done, setDone] = useState<ImportResult>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function onFile(f: File | undefined) {
    setCheck(undefined);
    setDone(undefined);
    setError(undefined);
    if (!f) return setFile(undefined);
    if (f.size > MAX_BYTES) return setError('The file is larger than 2 MB. Split it into parts.');
    const text = await f.text();
    setFile({ name: f.name, text });
    setBusy(true);
    try {
      setCheck(await postCsv(endpoint, text, true));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!file) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await postCsv(endpoint, file.text, false);
      if (r.ok) {
        setDone(r);
        setCheck(undefined);
        router.refresh();
      } else setCheck(r);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!canWrite) {
    return <p className="text-sm text-muted-foreground">{readOnlyText}</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <label
        htmlFor="csv-file"
        className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center text-sm hover:bg-accent"
      >
        <FileUpIcon className="size-6 text-muted-foreground" aria-hidden="true" />
        <span className="font-medium">{file ? file.name : 'Choose a CSV file'}</span>
        <span className="text-muted-foreground">UTF-8 CSV, up to 2 MB and 2,000 rows</span>
        <input
          id="csv-file"
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          onChange={(e) => {
            void onFile(e.target.files?.[0]);
            // Let the user choose the same (corrected) file again: browsers only report a
            // change when the selection differs (found in the pilot).
            e.target.value = '';
          }}
        />
      </label>

      {busy ? (
        <p role="status" className="text-sm text-muted-foreground">
          Checking…
        </p>
      ) : null}
      {error ? <Alert variant="error">{error}</Alert> : null}

      {check && !check.ok ? (
        <div className="flex flex-col gap-2">
          <Alert variant="error">
            The file has {check.issues?.length} problem{check.issues?.length === 1 ? '' : 's'}.
            Nothing was imported. Fix {check.issues?.length === 1 ? 'it' : 'them'} and choose the
            file again.
          </Alert>
          <div className="max-h-80 overflow-auto rounded-lg border">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Row</th>
                  <th className="px-3 py-2 font-medium">Column</th>
                  <th className="px-3 py-2 font-medium">Problem</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {check.issues?.map((i, n) => (
                  <tr key={n}>
                    <td className="px-3 py-2 tabular-nums">{i.row || '—'}</td>
                    <td className="px-3 py-2 font-mono text-xs">{i.column ?? '—'}</td>
                    <td className="px-3 py-2">{i.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {check?.ok ? (
        <div className="flex flex-col gap-3 rounded-lg border p-4">
          <p className="text-sm font-medium">
            The file is valid ({rowCount(check)} row{rowCount(check) === 1 ? '' : 's'}). Importing
            will:
          </p>
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            {Object.entries(check.summary ?? {})
              .filter(([k]) => summaryLabels[k])
              .map(([k, v]) => (
                <div key={k} className="rounded-md bg-muted px-3 py-2">
                  <dt className="text-xs text-muted-foreground">{summaryLabels[k]}</dt>
                  <dd className="text-lg font-semibold tabular-nums">{v}</dd>
                </div>
              ))}
          </dl>
          {check.warnings?.length ? (
            <Alert variant="warning">
              <p>Worth a look before importing:</p>
              <ul className="mt-1 list-disc pl-5">
                {check.warnings.map((w, n) => (
                  <li key={n}>
                    Row {w.row}: {w.message}
                  </li>
                ))}
              </ul>
            </Alert>
          ) : null}
          <div>
            <Button type="button" onClick={apply} disabled={busy}>
              {busy ? 'Importing…' : 'Import now'}
            </Button>
          </div>
        </div>
      ) : null}

      {done ? <Alert variant="success">{describeDone(done.summary ?? {})}</Alert> : null}
    </div>
  );
}
