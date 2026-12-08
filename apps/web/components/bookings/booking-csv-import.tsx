'use client';

import { CsvImport } from '@/components/properties/csv-import';

const LABELS: Record<string, string> = {
  created: 'Bookings to create',
  unchanged: 'Already here (unchanged)',
};

/** Existing-booking import: the shared check-then-import flow with booking wording. */
export function BookingCsvImport({ canWrite }: { canWrite: boolean }) {
  return (
    <CsvImport
      canWrite={canWrite}
      endpoint="/api/v1/bookings/import"
      summaryLabels={LABELS}
      describeDone={(s) =>
        `Imported ${s.created ?? 0} booking${s.created === 1 ? '' : 's'}; ${s.unchanged ?? 0} already here.`
      }
      readOnlyText="Your role can view bookings but not import them."
    />
  );
}
