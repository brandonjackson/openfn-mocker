import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * IBM Maximo seed. Maximo exposes business objects through OSLC "object
 * structures" (os) such as `mxasset` (assets) and `mxwo` (work orders). Records
 * here live in a store collection named after the object structure and are keyed
 * by their business key (assetnum / wonum) so the /oslc/os/<os>/<id> paths resolve
 * on first boot. Each carries a `href` like a real lean OSLC member.
 */

/** A relative lean-member href, e.g. /maximo/oslc/os/mxasset/A11430. */
function href(os: string, id: string): string {
  return `/maximo/oslc/os/${os}/${id}`;
}

export function seed(store: DataStore, _config: SystemConfig): void {
  const assets = [
    { assetnum: '11430', description: 'Centrifugal Pump 100 GPM', status: 'OPERATING', siteid: 'BEDFORD', location: 'BR300', assettype: 'PRODUCTION' },
    { assetnum: '13120', description: 'Cold Chain Refrigerator', status: 'OPERATING', siteid: 'NAIROBI', location: 'CLINIC-A', assettype: 'FIXED' },
  ];
  for (const a of assets) {
    store.create('mxasset', a.assetnum, { ...a, href: href('mxasset', a.assetnum) });
  }

  const workorders = [
    { wonum: '1001', description: 'Quarterly pump inspection', status: 'WAPPR', siteid: 'BEDFORD', assetnum: '11430', worktype: 'PM' },
    { wonum: '1002', description: 'Repair refrigerator compressor', status: 'APPR', siteid: 'NAIROBI', assetnum: '13120', worktype: 'CM' },
  ];
  for (const w of workorders) {
    store.create('mxwo', w.wonum, { ...w, href: href('mxwo', w.wonum) });
  }

  // Inventory (legacy MIF object structure mxinventory / MBO inventory), read by
  // the adaptor README's fetch({ endpoint: 'maxrest/rest/os/mxinventory' }) example.
  const inventory = [
    { itemnum: '01226', description: 'Mechanical seal, 1.5 in', location: 'CENTRAL', siteid: 'BEDFORD', curbal: 14, issueunit: 'EACH' },
    { itemnum: '0-0031', description: 'Vaccine carrier, 1.7 L', location: 'CLINIC-A', siteid: 'NAIROBI', curbal: 6, issueunit: 'EACH' },
  ];
  for (const i of inventory) store.create('mxinventory', i.itemnum, i);

  // Child objects of a work order, read through the record's related collection
  // (GET /maximo/oslc/os/mxwo/<wonum>/worklog) rather than embedded in the lean member.
  const worklogs = [
    { worklogid: '5001', recordkey: '1001', logtype: 'WORK', description: 'Seal leaking at the impeller housing', createby: 'MAXADMIN', createdate: '2026-11-02T09:15:00+03:00' },
    { worklogid: '5002', recordkey: '1001', logtype: 'CLIENTNOTE', description: 'Operator reports pressure drop on shift B', createby: 'WILSON', createdate: '2026-11-03T14:40:00+03:00' },
    { worklogid: '5003', recordkey: '1002', logtype: 'WORK', description: 'Compressor relay replaced', createby: 'MAXADMIN', createdate: '2026-11-05T11:05:00+03:00' },
  ];
  for (const w of worklogs) store.create('worklog', w.worklogid, w);

  // Attachment metadata (doclinks) of a record. Only the metadata list is served:
  // no adaptor function downloads attachment bytes.
  const doclinks = [
    { docinfoid: '7001', ownertable: 'WORKORDER', ownerid: '1001', document: 'PUMP-SOP', description: 'Pump inspection procedure', urltype: 'FILE', doctype: 'Attachments', fileName: 'pump-sop.pdf' },
  ];
  for (const d of doclinks) store.create('doclinks', d.docinfoid, d);
}
