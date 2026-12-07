import { NO_CAPABILITIES, type ChannelAdapter } from './types.js';

/**
 * An OTA we intend to support but cannot yet: no partner API access has been granted. It
 * declares no capabilities and implements no methods, so nothing can be enabled or called.
 * See the README in the adapter's folder for what is needed before implementation.
 */
export function otaPlaceholder(key: string, name: string, folder: string): ChannelAdapter {
  return {
    key,
    name,
    kind: 'ota_api',
    status: 'awaiting_partner_approval',
    capabilities: { ...NO_CAPABILITIES },
    connectable: false,
    credentialFields: [],
    webhookSignature: 'none',
    summary:
      'Not available: needs partner API approval. Use iCal (dates only) or enter bookings by hand meanwhile.',
    docs: `apps/api/src/channels/adapters/${folder}/README.md`,
  };
}
