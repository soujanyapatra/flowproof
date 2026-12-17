// Admin tool: set a new password for a user (there is no self-service reset).
//   DATABASE_URL="postgres://..." node scripts/reset-password.mjs <username> <new-password>
import { getDb, closeDb } from '../lib/db.js';
import { hashPassword } from '../lib/auth.js';

const [username, password] = process.argv.slice(2);
if (!username || !password || password.length < 8) {
  console.error('Usage: DATABASE_URL=... node scripts/reset-password.mjs <username> <new-password (8+ characters)>');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL to your Neon connection string first.');
  process.exit(1);
}
const db = await getDb();
const rows = await db.query('UPDATE users SET password_hash = $2 WHERE username = $1 RETURNING username', [username.toLowerCase(), await hashPassword(password)]);
console.log(rows.length ? `Password updated for ${rows[0].username}.` : `No user named "${username}".`);
await db.query('DELETE FROM login_attempts WHERE username = $1', [username.toLowerCase()]);
await closeDb();
process.exit(rows.length ? 0 : 1);
