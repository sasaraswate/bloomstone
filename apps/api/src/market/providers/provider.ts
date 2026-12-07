import type { Transaction } from '../../db/client.js';
import { marketData } from '../../db/schema/index.js';

/**
 * Contract for licensed market-data APIs (playbook Prompt 10, FR-MKT-05), e.g. AirDNA or a
 * similar provider. NO PROVIDER IS IMPLEMENTED OR CONNECTED. An adapter may be added only
 * when the provider has granted documented API access and its terms allow our use; it must
 * not scrape, reverse-engineer or call undocumented endpoints. Credentials come from
 * server-side storage (encrypted with SecretBox, or the environment), never source code,
 * and are never returned to the browser. Every observation carries provenance. Adapters
 * return only what the provider reports: Bloomstone never estimates occupancy or ADR.
 */

/** Metrics an adapter may report. Each must come from the provider, never be derived. */
export const MARKET_METRICS = [
  'adr', // average daily rate, provider-reported
  'occupancy_rate', // percent, provider-reported
  'revpar',
  'active_listings',
  'competitor_rate', // a specific listing's nightly rate
] as const;
export type MarketMetric = (typeof MARKET_METRICS)[number];

export interface ProviderCredentials {
  /** Opaque secret material, decrypted server-side just before the call. */
  readonly secret: string;
  readonly accountId?: string;
}

export interface MarketDataRequest {
  /** Provider's identifier for the market (e.g. a city or submarket id). */
  marketKey: string;
  metrics: readonly MarketMetric[];
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD, inclusive
  currency: string;
}

export interface Provenance {
  provider: string;
  /** Documented endpoint or report the value came from. */
  endpoint: string;
  /** Licence or contract reference under which the data may be used. */
  licence: string;
  retrievedAt: string; // ISO timestamp
  requestId?: string;
}

export interface MarketObservation {
  marketKey: string;
  metric: MarketMetric;
  periodDate: string; // YYYY-MM-DD
  /** Decimal string exactly as reported (no rounding or derivation by Bloomstone). */
  value: string;
  currency: string | null;
  fetchedAt: Date;
  provenance: Provenance;
}

export interface MarketDataProvider {
  readonly key: string;
  readonly name: string;
  /** Official API documentation the adapter was built against. */
  readonly documentationUrl: string;
  readonly metrics: readonly MarketMetric[];
  fetchMetrics(
    req: MarketDataRequest,
    credentials: ProviderCredentials,
    signal: AbortSignal,
  ): Promise<MarketObservation[]>;
}

/**
 * Registered adapters. Empty on purpose: none has documented, authorised access yet. Add an
 * adapter here only after access is approved and it has been tested with authorised
 * credentials (Prompt 0).
 */
export const MARKET_PROVIDERS: readonly MarketDataProvider[] = [];

export class ProvenanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProvenanceError';
  }
}

const DECIMAL = /^-?\d{1,12}(\.\d{1,4})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Rejects an observation that lacks provenance or is not a plain reported value. */
export function checkObservation(o: MarketObservation, provider: MarketDataProvider): void {
  const p = o.provenance;
  if (!p || p.provider !== provider.key)
    throw new ProvenanceError('provenance must name the provider');
  if (!p.endpoint?.trim()) throw new ProvenanceError('provenance must name the endpoint or report');
  if (!p.licence?.trim()) throw new ProvenanceError('provenance must name the licence or contract');
  if (!p.retrievedAt || Number.isNaN(Date.parse(p.retrievedAt))) {
    throw new ProvenanceError('provenance must record when the data was retrieved');
  }
  if (
    !(MARKET_METRICS as readonly string[]).includes(o.metric) ||
    !provider.metrics.includes(o.metric)
  ) {
    throw new ProvenanceError(`metric ${o.metric} is not offered by ${provider.name}`);
  }
  if (!DECIMAL.test(o.value)) throw new ProvenanceError('value must be a reported decimal');
  if (!DATE.test(o.periodDate)) throw new ProvenanceError('periodDate must be YYYY-MM-DD');
  if (!o.marketKey.trim()) throw new ProvenanceError('marketKey is required');
}

/**
 * Store observations from an authorised provider with their provenance (market_data).
 * All-or-nothing: one bad observation rejects the batch. Re-fetches are idempotent.
 */
export async function recordObservations(
  tx: Transaction,
  tenantId: string,
  provider: MarketDataProvider,
  observations: MarketObservation[],
): Promise<{ stored: number }> {
  for (const o of observations) checkObservation(o, provider);
  if (observations.length === 0) return { stored: 0 };
  const rows = await tx
    .insert(marketData)
    .values(
      observations.map((o) => ({
        tenantId,
        provider: provider.key,
        marketKey: o.marketKey,
        metric: o.metric,
        periodDate: o.periodDate,
        value: o.value,
        currency: o.currency,
        fetchedAt: o.fetchedAt,
        provenance: o.provenance,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: marketData.id });
  return { stored: rows.length };
}
