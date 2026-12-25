// Everyone who has saved songs in this browser, so signing out never strands them. Accounts
// that signed out before they were remembered are found by the vault they left behind.
import { knownProfiles, type Profile } from './identity';
import { savedVaults } from './storage';

export interface SavedAccount { profile: Profile; songs: number }

/** Accounts worth coming back to, most recently used first. */
export function savedAccounts(): SavedAccount[] {
  const vaults = new Map(savedVaults().map((v) => [v.id, v.songs]));
  const known = knownProfiles();
  const strays = [...vaults.keys()]
    .filter((id) => !known.some((p) => p.id === id))
    .map((id): Profile => ({ id, name: 'Guest', kind: 'guest', createdAt: '' }));
  return [...known, ...strays]
    .map((profile) => ({ profile, songs: vaults.get(profile.id) ?? 0 }))
    .filter((a) => a.songs > 0 || a.profile.name !== 'Guest');
}
