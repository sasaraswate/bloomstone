'use client';

import { FileUpIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { errorMessage, ApiClientError } from '@/lib/api';
import type { ImportResult } from '@/lib/properties';

const MAX_BYTES = 2 * 1024 * 1024;

const SUMMARY_LABELS: Record<string, string> = {
  propertiesCreated: 'Properties to create',
  propertiesUpdated: 'Properties to update',
  propertiesUnchanged: 'Properties unchanged',
  unitsCreated: 'Units to create',
  unitsUpdated: 'Units to update',
  unitsUnchanged: 'Units unchanged',
};

async function postCsv(csv: string, dryRun: boolean): Promise<ImportResult> {
  const res = await fetch(`/api/v1/properties/import${dryRun ? '?dryRun=true' : ''}`, {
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

/** Upload → check (dry run) → confirm. Nothing is written until the file is fully valid. */
export function CsvImport({ canWrite }: { canWrite: boolean }) {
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
      setCheck(await postCsv(text, true));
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
      const r = await postCsv(file.text, false);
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
    return (
      <p className="text-sm text-muted-foreground">
        Your role can export inventory but not import it.
      </p>
    );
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
          onChange={(e) => onFile(e.target.files?.[0])}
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
            Nothing was imported. Fix them and choose the file again.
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
            The file is valid ({check.rows} row{check.rows === 1 ? '' : 's'}). Importing will:
          </p>
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            {Object.entries(check.summary ?? {}).map(([k, v]) => (
              <div key={k} className="rounded-md bg-muted px-3 py-2">
                <dt className="text-xs text-muted-foreground">{SUMMARY_LABELS[k] ?? k}</dt>
                <dd className="text-lg font-semibold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <div>
            <Button type="button" onClick={apply} disabled={busy}>
              {busy ? 'Importing…' : 'Import now'}
            </Button>
          </div>
        </div>
      ) : null}

      {done ? (
        <Alert variant="success">
          Imported: {done.summary?.propertiesCreated ?? 0} propert
          {done.summary?.propertiesCreated === 1 ? 'y' : 'ies'} and{' '}
          {done.summary?.unitsCreated ?? 0} unit{done.summary?.unitsCreated === 1 ? '' : 's'}{' '}
          created, {(done.summary?.propertiesUpdated ?? 0) + (done.summary?.unitsUpdated ?? 0)}{' '}
          updated.
        </Alert>
      ) : null}
    </div>
  );
}
