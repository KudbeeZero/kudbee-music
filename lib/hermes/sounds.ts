// "How should it sound?" — one tap that sets genre, mood and tempo together, each a groove
// the band can really play. Leave it to us and the story in the brief decides.
import { worldFor } from './songbook';
import type { SongInputs, SongPackage } from './types';

export interface Sound { id: string; label: string; genre: string; mood: string; tempo: [number, number] }

export const SOUNDS: Sound[] = [
  { id: 'pop', label: 'Pop', genre: 'indie pop', mood: 'bright, open-hearted', tempo: [100, 116] },
  { id: 'acoustic', label: 'Acoustic', genre: 'acoustic folk', mood: 'honest, tender', tempo: [82, 98] },
  { id: 'soul', label: 'Soul', genre: 'lo-fi soul', mood: 'warm, tender, aching', tempo: [72, 88] },
  { id: 'rock', label: 'Rock', genre: 'pop-rock', mood: 'defiant, wide open', tempo: [122, 138] },
  { id: 'rnb', label: 'Hip-hop R&B', genre: 'hip-hop r&b', mood: 'smooth, late-night, confident', tempo: [86, 96] },
  { id: 'trap', label: 'Trap', genre: '808 trap', mood: 'moody, melodic, confident', tempo: [130, 145] },
  { id: 'boom-bap', label: 'Boom-bap', genre: 'boom-bap hip-hop', mood: 'gritty, reflective, head-nod', tempo: [84, 96] },
  { id: 'dance', label: 'Dance', genre: 'house', mood: 'euphoric, late-night', tempo: [120, 126] },
  { id: 'afrobeats', label: 'Afrobeats', genre: 'afrobeats', mood: 'sunny, loose, joyful', tempo: [100, 112] },
  { id: 'synthwave', label: 'Synthwave', genre: 'synthwave pop', mood: 'neon, nostalgic, driving', tempo: [98, 114] },
  { id: 'drill', label: 'Drill', genre: 'drill', mood: 'cold, hard, focused', tempo: [138, 146] },
];

/** Which sound suits which kind of story (ids from brain/songbook.json). */
const FOR_STORY: Record<string, string> = {
  grief: 'acoustic', pet: 'acoustic', letgo: 'acoustic', hometown: 'acoustic',
  heartbreak: 'soul', child: 'soul', devotion: 'soul', family: 'soul', inner: 'soul',
  comeup: 'trap', self: 'trap', hardtimes: 'boom-bap', work: 'boom-bap',
  party: 'dance', road: 'rock', distance: 'synthwave',
};

const byId = (id: string) => SOUNDS.find((s) => s.id === id)!;
export const soundFor = (theme: string): Sound => byId(FOR_STORY[worldFor(theme) ?? ''] ?? 'pop');
export const soundOf = (genre: string): Sound | undefined => SOUNDS.find((s) => s.genre === genre.trim().toLowerCase());

/** Set the sound, keeping any mood or tempo the artist chose for themselves. */
export function withSound(v: SongInputs, sound: Sound, untouched: [number, number]): SongInputs {
  const preset = (lo: number, hi: number) => [untouched, ...SOUNDS.map((s) => s.tempo)].some(([a, b]) => a === lo && b === hi);
  const [tempoMin, tempoMax] = preset(v.tempoMin, v.tempoMax) ? sound.tempo : [v.tempoMin, v.tempoMax];
  const mood = !v.mood.trim() || SOUNDS.some((s) => s.mood === v.mood) ? sound.mood : v.mood;
  return { ...v, genre: sound.genre, mood, tempoMin, tempoMax };
}

/** A blank page: no preloaded words, only neutral craft settings. */
export const BLANK_BRIEF: SongInputs = {
  title: '', theme: '', mood: '', genre: '', tempoMin: 130, tempoMax: 145, voice: '', audience: '',
  doNotUse: [], references: '', structure: 'hook-first', rhymeTemp: 'balanced', rhymeScheme: 'AABB',
};

/** Fill in the sound when the artist left it to us. */
export function readyBrief(v: SongInputs): SongInputs {
  return v.genre.trim() ? v : withSound(v, soundFor(v.theme), [BLANK_BRIEF.tempoMin, BLANK_BRIEF.tempoMax]);
}

/** Every take of the same idea, oldest first, labelled by how it sounds. */
export function takesOf(song: SongPackage, songs: SongPackage[]): { song: SongPackage; label: string }[] {
  const idea = song.inputs.theme.trim().toLowerCase();
  if (!idea) return [];
  return songs
    .filter((s) => s.inputs.theme.trim().toLowerCase() === idea)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((s, i) => ({ song: s, label: `${i + 1} · ${soundOf(s.inputs.genre)?.label ?? (s.inputs.genre || 'Take')}` }));
}
