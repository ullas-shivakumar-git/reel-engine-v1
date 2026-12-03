import wikimedia from './wikimedia.js';
import { googleTrends, googleNews } from './google.js';
import { bluesky, mastodon } from './social.js';
import { imgflip, urbanDictionary } from './memes.js';
import { youtubePopular } from './youtube.js';

/** Every source, in the order they run. Add a source: write one file, list it here. */
export const SOURCES = [wikimedia, googleTrends, googleNews, bluesky, mastodon, imgflip, urbanDictionary, youtubePopular];
