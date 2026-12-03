// Meme templates people are captioning right now (Imgflip) and new slang (Urban Dictionary). No keys.
// Templates are structures for hooks and story frames; the images themselves are never used.
import { text, keyFor } from '../format.js';

export const imgflip = {
  name: 'imgflip',
  async fetch({ get }) {
    const j = await get('https://api.imgflip.com/get_memes');
    return (j.data?.memes || []).slice(0, 25).map((m, i) => ({
      source: 'imgflip', region: 'global', name: text(m.name, 100), key: keyFor('meme', m.name), kind: 'meme_template',
      metric: 'rank', value: 100 - i, desc: `${m.box_count}-panel meme template`, url: m.url,
    }));
  },
};

export const urbanDictionary = {
  name: 'urbandict',
  async fetch({ get }) {
    const j = await get('https://api.urbandictionary.com/v0/words_of_the_day');
    return (j.list || []).slice(0, 7).map((w) => ({
      source: 'urbandict', region: 'global', name: text(w.word, 60), key: keyFor('slang', w.word), kind: 'slang',
      metric: 'uses', value: Number(w.thumbs_up) || 0, desc: text(w.definition, 200).replace(/[[\]]/g, ''), url: w.permalink || '',
    }));
  },
};
