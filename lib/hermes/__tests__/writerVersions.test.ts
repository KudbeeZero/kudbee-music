// A share link holds a brief and a seed, not lyrics: opening it re-runs the writer. So the
// songbook, the first writer and the word lists they draw on are frozen once links exist.
//
// If this fails you have changed what an already-sent link sings. Don't update the hashes.
// To add lines or change the arranging: put new couplets in a new file, give the writer a new
// number in writers.ts, use them only for that number, and pin that one here too.
import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { runPipeline } from '../pipeline';
import { allAvoidWords } from '../memory';
import { decodeShare, encodeShare } from '../shareLink';
import { openShared } from '../sharedSong';
import { CURRENT_WRITER, type WriterVersion } from '../writers';
import { GOLDEN_BRIEFS } from './writerGolden';

const WRITER_1 = `
  f49ee0a5116b af6eb27c7e8c bd2c2d03253c 27ffdfa47108 61cd0151f90c 382bcdc8bd6e f1dbbca3a525 8bdecc3f2f81
  00328f0914c3 1a80a0641d72 ddf88b65981d 93ae07562d9d aa5a03a7e666 6c9b97678e1b b35045e6d0c4 725163323832
  214b42dbcf09 3b9260f62fdf 8e48d695dde6 c67698a031f2 245f246798fa 5c5cfbcea31f 393a5291fc7b de5a18758844
  36d1ab776960 9ef60741f3f8 a64f472cee57 0c82506affeb 42e39b8f1aab 2041a32d62d3 161e1169383c 15e3daec6680
  a5d2b4939ac1 733cfc845d48 c6fa61ceb2cc 9ad258aad8d5 6cd4698c91ea d73ddaf091b7 d03ed104318f a8102af2db70
  ea58b704951a 9a645e635641 33c2dd659647 eade5b93e083 11d3e5ddf320 f52f9bbdc437 6475dc679d61 fc0b986f1542
`.trim().split(/\s+/);
const WRITER_2 = `
  b1b33605c32a fe8aadaa3ae3 428616060ef0 dbad01a4c412 ab097cc46b6e 11494d17933b d2c4adf71b85 04d5f5588ca4
  4c37ffec3bef fc1d3b508d31 6deff8bc05cb aa315251ec5b 1f1e7ade9fae ba831f685d4f c428f1a7435a dc54cf8597c0
  373e21df4a19 f93313833011 b8704b732498 b007335d1bfe 9e740969c42d c63591a479dd 4a3f52b5bdea 779ec24a6056
  7d0f13d8de6b d74c36fdaaea 314b18753039 50dd838a361e b9e1f42c599b d2d4b4424ef9 1bfaabd02769 73650722d39a
  58e9f82ea962 4e758f6a9d27 c3e311f1edaa aaaa1345fb63 bf4450cd8e25 a64d90a36e38 1367e75eaa70 49cf7ba19e98
  1a82bb25d521 4c363fd2a91e bf5c80011966 8a3cf27ed019 56269457674a 029299b01164 93f807e80d4d bfbc9ee0d396
`.trim().split(/\s+/);

const hashes = (writer: WriterVersion) => Promise.all(GOLDEN_BRIEFS.map(async (b, i) => {
  const { pkg } = await runPipeline(b, {
    id: 'g', now: '2026-01-01T00:00:00Z', seed: 1000 + i * 7919, priorSongs: [], bannedWords: allAvoidWords(b.doNotUse), writer,
  });
  return createHash('sha256').update(JSON.stringify([pkg.title, pkg.hookOptions, pkg.chosenHook, pkg.sections])).digest('hex').slice(0, 12);
}));

describe('links already sent keep singing the same song', () => {
  it('writer 1: hashes recorded from the last release before the songbook', async () => {
    expect(await hashes(1)).toEqual(WRITER_1);
  });
  it('writer 2: the songbook', async () => {
    expect(await hashes(2)).toEqual(WRITER_2);
  });

  it('a link says who wrote it; one that does not came from writer 1', async () => {
    const b = GOLDEN_BRIEFS[0];
    expect(decodeShare(encodeShare(b, 5))!.writer).toBe(CURRENT_WRITER);
    const token = (w: unknown) => Buffer.from(JSON.stringify({ v: 1, i: b, s: 5, w })).toString('base64url');
    expect([undefined, 1, 0, -4, 'x', null, {}].map((w) => decodeShare(token(w))!.writer)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    const old = await openShared(decodeShare(token(undefined))!);
    const now = await openShared(decodeShare(token(2))!);
    expect(old.finalLyrics).not.toBe(now.finalLyrics);
  });
});
