// private-marker.mjs - the one definition of the "private-only" sidecar format, shared by the gateway
// (continuity/2026-12-01/service/gateway.mjs) and the offline operator helper (mark-private-volume.mjs).
//
// Layout under the data root:  private-only/<jobId>  containing exactly  "ht-private-only/1 <jobId>\n".
// Pure string helpers. No file access. Changing anything here changes what existing volumes mean.

export const JOB_ID_PATTERN = /^rj_[a-f0-9]{32}$/;
/** An owners/<jobId> file holds exactly this (the hash of the owner's session cookie), no newline. */
export const OWNER_HASH_PATTERN = /^[a-f0-9]{64}$/;
export const MARKER_FORMAT = 'ht-private-only/1';

export const markerBytes = (job) => MARKER_FORMAT + ' ' + job + '\n';
