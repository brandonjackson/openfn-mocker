import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';
import { exampleJpg } from '../shared/attachments.js';

/**
 * UNICEF InForm seed (InForm runs Ona's onadata, so records use its shapes:
 * numeric formid / _id / attachment ids, plain arrays for list endpoints). One deployed form plus a couple of
 * submissions so getForms / getSubmissions return data on boot, one media
 * (attachment) record so getAttachmentMetadata resolves, and a matching `files`
 * record carrying the real attachment bytes so downloadAttachment resolves. The
 * bytes reuse the shared dummy JPEG (see src/systems/shared/attachments.ts).
 * Submissions carry Ona's metadata fields too: `_tags` (the labels the
 * data/:pk/:dataid/labels endpoints read and write), `_geolocation` as
 * [latitude, longitude] (what forms/:pk/bbox is computed from) and
 * `_attachments`.
 */

const HOST = 'https://data.inform.unicef.org';

export function nowIso(): string {
  return new Date().toISOString();
}

export function seed(store: DataStore, _config: SystemConfig): void {
  const forms = [
    {
      formid: 6225,
      id_string: 'household_survey',
      title: 'Household Survey',
      name: 'Household Survey',
      url: 'https://data.inform.unicef.org/api/v1/forms/6225',
      owner: 'https://data.inform.unicef.org/api/v1/users/unicef',
      downloadable: true,
      num_of_submissions: 2,
      instances_with_geopoints: true,
      date_created: nowIso(),
    },
  ];
  for (const f of forms) store.create('forms', String(f.formid), f);

  const media = [
    {
      id: 621985,
      url: `${HOST}/api/v1/media/621985`,
      filename: 'photo.jpg',
      mimetype: 'image/jpeg',
      field_xpath: 'photo',
      instance: 7783155,
      xform: 6225,
      download_url: `${HOST}/api/v1/files/621985?filename=photo.jpg`,
      small_download_url: `${HOST}/api/v1/files/621985?filename=photo.jpg&suffix=small`,
      medium_download_url: `${HOST}/api/v1/files/621985?filename=photo.jpg&suffix=medium`,
    },
  ];
  for (const m of media) store.create('media', String(m.id), m);

  const common = { _xform_id: 6225, _xform_id_string: 'household_survey', _status: 'submitted_via_web', _submitted_by: 'unicef', _notes: [] };
  const submissions = [
    {
      ...common, _id: 7783155, _uuid: '3f6b1a52-6f0e-4c0b-9a6e-5d1c2b7a9e01', _submission_time: nowIso(),
      _tags: ['verified'], _geolocation: [8.4657, -13.2317], _attachments: media, _media_count: 1, _total_media: 1,
      name: 'Ada', age: 36, district: 'Western Area', photo: 'photo.jpg',
    },
    {
      ...common, _id: 7783156, _uuid: '9c2d4e7f-1b3a-4f5d-8e6c-0a9b8c7d6e02', _submission_time: nowIso(),
      _tags: [], _geolocation: [7.9552, -11.7383], _attachments: [], _media_count: 0, _total_media: 0,
      name: 'Grace', age: 41, district: 'Bo',
    },
  ];
  for (const s of submissions) store.create('submissions', String(s._id), s);

  // Downloadable attachment bytes, keyed by the same id as the media metadata.
  // downloadAttachment('621985') reads GET files/:id (which redirects to the
  // bytes) and returns them; the bytes reuse the shared dummy JPEG.
  store.create('files', '621985', {
    id: '621985',
    filename: 'photo.jpg',
    mimetype: exampleJpg.mimeType,
    size: exampleJpg.size,
    base64: exampleJpg.base64,
  });
}
