// YouTube Data API v3 upload (resumable) and YouTube Analytics reads, with plain fetch.
import fs from 'node:fs';

export function youtubeConfigured() {
  return Boolean(process.env.YT_CLIENT_ID && process.env.YT_CLIENT_SECRET && process.env.YT_REFRESH_TOKEN);
}

export async function accessToken() {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.YT_CLIENT_ID,
      client_secret: process.env.YT_CLIENT_SECRET,
      refresh_token: process.env.YT_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  });
  if (!r.ok) throw new Error(`token refresh failed: ${r.status} ${await r.text()}`);
  return (await r.json()).access_token;
}

export async function uploadVideo({ file, title, description, tags, privacy = 'private', madeForKids = false, thumbnail }) {
  const token = await accessToken();
  const meta = {
    snippet: { title: title.slice(0, 100), description: description.slice(0, 4900), tags: (tags || []).slice(0, 15), categoryId: '27' },
    status: { privacyStatus: privacy, selfDeclaredMadeForKids: madeForKids, containsSyntheticMedia: false },
  };
  const size = fs.statSync(file).size;
  const init = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-length': String(size), 'x-upload-content-type': 'video/mp4' },
    body: JSON.stringify(meta),
  });
  if (!init.ok) throw new Error(`upload init failed: ${init.status} ${await init.text()}`);
  const loc = init.headers.get('location');
  const put = await fetch(loc, { method: 'PUT', headers: { 'content-type': 'video/mp4', 'content-length': String(size) }, body: fs.readFileSync(file) });
  if (!put.ok) throw new Error(`upload failed: ${put.status} ${await put.text()}`);
  const video = await put.json();
  if (thumbnail && fs.existsSync(thumbnail)) {
    // custom thumbnails need a verified channel; failure here is not a failed publish
    await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${video.id}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'image/png' },
      body: fs.readFileSync(thumbnail),
    }).catch(() => {});
  }
  return { post_id: video.id, url: `https://youtube.com/shorts/${video.id}` };
}

export async function videoMetrics(videoId, startDate, endDate) {
  const token = await accessToken();
  const q = new URLSearchParams({
    ids: 'channel==MINE',
    startDate,
    endDate,
    metrics: 'views,averageViewPercentage,averageViewDuration,likes,shares,comments,subscribersGained',
    filters: `video==${videoId}`,
  });
  const r = await fetch(`https://youtubeanalytics.googleapis.com/v2/reports?${q}`, { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`analytics ${r.status}: ${await r.text()}`);
  const j = await r.json();
  const row = j.rows?.[0] || [];
  const names = (j.columnHeaders || []).map((c) => c.name);
  return Object.fromEntries(names.map((n, i) => [n, row[i] ?? null]));
}
