import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/** Starting balance (EUR) the mock debits per message, as a decimal string like Vonage's. */
export const START_BALANCE = 10;
/** Per-message price the mock charges, as Vonage reports it (8 decimal places). */
export const MESSAGE_PRICE = 0.0333;
/** Network code the mock reports for every recipient. */
export const NETWORK = '23410';

/**
 * Vonage (Nexmo) SMS seed. The SMS API only sends, so there is nothing for the
 * adaptor to read back; two already-sent messages keep the store non-empty and
 * the running balance below its start value, as on a real account.
 */
export function seed(store: DataStore, _config: SystemConfig): void {
  const messages = [
    { 'message-id': '0A0000000123ABCD1', from: 'OpenFn', to: '447700900000', text: 'Welcome to the clinic', status: '0', 'message-price': MESSAGE_PRICE.toFixed(8), network: NETWORK },
    { 'message-id': '0A0000000123ABCD2', from: 'OpenFn', to: '447700900001', text: 'Your appointment is tomorrow', status: '0', 'message-price': MESSAGE_PRICE.toFixed(8), network: NETWORK },
  ];
  for (const m of messages) store.create('messages', m['message-id'], m);
}
