import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { currentProfile, knownProfiles, renameProfile, signInAs, signInGuest, signOut } from '../identity';
import { savedAccounts } from '../accounts';
import { listSongs, saveSong } from '../storage';
import { demoSong } from '../exampleSong';

// Both modules share one localStorage in the browser, so these run against a stand-in for it.
class FakeStorage {
  [k: string]: unknown;
  getItem(k: string) { return Object.hasOwn(this, k) ? (this[k] as string) : null; }
  setItem(k: string, v: string) { this[k] = String(v); }
  removeItem(k: string) { delete this[k]; }
}
const store = () => (globalThis as unknown as { window: { localStorage: FakeStorage } }).window.localStorage;
const song = (id: string) => ({ ...demoSong(), id });

describe('coming back after signing out', () => {
  beforeEach(() => { (globalThis as Record<string, unknown>).window = { localStorage: new FakeStorage() }; });
  afterEach(() => { delete (globalThis as Record<string, unknown>).window; });

  it('a first visitor has nothing to pick from', () => {
    expect(savedAccounts()).toEqual([]);
    signInGuest();
    listSongs();
    signOut();
    expect(savedAccounts()).toEqual([]); // an empty, unnamed guest isn't worth offering
  });

  it('brings every song back', () => {
    const me = signInGuest('Dom');
    saveSong(song('a'));
    signOut();
    signInGuest(); // the old trap: a new guest, an empty vault
    expect(listSongs()).toEqual([]);
    const [mine] = savedAccounts();
    expect(mine).toEqual({ profile: me, songs: 1 });
    signInAs(mine.profile);
    expect(listSongs().map((s) => s.id)).toEqual(['a']);
  });

  it('finds songs stranded before accounts were remembered', () => {
    // How a browser looks today: the vault claimed as "guest", songs under two forgotten ids.
    store().setItem('hermes.primaryProfile.v1', 'guest');
    for (const id of ['p-one', 'p-two']) {
      store().setItem('hermes.profile.v1', JSON.stringify({ id, name: 'Guest', kind: 'guest', createdAt: 'x' }));
      saveSong(song(`song-${id}`));
    }
    store().removeItem('hermes.profile.v1');
    const found = savedAccounts();
    expect(found.map((a) => [a.profile.id, a.songs]).sort()).toEqual([['p-one', 1], ['p-two', 1]]);
    signInAs(found.find((a) => a.profile.id === 'p-one')!.profile);
    expect(listSongs().map((s) => s.id)).toEqual(['song-p-one']);
    expect(currentProfile()?.createdAt).toBeTruthy();
  });

  it('finds the original un-namespaced vault, and one that only its backup survives', () => {
    const me = signInGuest('First');
    saveSong(song('a'));
    store().removeItem('hermes.profiles.v1');
    store().removeItem('hermes.profile.v1');
    store().removeItem('hermes.vault.v1');
    expect(savedAccounts().map((a) => [a.profile.id, a.songs])).toEqual([[me.id, 1]]);
  });

  it('keeps the songs through a rename, and shrugs off a corrupt list', () => {
    signInGuest();
    saveSong(song('a'));
    expect(renameProfile('  Rosa  ')?.name).toBe('Rosa');
    expect(listSongs()).toHaveLength(1);
    expect(renameProfile('')?.name).toBe('Guest');
    store().setItem('hermes.profiles.v1', '{"not":"a list"}');
    expect(knownProfiles()).toEqual([]);
    expect(savedAccounts()).toHaveLength(1);
  });
});
