'use client';

// One share button's worth of behaviour, used by the Stage and the package toolbar. The
// token is worked out ahead of the tap (it means rebuilding the song to check the link is
// faithful), because browsers only allow sharing and copying straight from a gesture.
import { useEffect, useState } from 'react';
import type { SongPackage } from '@/lib/hermes/types';
import { findOccasionPack } from '@/lib/hermes/occasionPacks';
import { giftMessage, shareUrl } from '@/lib/hermes/shareLink';
import { shareTokenFor } from '@/lib/hermes/sharedSong';

// Two buttons offer the same song; rebuild it once.
const tokens = new WeakMap<SongPackage, Promise<string | null>>();
function tokenFor(pkg: SongPackage): Promise<string | null> {
  let made = tokens.get(pkg);
  if (!made) tokens.set(pkg, made = shareTokenFor(pkg).catch(() => null));
  return made;
}

export function useShareLink(pkg: SongPackage) {
  const [made, setMade] = useState<{ pkg: SongPackage; token: string | null } | null>(null);
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      tokenFor(pkg).then((token) => { if (live) setMade({ pkg, token }); });
    }, 250); // let the song paint first
    return () => { live = false; clearTimeout(timer); };
  }, [pkg]);

  const ready = made?.pkg === pkg;
  const token = ready ? made.token : null;
  const gift = findOccasionPack(pkg.inputs.occasion);
  const who = pkg.inputs.audience.trim();

  async function share() {
    if (!token) return;
    const url = shareUrl(token);
    // Phones get the real share sheet; on desktop a copied link is quicker than a dialog.
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({ title: pkg.title, text: gift && who ? giftMessage(pkg.inputs, '').trim().replace(/:$/, '') : `Listen to “${pkg.title}”`, url });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return; // they changed their mind
      }
    }
    try {
      await navigator.clipboard.writeText(giftMessage(pkg.inputs, url));
      setState('copied');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 2200);
  }

  return {
    share, state, token, ready,
    /** The song has a seed but no link can carry it (lyrics too long for a URL). */
    tooLong: ready && !token && typeof pkg.seed === 'number',
    gift: gift && who ? { pack: gift, who } : null,
  };
}
