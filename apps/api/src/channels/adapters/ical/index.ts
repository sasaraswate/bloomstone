import { NO_CAPABILITIES, type ChannelAdapter } from '../types.js';

/**
 * iCal stays a separate, calendar-only connector (ADR 0005). It is configured per unit
 * under Calendar → Sync (src/ical), not through channel accounts: it imports dates as
 * blocks and exports booked dates, and carries no reservations, guests, rates or
 * restrictions. Listed here so the capability matrix shows it.
 */
export const icalAdapter: ChannelAdapter = {
  key: 'ical',
  name: 'iCal (calendar-only)',
  kind: 'ical',
  status: 'calendar_only',
  // Read = import another site's calendar as blocks; write = publish our booked dates.
  capabilities: { ...NO_CAPABILITIES, readAvailability: true, writeAvailability: true },
  connectable: false,
  credentialFields: [],
  webhookSignature: 'none',
  summary:
    'Dates only, polled: no rates, guest details or booking IDs. Set up per unit in Calendar → Sync.',
  docs: 'docs/ICAL.md',
  // Implemented by IcalService (feed import/export), not through this interface.
  readAvailability: () => Promise.reject(new Error('use IcalService')),
  writeAvailability: () => Promise.reject(new Error('use IcalService')),
};
