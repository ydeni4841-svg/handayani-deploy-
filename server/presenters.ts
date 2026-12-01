import type { UserAccount } from '../src/shared/types.ts';

/** URL foto profil privat (versi = updatedAt agar cache browser ikut berganti). */
export function getProfilePhotoUrl(user: UserAccount | null | undefined): string | null {
  if (!user?.profilePhotoStorageKey) return null;
  return `/api/users/${encodeURIComponent(user.id)}/photo?v=${encodeURIComponent(user.updatedAt)}`;
}

/** Bentuk user yang aman dikirim ke klien: tanpa hash password, kunci penyimpanan, atau penanda sesi. */
export function toSafeUser(user: UserAccount) {
  const {
    passwordHash: _passwordHash,
    profilePhotoStorageKey: _photoKey,
    sessionsValidAfter: _sessionsValidAfter,
    ...safeUser
  } = user;
  return { ...safeUser, profilePhotoUrl: getProfilePhotoUrl(user) };
}
