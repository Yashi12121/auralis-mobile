export type UsernameStatus = "idle" | "checking" | "available" | "taken";

const USERNAME_RE = /^[a-z0-9_]{3,30}$/;
const ACCOUNTS_KEY = "auralis_own_accounts_v1";

export function useUsernameAvailability(
  username: string,
  enabled: boolean,
): UsernameStatus {
  const candidate = username.trim().toLowerCase();
  if (!enabled || !USERNAME_RE.test(candidate)) return "idle";

  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    const list = raw ? (JSON.parse(raw) as Array<{ username?: string }>) : [];
    const exists = list.some(
      (acc) => acc.username?.toLowerCase() === candidate,
    );
    return exists ? "taken" : "available";
  } catch {
    return "available";
  }
}
