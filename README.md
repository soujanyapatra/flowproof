# FlowProof website

Accounts (username + password), shared projects, test cases, suites and run reports.
Deploys to Vercel with a free Neon Postgres database. Recording and running tests is done by the
FlowProof Chrome extension, which signs in to this website with the same account.

```
Browser ── website (Vercel) ── Neon Postgres
   └── FlowProof extension ──┘   (records / runs tests, uploads tests and reports)
```

## Deploy (about 15 minutes)

### 1. Import the repository in Vercel
In Vercel choose **Add New > Project**, import this GitHub repository and keep the defaults (no build command,
no Root Directory change).

### 2. Create the database (free)
Pick one:
- **Through Vercel:** project > **Storage** > **Marketplace** > **Neon** > create. Vercel adds `DATABASE_URL` for you.
  (Accounts created this way stay on Neon's older free limits, about 0.5 GB.)
- **Directly on neon.com:** sign up, create a project, copy the connection string
  (`postgresql://...neon.tech/...?sslmode=require`) and add it in Vercel as `DATABASE_URL`.

Tables are created automatically on the first request. Check the current free limits on the Neon dashboard.

### 3. Add three environment variables in Vercel (Settings > Environment Variables)
| Name | Value |
|---|---|
| `AUTH_SECRET` | a long random string (32+ characters), for example the output of `openssl rand -base64 32` |
| `SECRETS_KEY` | another long random string. It encrypts the passwords typed in recorded tests. **Never change it later**, or stored passwords can no longer be read |
| `INVITE_CODE` | the code people must enter to create an account. Share it only with your team |

Then **Redeploy**. Open `https://your-project.vercel.app/api/health`: it should say `"ok": true`.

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
Set `DATABASE_URL` first to use Neon instead of the local database.

## Limits to know
- Everyone with the invite code can create an account; only project owners can add members to a project.
- The free database stops accepting writes when full. Delete old reports or upgrade.
- Vercel limits a request body to about 4.5 MB. Tests and screenshots are far smaller.
# flowproof
