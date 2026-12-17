# FlowProof website

Accounts (username + password), shared projects, test cases, suites and run reports.
Deploys to Vercel with a free Supabase (or Neon) Postgres database. Recording and running tests is done by the
FlowProof Chrome extension, which signs in to this website with the same account.

```
Browser ── website (Vercel) ── Postgres (Supabase)
   └── FlowProof extension ──┘   (records / runs tests, uploads tests and reports)
```

## Deploy (about 15 minutes)

### 1. Import the repository in Vercel
In Vercel choose **Add New > Project**, import this GitHub repository and keep the defaults (no build command,
no Root Directory change).

### 2. Create the database in Supabase (free)
1. Go to **supabase.com**, sign in, and choose **New project**. Give it a name (for example `flowproof`), generate a
   **database password and save it somewhere**, and pick the region closest to your Vercel functions (Vercel's default
   is Washington D.C., so choose **East US**). The free plan is enough.
2. Wait until the project says it is ready (about two minutes).
3. Click **Connect** at the top of the project, choose **Transaction pooler**, and copy the connection string. It looks like:
   ```
   postgresql://postgres.<project-ref>:[YOUR-PASSWORD]@aws-0-<region>.pooler.supabase.com:6543/postgres
   ```
   Replace `[YOUR-PASSWORD]` with your database password. If the password contains characters such as `@`, `:` or `/`,
   reset it in **Project Settings > Database** to letters and numbers only.
4. **Use the Transaction pooler string (port 6543), not the "Direct connection" one.** Vercel can only connect over IPv4, and the
   direct connection is IPv6-only on the free plan.

You do not run any SQL: the tables are created automatically on the first request, with row level security turned on.
You also do not need Supabase's API keys, Auth or Storage, and the `service_role` key must never be used here.

*(Using Neon instead? Copy its connection string; the app detects Neon automatically. Using Vercel's Supabase or Neon
integration? It adds `POSTGRES_URL`, which the app also accepts.)*

### 3. Add four environment variables in Vercel (Settings > Environment Variables)
| Name | Value |
|---|---|
| `DATABASE_URL` | the Supabase **Transaction pooler** connection string from step 2 |
| `AUTH_SECRET` | a long random string (32+ characters), for example the output of `openssl rand -base64 32` |
| `SECRETS_KEY` | another long random string. It encrypts the passwords typed in recorded tests. **Never change it later**, or stored passwords can no longer be read |
| `INVITE_CODE` | the code people must enter to create an account. Share it only with your team |

Then **Redeploy**. Open `https://your-project.vercel.app/api/health`: it should say `"ok": true` and `"db": "postgres"`.
In Supabase, **Table Editor** should now list 8 tables (`users`, `projects`, `tests`, ...).

**If health says `"ok": false`:** the `error` field tells why. The usual causes are a wrong password, the Direct connection
string instead of the Transaction pooler one, or a space copied into the variable. After fixing it, redeploy.

**Free plan pausing:** Supabase pauses a free project that has no activity for about a week. A daily request to `/api/health`
(configured in `vercel.json`) is there to keep it active, but Supabase does not promise that this counts as activity.
If the site ever shows a database error, open the Supabase dashboard and press **Restore project**; your data is kept.

### 4. Create your account
Open the site, choose **Create an account**, enter the invite code. The first account created becomes the admin.
Create a project, then add teammates in **Settings > Members** (they sign up first with the invite code).

### 5. Install the extension (everyone who records or runs tests)
1. Unzip `flowproof-extension.zip`, open `chrome://extensions`, turn on **Developer mode**, **Load unpacked**, choose the `extension` folder.
2. Click the FlowProof extension icon, enter the website address (`https://your-project.vercel.app`) and your
   username and password, press **Connect**.
3. On the website, **Record test** and **Run** now control the extension. Use the same address you connected with.

## Passwords
There is no self-service reset. If someone forgets their password, the admin sets a new one:

```
DATABASE_URL="postgresql://..." node scripts/reset-password.mjs <username> <new-password>
```
Run it on your computer after `npm install`. Failed logins are limited to 10 per 15 minutes per username.

## What is stored
- Passwords: bcrypt hashes only.
- Passwords typed in recorded tests: AES-256-GCM encrypted with `SECRETS_KEY`. They are decrypted only for project
  members who run the test. Use test accounts, never real ones.
- Reports: the latest 25 per project. Screenshots are kept only for failed tests, to stay inside the free database size.
- Exports do not contain typed passwords.

## Run it on your computer
```
npm install
npm run dev        # http://localhost:3000, invite code "dev-invite", data in ./.data (a local Postgres)
npm test           # API tests against a real in-process Postgres
```
Set `DATABASE_URL` first to use Supabase or Neon instead of the local database. `npm run test:pg` runs the API tests through the standard Postgres driver.

## Limits to know
- Everyone with the invite code can create an account; only project owners can add members to a project.
- The free database stops accepting writes when full. Delete old reports or upgrade.
- Vercel limits a request body to about 4.5 MB. Tests and screenshots are far smaller.
# flowproof
