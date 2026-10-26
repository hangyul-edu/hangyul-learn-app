/** Any profile-bearing subject (RankingEntry, Friend, FriendRequest, …). */
export interface AvatarSubject {
  user_id?: string;
  nickname?: string | null;
  profile_image_type?: string;
  profile_image_url?: string | null;
  avatar_key?: string | null;
}

/**
 * Substitutes the signed-in user's own persisted profile into a list entry.
 *
 * Ranking/friend rows carry whatever the list endpoint last returned, so right
 * after a change in Profile Management the user's OWN row would keep showing
 * the old avatar until that endpoint is refetched. `me` (from /users/me, which
 * EditProfile writes through `setMe`) is the single source of truth, so it wins
 * for the row that is the user. Everyone else's row is untouched.
 *
 * This is a plain function rather than a hook inside `RankAvatar` because
 * `RankAvatar` also renders on unauthenticated routes (InviteLanding), where
 * `useAuth()` throws.
 */
export function withSelfProfile<T extends AvatarSubject>(
  entry: T,
  me: {
    user_id: string;
    profile_image_type?: string;
    profile_image_url?: string | null;
    avatar_key?: string | null;
  } | null,
): T {
  if (!me || !entry.user_id || entry.user_id !== me.user_id) return entry;
  return {
    ...entry,
    profile_image_type: me.profile_image_type,
    profile_image_url: me.profile_image_url,
    avatar_key: me.avatar_key,
  };
}
