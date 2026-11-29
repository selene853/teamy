#!/usr/bin/env node
// Uploads a video to YouTube with the Data API v3 (resumable upload) and prints the URL.
// Usage: node scripts/youtube-upload.mjs <video> [--title "..."] [--description "..."] [--privacy unlisted|public|private]
// Needs YOUTUBE_CLIENT_SECRETS=/path/to/client_secret.json (OAuth client of type "Desktop app").
// The login token is cached in ~/.config/teamy/youtube-token.json, outside the repo.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';

const SCOPE = 'https://www.googleapis.com/auth/youtube.upload';
const TOKEN_FILE = join(homedir(), '.config', 'teamy', 'youtube-token.json');

function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

function parseArgs(argv) {
  const out = { privacy: 'unlisted' };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--title') out.title = argv[++i];
    else if (a === '--description') out.description = argv[++i];
    else if (a === '--privacy') out.privacy = argv[++i];
    else rest.push(a);
  }
  out.file = rest[0];
  return out;
}

async function loadClient() {
  const p = process.env.YOUTUBE_CLIENT_SECRETS;
  if (!p) fail('Set YOUTUBE_CLIENT_SECRETS to the path of your OAuth client_secret JSON.');
  const json = JSON.parse(await readFile(p, 'utf8'));
  const c = json.installed ?? json.web;
  if (!c?.client_id || !c?.client_secret) fail('client_secret JSON must be a "Desktop app" OAuth client.');
  return c;
}

async function tokenRequest(client, params) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: client.client_id, client_secret: client.client_secret, ...params }),
  });
  const body = await res.json();
  if (!res.ok) fail(`Token request failed: ${body.error_description ?? body.error}`);
  return body;
}

async function saveToken(t) {
  await mkdir(join(homedir(), '.config', 'teamy'), { recursive: true });
  await writeFile(TOKEN_FILE, JSON.stringify(t), { mode: 0o600 });
}

function browserLogin(client) {
  return new Promise((resolve, reject) => {
    const state = randomBytes(16).toString('hex');
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/') { res.writeHead(404).end(); return; }
      const ok = url.searchParams.get('state') === state && url.searchParams.get('code');
      res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/plain' });
      res.end(ok ? 'Signed in. You can close this tab.' : 'Sign-in failed.');
      server.close();
      if (!ok) return reject(new Error('Sign-in failed or state mismatch.'));
      try {
        const redirect = `http://127.0.0.1:${server.address().port}`;
        const t = await tokenRequest(client, {
          code: url.searchParams.get('code'),
          grant_type: 'authorization_code',
          redirect_uri: redirect,
        });
        resolve(t);
      } catch (e) { reject(e); }
    });
    server.listen(0, '127.0.0.1', () => {
      const redirect = `http://127.0.0.1:${server.address().port}`;
      const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      auth.search = new URLSearchParams({
        client_id: client.client_id, redirect_uri: redirect, response_type: 'code',
        scope: SCOPE, access_type: 'offline', prompt: 'consent', state,
      }).toString();
      console.error('Opening browser to sign in to Google...');
      execFile('open', [auth.toString()], () => console.error(`If nothing opened, visit:\n${auth}`));
    });
  });
}

async function getAccessToken(client) {
  let saved;
  try { saved = JSON.parse(await readFile(TOKEN_FILE, 'utf8')); } catch { /* first run */ }
  if (saved?.refresh_token) {
    const t = await tokenRequest(client, { grant_type: 'refresh_token', refresh_token: saved.refresh_token });
    return t.access_token;
  }
  const t = await browserLogin(client);
  await saveToken({ refresh_token: t.refresh_token });
  return t.access_token;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file) fail('Usage: youtube-upload.mjs <video> [--title ...] [--description ...] [--privacy unlisted|public]');
  if (!['unlisted', 'public', 'private'].includes(args.privacy)) fail('--privacy must be unlisted, public or private.');
  const size = (await stat(args.file).catch(() => fail(`File not found: ${args.file}`))).size;
  const client = await loadClient();
  const token = await getAccessToken(client);

  const type = args.file.toLowerCase().endsWith('.mov') ? 'video/quicktime' : 'video/*';
  const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(size),
      'X-Upload-Content-Type': type,
    },
    body: JSON.stringify({
      snippet: { title: (args.title ?? basename(args.file)).slice(0, 100), description: args.description ?? '' },
      status: { privacyStatus: args.privacy, selfDeclaredMadeForKids: false },
    }),
  });
  if (!init.ok) fail(`Could not start upload (${init.status}): ${await init.text()}`);
  const location = init.headers.get('location');
  if (!location) fail('YouTube did not return an upload URL.');

  console.error(`Uploading ${(size / 1e6).toFixed(1)} MB...`);
  const up = await fetch(location, {
    method: 'PUT',
    headers: { 'Content-Length': String(size), 'Content-Type': type },
    body: Readable.toWeb(createReadStream(args.file)),
    duplex: 'half',
  });
  if (!up.ok) fail(`Upload failed (${up.status}): ${await up.text()}`);
  const v = await up.json();
  console.log(`URL: https://www.youtube.com/watch?v=${v.id}`);
  console.log(`PRIVACY: ${v.status?.privacyStatus}`);
  if (v.status?.privacyStatus !== args.privacy) {
    console.log(`NOTE: requested ${args.privacy} but YouTube set ${v.status?.privacyStatus}.`);
  }
}

main().catch((e) => fail(e.message));
