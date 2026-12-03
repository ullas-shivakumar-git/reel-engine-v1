#!/usr/bin/env node
// One-off: get a YouTube refresh token via the loopback OAuth flow.
// Needs YT_CLIENT_ID and YT_CLIENT_SECRET (OAuth client type "Desktop app") in .env.
import http from 'node:http';
import { config } from '../src/core/config.js';

config(); // loads .env
const { YT_CLIENT_ID: id, YT_CLIENT_SECRET: secret } = process.env;
if (!id || !secret) {
  console.error('Set YT_CLIENT_ID and YT_CLIENT_SECRET in .env first.');
  process.exit(1);
}
const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/yt-analytics.readonly'];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const code = url.searchParams.get('code');
  if (!code) return res.end('No code.');
  const redirect = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: redirect, grant_type: 'authorization_code' }),
  });
  const j = await r.json();
  res.end(j.refresh_token ? 'Done. You can close this tab.' : 'Failed; see terminal.');
  if (j.refresh_token) console.log(`\nAdd this line to .env:\nYT_REFRESH_TOKEN=${j.refresh_token}\n`);
  else console.error(j);
  server.close();
});
server.listen(0, '127.0.0.1', () => {
  const redirect = `http://127.0.0.1:${server.address().port}`;
  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  auth.search = new URLSearchParams({ client_id: id, redirect_uri: redirect, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent' });
  console.log('Open this URL in your browser and approve:\n\n' + auth.href);
});
