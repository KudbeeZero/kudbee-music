// Briefs whose songs are pinned by hash (see writerVersions.test.ts). Never edit an entry:
// they stand in for every share link already sent.
import type { SongInputs, SongStructure, RhymeSchemeId } from '../types';

const THEMES = [
  'driving home after the funeral', 'my daughter leaving for college', 'made it out the struggle',
  'loving someone across distance while the connection keeps dropping', 'heartbreak', 'the town that raised you',
  'dancing in the kitchen at 2am', 'x', 'quitting my job to open a bakery', 'my wife of 30 years',
  'surviving the winter with no heat', 'write me a song about my mom', 'losing my dog', 'nobody believed in me',
  'the city never sleeps', 'getting sober',
];
const STRUCTURES: SongStructure[] = ['hook-first', 'verse-first', 'radio-edit', 'short-form', 'full-song'];
const SCHEMES: (RhymeSchemeId | undefined)[] = [undefined, 'AABB', 'ABAB', 'ABBA', 'AAAA', 'XAXA', 'AABA', 'AXAX'];
const OCCASIONS = [undefined, undefined, 'christmas', undefined, 'birthday'];

export const GOLDEN_BRIEFS: SongInputs[] = Array.from({ length: 48 }, (_, i) => ({
  title: i % 3 ? '' : `Take ${i}`, theme: THEMES[i % THEMES.length], mood: ['warm', 'hard, defiant', 'melancholic'][i % 3],
  genre: ['soul', 'trap', 'boom-bap', 'synthwave'][i % 4], tempoMin: 80, tempoMax: 100, voice: 'warm',
  audience: ['', 'Mom', 'my little sister', 'the doubters', 'yourself'][i % 5], doNotUse: i % 7 ? [] : ['road', 'light'],
  references: '', structure: STRUCTURES[i % 5], rhymeScheme: SCHEMES[i % 8],
  rhymeTemp: (['tight', 'balanced', 'loose', undefined] as const)[i % 4], occasion: OCCASIONS[i % 5],
}));
