/**
 * Reads the newest Atlassian email-OTP verification code from the test Gmail
 * account via the Gmail API and writes it into .auth/otp.txt, where the
 * running jiraLogin helper picks it up and submits it into the live login
 * transaction.
 *
 * Usage:
 *   node tools/fetch-otp.js auth   — one-time OAuth consent; stores the
 *                                    refresh token in .auth/gmail-oauth.json
 *   node tools/fetch-otp.js        — fetches the newest OTP and writes otp.txt
 *
 * One-time Google Cloud setup (see README/instructions):
 *   project → enable Gmail API → OAuth consent screen (external, test user:
 *   jiratestssp@gmail.com) → OAuth client (Desktop) → put client_id and
 *   client_secret into .auth/gmail-oauth.json:
 *   { "client_id": "...", "client_secret": "..." }
 *
 * No npm dependencies: token exchange and the Gmail API are plain HTTPS.
 */
const http = require('node:http');
const { readFile, writeFile, mkdir } = require('node:fs/promises');

const OAUTH_STORE = '.auth/gmail-oauth.json';
const OTP_FILE_PATH = '.auth/otp.txt';
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

// Atlassian codes are 6 chars, uppercase letters/digits (e.g. SKKZJU).
const OTP_REGEX = /\b[A-Z0-9]{6}\b/g;
const OTP_BLOCKLIST = new Set(['CHROME', 'VERIFY', 'SIGNIN']);

async function loadStore() {
  try {
    return JSON.parse(await readFile(OAUTH_STORE, 'utf8'));
  } catch {
    return null;
  }
}

async function saveStore(store) {
  await mkdir('.auth', { recursive: true });
  await writeFile(OAUTH_STORE, JSON.stringify(store, null, 2), 'utf8');
}

function requireClient(store) {
  if (!store?.client_id || !store?.client_secret) {
    console.error(
      `Missing client credentials in ${OAUTH_STORE}.\n` +
        'Create a Desktop OAuth client in Google Cloud (Gmail API enabled) and write:\n' +
        '{ "client_id": "...", "client_secret": "..." }',
    );
    process.exit(2);
  }
}

/** One-time consent: loopback redirect, stores the refresh token. */
async function authFlow() {
  const store = await loadStore();
  requireClient(store);

  const server = http.createServer();
  const port = await new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(server.address().port)),
  );
  const redirectUri = `http://127.0.0.1:${port}`;

  const authUrl =
    'https://accounts.google.com/o/oauth2/v2/auth?' +
    new URLSearchParams({
      client_id: store.client_id,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      login_hint: 'jiratestssp@gmail.com',
    });
  // Print the URL — the outer shell opens it in the browser via
  // Start-Process (reliable foreground window, no shell-parsing issues).
  console.log(`CONSENT_URL=${authUrl}`);

  const code = await new Promise((resolve, reject) => {
    server.on('request', (req, res) => {
      const url = new URL(req.url, redirectUri);
      const c = url.searchParams.get('code');
      const err = url.searchParams.get('error');
      res.end('Consent received — you can close this tab.');
      if (c) resolve(c);
      else reject(new Error(`consent failed: ${err ?? 'no code in redirect'}`));
    });
    setTimeout(() => reject(new Error('consent timed out (5 min)')), 300_000);
  });
  server.close();

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: store.client_id,
      client_secret: store.client_secret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const tokens = await resp.json();
  if (!tokens.refresh_token) {
    console.error('No refresh token in response:', tokens);
    process.exit(3);
  }
  store.refresh_token = tokens.refresh_token;
  await saveStore(store);
  console.log(`Refresh token saved to ${OAUTH_STORE}. OTP reading is now fully automatic.`);
}

async function getAccessToken(store) {
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: store.client_id,
      client_secret: store.client_secret,
      refresh_token: store.refresh_token,
      grant_type: 'refresh_token',
    }),
  });
  const tokens = await resp.json();
  if (!tokens.access_token) {
    console.error('Refresh-token exchange failed:', tokens);
    process.exit(4);
  }
  return tokens.access_token;
}

const decodePart = (data) =>
  Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

function extractText(payload, preferPlain) {
  const out = [];
  const walk = (p) => {
    if (p.body?.data) {
      const mime = p.mimeType ?? '';
      if (!preferPlain || mime === 'text/plain') out.push(decodePart(p.body.data));
    }
    for (const child of p.parts ?? []) walk(child);
  };
  walk(payload);
  return out.join('\n');
}

function findCode(text) {
  // Strip HTML tags if this came from an HTML part (hex colors like FFFFFF
  // would otherwise match the 6-char regex).
  const cleaned = text.replace(/<[^>]*>/g, ' ');
  // Atlassian renders the OTP alone on its own line in a large font —
  // prefer that shape over random 6-char uppercase words in the copy.
  const soloLine = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => /^[A-Z0-9]{6}$/.test(l) && !OTP_BLOCKLIST.has(l));
  if (soloLine) return soloLine;
  const matches = cleaned.match(OTP_REGEX) ?? [];
  return matches.find((m) => !OTP_BLOCKLIST.has(m));
}

async function fetchNewestOtp() {
  const store = await loadStore();
  requireClient(store);
  if (!store.refresh_token) {
    console.error('No refresh token yet — run: node tools/fetch-otp.js auth');
    process.exit(5);
  }
  const accessToken = await getAccessToken(store);
  const headers = { authorization: `Bearer ${accessToken}` };

  // Only mails arriving AFTER this fetcher started count: each Atlassian
  // login transaction emails a NEW code, so an older mail is always invalid.
  // 30s grace covers clock skew / delivery lag.
  const acceptAfter = Date.now() - 30_000;

  // in:anywhere — Gmail search skips Spam/Trash by default, and fresh
  // accounts often get the Atlassian verification mail filtered into Spam.
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    const listResp = await fetch(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages?' +
        new URLSearchParams({
          q: 'from:atlassian.com newer_than:1h in:anywhere',
          maxResults: '10',
        }),
      { headers },
    );
    const list = await listResp.json();
    for (const msg of list.messages ?? []) {
      const msgResp = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msg.id}?format=full`,
        { headers },
      );
      const full = await msgResp.json();
      if (Number(full.internalDate ?? 0) < acceptAfter) {
        continue; // stale transaction
      }
      const subject =
        (full.payload?.headers ?? []).find(
          (h) => h.name.toLowerCase() === 'subject',
        )?.value ?? '';

      const plain = extractText(full.payload, true);
      const html = extractText(full.payload, false);
      const code = findCode(plain) ?? findCode(html);
      if (code) {
        await mkdir('.auth', { recursive: true });
        await writeFile(OTP_FILE_PATH, code, 'utf8');
        console.log(`OTP written to ${OTP_FILE_PATH}: ${code} (subject: ${subject})`);
        return;
      }
    }
    console.log('no fresh Atlassian verification mail yet — retrying in 5s');
    await new Promise((r) => setTimeout(r, 5_000));
  }
  console.error('NO OTP FOUND in the mailbox within 90s');
  process.exit(6);
}

const mode = process.argv[2];
if (mode === 'auth') {
  authFlow().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  fetchNewestOtp().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
