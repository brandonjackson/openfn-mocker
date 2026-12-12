import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * ChatGPT seed. Both endpoints the adaptor reaches are stateless here (each
 * request generates a fresh response, and the adaptor has no way to read a
 * stored one back), so there is nothing to seed: this is a no-op that keeps
 * the plugin shape consistent with the other systems.
 */
export function seed(_store: DataStore, _config: SystemConfig): void {
  // no seed data: responses are synthesised per request.
}
