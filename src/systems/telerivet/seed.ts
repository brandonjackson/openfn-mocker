import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * Telerivet seed. The only operation the adaptor can reach is "send a
 * message", which creates a new message on every call and reads nothing back,
 * so there is nothing to seed: this is a no-op that keeps the plugin shape
 * consistent with the other systems.
 */
export function seed(_store: DataStore, _config: SystemConfig): void {
  // no seed data: each send synthesises its own Message.
}
