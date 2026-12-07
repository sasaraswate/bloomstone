/**
 * Feature entitlements (playbook Prompt 13). A plan's `features` column maps these keys to
 * true/false; a super-admin edits them. Only features that exist in the product are listed,
 * and each one is enforced by the API (AccessGuard, @RequireFeature), not only hidden.
 * Limits on properties, units and users are separate columns, enforced by the database.
 */
export const FEATURES = {
  market_intelligence: {
    label: 'Market intelligence',
    description: 'Competitor rates, market snapshots and the rate-shopping provider settings.',
  },
  channel_manager: {
    label: 'OTA channel connections',
    description: 'Connecting OTA accounts through approved APIs (iCal stays on every plan).',
  },
} as const;

export type FeatureKey = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[];

/** Missing keys mean "not included": a new feature is off until a super-admin turns it on. */
export function hasFeature(features: unknown, key: FeatureKey): boolean {
  return (
    typeof features === 'object' &&
    features !== null &&
    (features as Record<string, unknown>)[key] === true
  );
}

/** Normalise stored features to exactly the known keys. */
export function featureMap(features: unknown): Record<FeatureKey, boolean> {
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, hasFeature(features, k)])) as Record<
    FeatureKey,
    boolean
  >;
}
