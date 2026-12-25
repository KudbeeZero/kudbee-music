'use client';

// What a shared link opens: the song, ready to play, and nothing else to figure out. The
// studio is one tap away for the curious; the other tap is the point of sharing — make
// your own.
import type { SongPackage } from '@/lib/hermes/types';
import { findOccasionPack, giftSongName } from '@/lib/hermes/occasionPacks';
import SongStage from './SongStage';
import styles from './stage.module.css';

export default function SharedSong({ pkg, animate, onMakeOwn, onStudio }: {
  pkg: SongPackage; animate: boolean; onMakeOwn: () => void; onStudio: () => void;
}) {
  const gift = findOccasionPack(pkg.inputs.occasion);
  const who = pkg.inputs.audience.trim();
  return (
    <main className={styles.listen}>
      <p className={styles.listenFrom}>
        {gift && who ? `${gift.emoji} ${giftSongName(gift)}, written for ${who}` : 'Someone sent you a song'}
      </p>
      <SongStage pkg={pkg} variant="listener" animate={animate} />
      <div className={styles.listenActions}>
        <button type="button" className={styles.send} onClick={onMakeOwn}>✨ Make your own song</button>
        <button type="button" className={styles.wav} onClick={onStudio}>🧠 Watch the brain write this one</button>
      </div>
      <p className={styles.listenPitch}>Free, no sign-up. Type an idea and HERMES writes the lyrics and plays it back.</p>
      <section className={styles.lyrics} aria-label="Lyrics">
        {pkg.sections.map((s, i) => (
          <div key={i}>
            <h3>{s.label}</h3>
            {s.lines.map((l, j) => <p key={j}>{l}</p>)}
          </div>
        ))}
      </section>
    </main>
  );
}
