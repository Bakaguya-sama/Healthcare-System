import { MongoClient, type Db, type ObjectId } from 'mongodb';
import { loadDatabaseEnvironment } from '../database/load-database-environment';
import { decryptPushToken, decryptPushTokenWithCurrentKey, encryptPushToken, pushTokenHash } from '../infrastructure/notification/push-token.crypto';

type DeviceCredential = { _id: ObjectId; tokenHash: string; tokenCiphertext: string };

// All writers must already use the new primary key before running this tool.
export async function rotatePushTokenKey(db: Db) {
  const devices = db.collection<DeviceCredential>('userdevices');
  let rotated = 0;
  let conflicted = 0;
  for await (const row of devices.find({}, { projection: { tokenHash: 1, tokenCiphertext: 1 } })) {
    try {
      const token = decryptPushTokenWithCurrentKey(row.tokenCiphertext);
      if (pushTokenHash(token) !== row.tokenHash) throw new Error('PUSH_TOKEN_HASH_MISMATCH');
      continue;
    } catch (error) {
      if (error instanceof Error && error.message === 'PUSH_TOKEN_HASH_MISMATCH') throw error;
      /* Attempt the configured previous key below. */
    }
    const token = decryptPushToken(row.tokenCiphertext);
    if (pushTokenHash(token) !== row.tokenHash) throw new Error('PUSH_TOKEN_HASH_MISMATCH');
    const replacement = encryptPushToken(token);
    if (decryptPushTokenWithCurrentKey(replacement) !== token) throw new Error('PUSH_TOKEN_ROTATION_VERIFY_FAILED');
    const result = await devices.updateOne(
      { _id: row._id, tokenHash: row.tokenHash, tokenCiphertext: row.tokenCiphertext },
      { $set: { tokenCiphertext: replacement } },
    );
    if (result.modifiedCount === 1) rotated++;
    else conflicted++;
  }
  let remaining = 0;
  for await (const row of devices.find({}, { projection: { tokenCiphertext: 1 } })) {
    try { decryptPushTokenWithCurrentKey(row.tokenCiphertext); }
    catch { remaining++; }
  }
  return { rotated, conflicted, remaining };
}

async function main() {
  loadDatabaseEnvironment();
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI_REQUIRED');
  if (!process.env.PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY) throw new Error('PUSH_TOKEN_PREVIOUS_KEY_REQUIRED');
  if (!/^[a-f\d]{64}$/i.test(process.env.PUSH_TOKEN_ENCRYPTION_KEY ?? '') ||
      !/^[a-f\d]{64}$/i.test(process.env.PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY) ||
      process.env.PUSH_TOKEN_ENCRYPTION_KEY!.toLowerCase() === process.env.PUSH_TOKEN_PREVIOUS_ENCRYPTION_KEY.toLowerCase())
    throw new Error('PUSH_TOKEN_ROTATION_KEYS_INVALID');
  const client = new MongoClient(process.env.MONGODB_URI);
  await client.connect();
  try {
    const result = await rotatePushTokenKey(client.db());
    console.log(`push token rotation: rotated=${result.rotated} conflicted=${result.conflicted} remaining=${result.remaining}`);
    if (result.conflicted || result.remaining) throw new Error('PUSH_TOKEN_ROTATION_INCOMPLETE_RETRY');
  } finally { await client.close(); }
}

if (require.main === module) {
  void main().catch(() => { console.error('PUSH_TOKEN_ROTATION_FAILED'); process.exitCode = 1; });
}
