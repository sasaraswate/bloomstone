/**
 * Costs charged by third parties, shown on the billing page SEPARATELY from the Bloomstone
 * subscription fee (playbook Prompt 13). None of these are collected by Bloomstone. Amounts
 * are indicative; the provider's own price list and the customer's contract with it decide.
 */
export interface ThirdPartyCost {
  service: string;
  paidTo: string;
  cost: string;
  when: string;
}

export const THIRD_PARTY_COSTS: ThirdPartyCost[] = [
  {
    service: 'Online payment of the subscription (Razorpay)',
    paidTo: 'Razorpay, deducted from each payment Bloomstone receives',
    cost: 'A fee per successful payment plus GST on the fee, per Razorpay’s price list',
    when: 'Only when paid plans go live. Test mode costs nothing.',
  },
  {
    service: 'OTA bookings (Airbnb, Booking.com, Agoda, MakeMyTrip…)',
    paidTo: 'The OTA, under your own contract with it',
    cost: 'The OTA’s commission on each booking (recorded on the booking, never charged by Bloomstone)',
    when: 'Per booking you take on that OTA',
  },
  {
    service: 'Email sending through your own mail account (Gmail, Google Workspace, SMTP)',
    paidTo: 'Your email provider',
    cost: 'Your existing mail plan; Bloomstone adds nothing',
    when: 'Only if you connect your own SMTP',
  },
  {
    service: 'Market-rate data providers',
    paidTo: 'The data provider',
    cost: 'None connected. Any provider would be added only after you approve its cost.',
    when: 'Not used today',
  },
];
