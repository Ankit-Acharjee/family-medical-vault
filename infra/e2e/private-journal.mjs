import process from 'node:process';
import { lstatSync, writeFileSync, renameSync } from 'node:fs';

// Caller supplies operational fixture metadata only, never credentials or capabilities.
function infoAt(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    // Keep filesystem details out of value-free operator errors.
    // eslint-disable-next-line preserve-caught-error
    throw Error('LIVE_PRIVATE_JOURNAL');
  }
}
export function createPrivateJournal(path) {
  return {
    assertFresh() {
      if (infoAt(path) || infoAt(path + '.new'))
        throw Error('LIVE_PRIOR_RUN_REQUIRES_REVIEW');
    },
    write(value) {
      const info = infoAt(path);
      if (info) {
        if (
          !info.isFile() ||
          info.isSymbolicLink() ||
          (info.mode & 0o077) !== 0 ||
          (process.getuid && info.uid !== process.getuid())
        )
          throw Error('LIVE_PRIVATE_JOURNAL');
      }
      writeFileSync(path + '.new', JSON.stringify(value), {
        flag: 'wx',
        mode: 0o600,
      });
      renameSync(path + '.new', path);
    },
  };
}
const uploadFields = ['title', 'mimeType', 'bytes', 'sha256', 'idempotencyKey'];
/** Whitelist observed upload fields; other request properties are never journaled. */
export function uploadJournalEntry(body) {
  if (
    typeof body?.idempotencyKey !== 'string' ||
    body.idempotencyKey.length < 1 ||
    body.idempotencyKey.length > 256
  )
    throw Error('LIVE_PRIVATE_JOURNAL');
  return Object.fromEntries(uploadFields.map((key) => [key, body[key]]));
}
