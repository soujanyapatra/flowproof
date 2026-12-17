// The database address is read tolerantly: passwords may contain / # ? @ : % and the address may have quotes or spaces.
import { parseDatabaseUrl } from '../lib/db.js';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const p = parseDatabaseUrl;
let r = p('postgresql://postgres.abcdefghij:Abc12345xyz@aws-0-ap-south-1.pooler.supabase.com:6543/postgres');
ok(r && r.user === 'postgres.abcdefghij' && r.password === 'Abc12345xyz' && r.host === 'aws-0-ap-south-1.pooler.supabase.com' && r.port === '6543' && r.database === 'postgres', 'a normal Supabase pooler address is read correctly');
for (const pw of ['8/abc', '8#abc', '8?abc', 'p@ss', 'a:b:c', 'Pa$$w/0r#d?x@y', '8']) {
  r = p(`postgresql://postgres.abcdefghij:${pw}@aws-0-eu-west-1.pooler.supabase.com:6543/postgres`);
  ok(r && r.password === pw && r.host === 'aws-0-eu-west-1.pooler.supabase.com' && r.port === '6543' && r.user === 'postgres.abcdefghij', `a password containing "${pw}" is read correctly`);
}
r = p('postgresql://postgres.abcdefghij:p%40ss%2Fw%23rd@aws-0-us-east-1.pooler.supabase.com:6543/postgres');
ok(r && r.password === 'p@ss/w#rd', 'an already URL-encoded password is decoded');
r = p('  "postgresql://u:pw@host.example.com:5432/db"  ');
ok(r && r.user === 'u' && r.host === 'host.example.com', 'quotes and spaces around the value are ignored');
r = p('postgres://u:pw@ep-cool-123.us-east-2.aws.neon.tech/neondb?sslmode=require');
ok(r && r.database === 'neondb' && r.port === '5432' && /neon\.tech$/.test(r.host), 'a Neon address with a query string is read correctly');
ok(p('postgresql://postgres:8') === null, 'an address with no @ (cut off) is rejected, not misread');
ok(p('https://example.com') === null && p('') === null, 'other values are rejected');
console.log(fails ? `${fails} FAILURE(S)` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
