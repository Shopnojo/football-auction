const SESSION_KEY = "draftledger.auth.session.v1";
const OAUTH_KEY = "draftledger.auth.google.pending.v1";

type AuthUser = { id: string; is_anonymous?: boolean; user_metadata?: Record<string, unknown>; app_metadata?: Record<string, unknown> };
type AuthSession = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: AuthUser;
};
type AuthResponse = Partial<AuthSession> & { expires_in?: number; error?: string; msg?: string; message?: string; url?: string };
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

export function getStoredAuthSession(): AuthSession | null {
  return readStoredSession();
}

function storeSession(session: AuthResponse): AuthSession {
  if (!session.access_token || !session.refresh_token || !session.user?.id) {
    throw new Error("Supabase Auth did not return a complete session. Check the Google OAuth configuration.");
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
    throw new Error("Your saved sign-in session is incomplete. Sign in with Google again.");
  }
  if (!refreshInFlight) {
    refreshInFlight = authRequest("token?grant_type=refresh_token", { refresh_token: existing.refresh_token })
      .then((response) => storeSession(response))
      .finally(() => { refreshInFlight = null; });
  }
  try {
    return await refreshInFlight;
  } catch {
    throw new Error("Your saved sign-in session could not be refreshed. Please sign in with Google again.");
  }
}

export async function restoreAnonymousSession(): Promise<AuthSession> {
  const existing = readStoredSession();
  if (!existing?.user?.id || !existing.refresh_token) {
    throw new Error("Your saved sign-in is missing. Use Continue with Google to recover your DraftLedger identity.");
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

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const random = crypto.getRandomValues(new Uint8Array(32));
  const verifier = base64Url(random);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

export async function beginGoogleSignIn(returnTo = "/"): Promise<void> {
  const { url, key } = getConfig();
  const existing = readStoredSession();
  const session = existing?.user?.id && existing.refresh_token ? await refreshStoredSession(existing) : null;
  const target = returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/";
  const redirectTo = `${window.location.origin}/auth/callback`;
  const { verifier, challenge } = await createPkcePair();
  window.localStorage.setItem(OAUTH_KEY, JSON.stringify({ verifier, returnTo: target }));

  let response: Response;
  if (session?.user?.is_anonymous) {
    // Link Google to the existing anonymous user so room membership IDs and host rights stay intact.
    response = await fetch(`${url}/auth/v1/user/identities/authorize`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "google", redirect_to: redirectTo, code_challenge: challenge, code_challenge_method: "s256" }),
    });
  } else if (session) {
    // A permanent session is already persistent; never replace it just because the button is clicked.
    window.localStorage.removeItem(OAUTH_KEY);
    return;
  } else {
    const authorize = new URL(`${url}/auth/v1/authorize`);
    authorize.searchParams.set("provider", "google");
    authorize.searchParams.set("redirect_to", redirectTo);
    authorize.searchParams.set("code_challenge", challenge);
    authorize.searchParams.set("code_challenge_method", "s256");
    window.location.assign(authorize.toString());
    return;
  }

  const payload = (await response.json().catch(() => ({}))) as AuthResponse;
  if (!response.ok) {
    window.localStorage.removeItem(OAUTH_KEY);
    throw new Error(payload.msg ?? payload.message ?? payload.error ?? "Could not start Google sign-in. Check that Google OAuth and manual identity linking are enabled in Supabase.");
  }
  if (!payload.url) {
    window.localStorage.removeItem(OAUTH_KEY);
    throw new Error("Supabase did not return a Google authorization URL.");
  }
  window.location.assign(payload.url);
}

export async function completeGoogleSignIn(code: string): Promise<string> {
  const { url, key } = getConfig();
  let pending: { verifier?: string; returnTo?: string } | null = null;
  try { pending = JSON.parse(window.localStorage.getItem(OAUTH_KEY) ?? "null") as { verifier?: string; returnTo?: string } | null; } catch { /* handled below */ }
  if (!pending?.verifier) throw new Error("The Google sign-in could not be verified in this browser. Start sign-in again on this device.");
  const response = await fetch(`${url}/auth/v1/token?grant_type=pkce`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify({ auth_code: code, code_verifier: pending.verifier }),
  });
  const payload = (await response.json().catch(() => ({}))) as AuthResponse;
  if (!response.ok) {
    throw new Error(payload.msg ?? payload.message ?? payload.error ?? "Google sign-in failed. Please try again.");
  }
  storeSession(payload);
  window.localStorage.removeItem(OAUTH_KEY);
  const target = pending.returnTo;
  return target && target.startsWith("/") && !target.startsWith("//") ? target : "/";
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
