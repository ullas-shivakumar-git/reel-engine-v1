// Trend Engine offline: fake sources, fake Wikipedia, fake AI pick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.ACE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-trends-'));
delete process.env.YT_API_KEY;

const { runTrends, trendsReady } = await import('../src/trends/index.js');
const { getPicks } = await import('../src/trends/store.js');
const { openTrends } = await import('../src/trends/db.js');
const { number, titleMatches, aliasOf } = await import('../src/trends/format.js');

const { DATE, SOURCES, get } = await import('./fixtures.js');

test('collect, merge, score, and let the AI pick from a compact list', async () => {
  let seen = '';
  const callAI = async ({ prompt }) => {
    seen = prompt;
    return { picks: [{ id: 't1', why: 'Huge premiere', angles: ['Could a sandworm exist?'] }, { id: 't99', why: 'invented' }, { id: 't3', why: 'Dilemma template' }] };
  };
  const r = await runTrends({ date: DATE, get, callAI, sources: SOURCES });
  assert.equal(r.failed.broken, 'down', 'a broken source is skipped, not fatal');
  assert.equal(r.counts.picked, 2, 'ids the AI invented are ignored');
  assert.ok(!seen.includes('wd:Q1') && seen.includes('"name":"Dune: Part Three"'), 'the AI sees compact fields, not internal keys');
  const db = openTrends({ readOnly: true });
  assert.throws(() => db.exec('DELETE FROM trends'), /readonly/, 'readers cannot write');
  const dune = db.prepare("SELECT * FROM daily WHERE key = 'wd:Q1' AND region = 'IN'").get();
  assert.equal(dune.breadth, 3, 'wikimedia + gtrends + gnews headline land on one trend');
  assert.equal(db.prepare("SELECT subkind FROM trends WHERE key = 'wd:Q1'").get().subkind, 'film');
  db.close();
  const picks = getPicks({ date: DATE });
  assert.equal(picks[0].name, 'Dune: Part Three');
  assert.deepEqual(picks[0].angles, ['Could a sandworm exist?']);
  assert.ok(trendsReady(DATE));
});

test('formatting helpers', () => {
  assert.equal(number('500K+'), 500000);
  assert.equal(number('2.1M'), 2100000);
  assert.ok(titleMatches('dune part three', 'Dune: Part Three'));
  assert.ok(!titleMatches('ice float', 'Ice cream float sundae recipe history'));
  assert.equal(aliasOf('  #Dune3! '), 'dune3');
});
