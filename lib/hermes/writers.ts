/**
 * Which local lyric writer a song came from. A share link stores the brief and the seed, not
 * the words, so the writer that made them has to stay exactly as it was:
 *   1: the word-combining writer (every link sent before the songbook)
 *   2: the songbook writer
 * writerVersions.test.ts pins both. To add lines or change how 2 arranges them, add a 3.
 */
export type WriterVersion = 1 | 2;
export const CURRENT_WRITER: WriterVersion = 2;
