import type { DataStore } from '../../store.js';
import { makeId, nowIso } from './seed.js';

/** Helpers shared by the Flutterwave route modules. */

export type Rec = Record<string, any>;

/** Flutterwave success envelope; the adaptor unwraps `.data`. */
export function ok(data: any, message: string): Rec {
  return { status: 'success', message, data };
}

/** Flutterwave's v4 error envelope (`{ status: 'failed', error: { type, code, message, validation_errors } }`). */
export function fail(type: string, code: string, message: string, validation: { field_name: string; message: string }[] = []): Rec {
  return { status: 'failed', error: { type, code, message, validation_errors: validation } };
}

/** An error a route throws; the plugin's error handler answers it. */
export class FlutterwaveError extends Error {
  readonly body: Rec;
  constructor(readonly status: number, type: string, code: string, message: string, validation: { field_name: string; message: string }[] = []) {
    super(message);
    this.body = fail(type, code, message, validation);
  }
}

export function notFound(what: string): FlutterwaveError {
  return new FlutterwaveError(404, 'RESOURCE_NOT_FOUND', '10404', `${what} not found`);
}

export function notValid(field: string, message: string): FlutterwaveError {
  return new FlutterwaveError(400, 'REQUEST_NOT_VALID', '10400', 'Request is not valid', [{ field_name: field, message }]);
}

/** Reject a body missing any of the named (dotted) fields. */
export function requireFields(body: Rec, ...fields: string[]): void {
  const missing = fields.filter((f) => {
    const v = f.split('.').reduce<any>((n, k) => n?.[k], body);
    return v === undefined || v === null || v === '';
  });
  if (missing.length) {
    throw new FlutterwaveError(400, 'REQUEST_NOT_VALID', '10400', 'Request is not valid', missing.map((f) => ({ field_name: f, message: 'must not be null' })));
  }
}

/** Newest first, narrowed by the query parameters that name a field and by `from`/`to`. */
export function select(rows: Rec[], q: Rec, fields: string[], dateField = 'created_datetime'): Rec[] {
  for (const f of ['from', 'to']) {
    if (q[f] !== undefined && !/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})$/.test(String(q[f]).replace(' ', '+'))) throw notValid(f, 'invalid format');
  }
  const time = (v: any): number => Date.parse(String(v).replace(' ', '+'));
  return rows
    .filter((r) =>
      fields.every((f) => q[f] === undefined || String(r[f]).toLowerCase() === String(q[f]).toLowerCase()) &&
      (q.from === undefined || time(r[dateField]) >= time(q.from)) &&
      (q.to === undefined || time(r[dateField]) <= time(q.to))
    )
    .reverse()
    .sort((a, b) => time(b[dateField]) - time(a[dateField]));
}

function sizeOf(q: Rec): number {
  const size = q.size === undefined ? 10 : Number(q.size);
  if (!Number.isInteger(size) || size < 1) throw notValid('size', 'must be greater than or equal to 1');
  return size;
}

/** A page-numbered listing: `data` plus `meta.page_info`. */
export function paged(rows: Rec[], q: Rec, message: string): Rec {
  const size = sizeOf(q);
  const page = q.page === undefined ? 1 : Number(q.page);
  if (!Number.isInteger(page) || page < 1) throw notValid('page', 'must be greater than or equal to 1');
  return {
    ...ok(rows.slice((page - 1) * size, page * size), message),
    meta: { page_info: { total: rows.length, current_page: page, total_pages: Math.max(1, Math.ceil(rows.length / size)) } },
  };
}

/** A cursor listing: `data.cursor` plus the rows under `key`. Cursors are opaque offsets. */
export function cursored(rows: Rec[], q: Rec, key: string, message: string): Rec {
  const size = sizeOf(q);
  const cursor = q.next ?? q.previous;
  const start = cursor === undefined ? 0 : Number(Buffer.from(String(cursor), 'base64url').toString().replace(/^o:/, ''));
  if (!Number.isInteger(start) || start < 0) throw new FlutterwaveError(400, 'INVALID_CURSOR', '210400', 'The provided pagination cursor is invalid.');
  const encode = (n: number): string => Buffer.from(`o:${n}`).toString('base64url');
  const more = rows.length > start + size;
  return ok(
    {
      cursor: {
        ...(more ? { next: encode(start + size) } : {}),
        ...(start > 0 ? { previous: encode(Math.max(0, start - size)) } : {}),
        limit: size,
        total: rows.length,
        has_more_items: more,
      },
      [key]: rows.slice(start, start + size),
    },
    message
  );
}

export const round = (n: number, places = 2): number => Math.round(n * 10 ** places) / 10 ** places;

/** Move a wallet balance and write the line `GET /wallets/statement` lists. */
export function postToWallet(store: DataStore, entry: { currency: string; amount: number; type: string; remarks: string; reference?: string; transfer?: Rec; at?: string }): void {
  const wallet = store.get('wallet_balances', entry.currency) ?? { currency: entry.currency, available_balance: 0 };
  const before = wallet.available_balance;
  const after = round(before + entry.amount);
  store.replace('wallet_balances', entry.currency, { ...wallet, available_balance: after });
  const value = round(Math.abs(entry.amount));
  store.create('wallet_transactions', undefined, {
    transaction_direction: entry.amount < 0 ? 'debit' : 'credit',
    amount: { value, currency: entry.currency },
    balance: { currency: entry.currency, before, after },
    reference: entry.reference ?? makeId('stmt'),
    remarks: entry.remarks,
    sent_amount: { value, currency: entry.currency },
    transaction_type: entry.type,
    transaction_date: entry.at ?? nowIso(),
    ...(entry.transfer ? { transfer: structuredClone(entry.transfer) } : {}),
  });
}
