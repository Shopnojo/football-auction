const SESSION_KEY = "draftledger.auth.session.v1";

type AuthUser = { id: string; is_anonymous?: boolean; user_metadata?: Record<string, unknown> };
type AuthSession = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: AuthUser;
};
type AuthResponse = Partial<AuthSession> & { expires_in?: number; error?: string; msg?: string; message?: string };
type SupabaseConfig = { url: string; key: string };

// Serialize refresh-token rotation across concurrent API calls.
let refreshInFlight: Promise<AuthSession> | null = null;

function getConfig(): SupabaseConfig {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in your local or Vercel environment.");
  }
  return { url, key };
}

function readStoredSession(): AuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as AuthSession) : null;
  } catch {
    return null;
  }
}

function storeSession(session: AuthResponse): AuthSession {
  if (!session.access_token || !session.refresh_token || !session.user?.id) {
    throw new Error("Supabase Auth did not return a complete session. Check that anonymous sign-ins are enabled.");
  }
  const normalized: AuthSession = {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at ?? Math.floor(Date.now() / 1000) + (session.expires_in ?? 3600),
    user: session.user,
  };
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(normalized));
  return normalized;
}

async function authRequest(path: string, body: Record<string, unknown>): Promise<AuthResponse> {
  const { url, key } = getConfig();
  const response = await fetch(`${url}/auth/v1/${path}`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as AuthResponse;
  if (!response.ok) {
    throw new Error(payload.msg ?? payload.message ?? payload.error ?? `Supabase Auth failed (${response.status})`);
  }
  return payload;
}

async function refreshStoredSession(existing: AuthSession): Promise<AuthSession> {
  if (existing.access_token && existing.refresh_token && existing.expires_at > Math.floor(Date.now() / 1000) + 60) {
    return existing;
  }
  if (!existing.refresh_token) {
    throw new Error("The saved guest session is incomplete. Return to the original browser session or contact the room host.");
  }
  if (!refreshInFlight) {
    refreshInFlight = authRequest("token?grant_type=refresh_token", { refresh_token: existing.refresh_token })
      .then((response) => storeSession(response))
      .finally(() => { refreshInFlight = null; });
  }
  try {
    return await refreshInFlight;
  } catch {
    throw new Error("Your guest session could not be refreshed. Room membership is tied to this guest identity. Do not clear site data; return to the same browser and try again.");
  }
}

export async function restoreAnonymousSession(): Promise<AuthSession> {
  const existing = readStoredSession();
  if (!existing?.user?.id || !existing.refresh_token) {
    throw new Error("Your saved guest identity is missing. For security, DraftLedger cannot create a new identity and silently attach it to your existing team. Return to the original browser session.");
  }
  return refreshStoredSession(existing);
}

export async function ensureAnonymousSession(displayName: string): Promise<AuthSession> {
  const existing = readStoredSession();
  if (existing?.user?.id && existing.refresh_token) {
    return refreshStoredSession(existing);
  }
  return storeSession(await authRequest("signup", { data: { display_name: displayName.trim().slice(0, 40) } }));
}

export async function callRoomRpc<T>(functionName: string, args: Record<string, unknown>, displayName: string): Promise<T> {
  const { url, key } = getConfig();
  const session = await ensureAnonymousSession(displayName);
  const response = await fetch(`${url}/rest/v1/rpc/${encodeURIComponent(functionName)}`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const payload = (await response.json().catch(() => ({}))) as T & { message?: string; details?: string; hint?: string };
  if (!response.ok) {
    const detail = [payload.message, payload.details, payload.hint].filter(Boolean).join(" — ");
    throw new Error(detail || `Room request failed (${response.status})`);
  }
  return payload as T;
}

export async function selectRoomRows<T>(table: string, query: Record<string, string>, displayName: string): Promise<T[]> {
  const { url, key } = getConfig();
  const session = await ensureAnonymousSession(displayName);
  const search = new URLSearchParams({ select: "*", ...query });
  const response = await fetch(`${url}/rest/v1/${encodeURIComponent(table)}?${search.toString()}`, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${session.access_token}`,
    },
    cache: "no-store",
  });
  const payload = (await response.json().catch(() => ({}))) as T[] & { message?: string; details?: string; hint?: string };
  if (!response.ok) {
    const detail = [payload.message, payload.details, payload.hint].filter(Boolean).join(" — ");
    throw new Error(detail || `Could not load room data (${response.status})`);
  }
  return payload as T[];
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function randomInviteToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
