// Shared fake trend sources and a fake Wikipedia for offline tests.
export const DATE = '2026-12-03';
export const SOURCES = [
  { name: 'wikimedia', fetch: async () => [
    { source: 'wikimedia', region: 'global', name: 'Dune: Part Three', qid: 'Q1', wiki: 'Dune: Part Three', desc: '2026 film', metric: 'views', value: 900000 },
    { source: 'wikimedia', region: 'global', name: 'Dune: Part Three', qid: 'Q1', wiki: 'Dune: Part Three', metric: 'velocity', value: 9 },
    { source: 'wikimedia', region: 'global', name: 'Old Actor', qid: 'Q2', wiki: 'Old Actor', desc: 'English actor', metric: 'views', value: 2000000 },
  ] },
  { name: 'gtrends', fetch: async () => [{ source: 'gtrends', region: 'IN', name: 'dune part three', metric: 'traffic', value: 50000 }] },
  { name: 'gnews', fetch: async () => [{ source: 'gnews', region: 'IN', evidenceOnly: true, metric: 'mention', value: 1, title: 'Dune: Part Three breaks records in India', url: 'u1' }] },
  { name: 'imgflip', fetch: async () => [{ source: 'imgflip', region: 'global', name: 'Two Buttons', key: 'meme:two-buttons', kind: 'meme_template', metric: 'rank', value: 99 }] },
  { name: 'broken', fetch: async () => { throw new Error('down'); } },
];
export const get = async (url) => {
  if (url.includes('list=search')) return { query: { search: [{ title: 'Dune: Part Three' }] } };
  if (url.includes('prop=pageprops')) return { query: { pages: { 1: { title: 'Dune: Part Three', description: '2026 film', pageprops: { wikibase_item: 'Q1' } } } } };
  if (url.includes('wbgetentities')) return { entities: { Q1: { claims: { P31: [{ mainsnak: { datavalue: { value: { id: 'Q11424' } } } }] } } } };
  throw new Error(`unexpected ${url}`);
};

