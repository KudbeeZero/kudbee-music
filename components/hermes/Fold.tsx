'use client';

// One tidy row per part of the studio, folded until it's wanted: the song comes first.
// Contents mount on first open and stay mounted, so closing a fold never loses work in it.
import { useState } from 'react';
import styles from './folds.module.css';

export default function Fold({ id, icon, title, note, open, onToggle, children }: {
  id: string;
  icon: string;
  title: string;
  /** What's inside, readable without opening it. */
  note: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  return (
    <section id={`fold-${id}`} className={styles.fold} data-open={open || undefined}>
      <h3>
        <button type="button" className={styles.bar} aria-expanded={open} aria-controls={`fold-${id}-in`} onClick={onToggle}>
          <span className={styles.icon} aria-hidden="true">{icon}</span>
          <span className={styles.words}><b>{title}</b><small>{note}</small></span>
          <span className={styles.arrow} aria-hidden="true">▾</span>
        </button>
      </h3>
      <div id={`fold-${id}-in`} className={styles.inside} hidden={!open}>{seen && children}</div>
    </section>
  );
}
