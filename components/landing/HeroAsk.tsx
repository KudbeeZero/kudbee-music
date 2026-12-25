'use client';

// The front page's one question. Answer it and the studio opens already writing, then plays
// the song by itself: the tap here is also what lets the browser make sound over there.
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { IDEA_MAX, leaveIdea, type FirstIdea } from '@/lib/hermes/firstIdea';
import { warmUpSound } from '@/lib/hermes/soundGate';
import styles from './landing.module.css';

const IDEAS = ['My dad teaching me to drive', 'Dancing in the kitchen at 2am', 'Leaving my hometown'];

export default function HeroAsk({ prefetch }: { prefetch: boolean }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [line, setLine] = useState('');
  const [asked, setAsked] = useState(false);
  const [going, setGoing] = useState(false);

  useEffect(() => { if (prefetch) router.prefetch('/hermes'); }, [prefetch, router]);

  function go(idea: FirstIdea) {
    if (going) return;
    warmUpSound();
    leaveIdea(idea);
    setGoing(true);
    router.push('/hermes');
  }

  function submit() {
    if (!line.trim()) { setAsked(true); inputRef.current?.focus(); return; }
    go({ theme: line });
  }

  return (
    <form className={styles.ask} onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <label htmlFor="hero-idea">What&rsquo;s your song about?</label>
      <div className={styles.askRow}>
        <input
          ref={inputRef}
          id="hero-idea"
          value={line}
          maxLength={IDEA_MAX}
          autoComplete="off"
          enterKeyHint="go"
          placeholder="my grandmother's garden"
          aria-invalid={asked || undefined}
          aria-describedby="hero-note"
          onChange={(e) => { setLine(e.target.value); setAsked(false); }}
        />
        <button type="submit" className={styles.askGo} disabled={going}>{going ? 'Opening the studio…' : 'Make my song'}</button>
      </div>
      <p id="hero-note" className={styles.askNote} role={asked ? 'alert' : undefined}>
        {asked ? 'Tell us what it’s about first. A few words will do.' : 'Free, no sign-up. It plays as soon as it’s ready.'}
      </p>
      <div className={styles.askIdeas} role="group" aria-label="Or try one of these">
        {IDEAS.map((idea) => (
          <button key={idea} type="button" disabled={going} onClick={() => go({ theme: idea })}>{idea}</button>
        ))}
        <button type="button" data-kind="listen" disabled={going} onClick={() => go('demo')}>▶ Hear a finished song</button>
      </div>
    </form>
  );
}
