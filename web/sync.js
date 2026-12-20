// Cloud backup per user: Supabase Auth (email + password) and one row per user in
// public.progress, protected by row-level security. Plain fetch, no SDK.
const URL_ = "https://mhbqwuwllrbqjlpbbgmb.supabase.co";
const KEY = "sb_publishable_CRjKPYTr_p1S8t4Vng60gA_MEx-Ctmj";
const AUTH_KEY = "palabras:auth";

export const ERR_HE = {
  invalid_credentials: "מייל או סיסמה שגויים.",
  user_already_exists: "המייל הזה כבר רשום – נסה \"התחברות\".",
  email_exists: "המייל הזה כבר רשום – נסה \"התחברות\".",
  weak_password: "הסיסמה חלשה מדי – לפחות 8 תווים.",
  validation_failed: "בדוק שהמייל נכון.",
  email_address_invalid: "כתובת המייל לא תקינה.",
  over_request_rate_limit: "יותר מדי ניסיונות – נסה שוב בעוד כמה דקות.",
  network: "אין חיבור לאינטרנט – ננסה שוב כשיחזור.",
};

export class SyncError extends Error {
  constructor(code, message) { super(message || code); this.code = code; }
  get he() { return ERR_HE[this.code] || `שגיאה: ${this.message}`; }
}

let session = null;
try { session = JSON.parse(localStorage.getItem(AUTH_KEY)); } catch {}
const store = (s) => { session = s; try { s ? localStorage.setItem(AUTH_KEY, JSON.stringify(s)) : localStorage.removeItem(AUTH_KEY); } catch {} };

export const user = () => session?.user ?? null;

async function call(path, { method = "GET", body, token, headers = {} } = {}) {
  let r;
  try {
    r = await fetch(URL_ + path, {
      method,
      headers: { apikey: KEY, "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { throw new SyncError("network"); }
  const text = await r.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch {}
  if (!r.ok) throw new SyncError(data?.error_code || data?.code || (r.status === 400 && /invalid/i.test(text) ? "invalid_credentials" : String(r.status)),
                                 data?.msg || data?.message || data?.error_description || text);
  return data;
}

function keep(d) {
  const s = d?.access_token ? d : d?.session;
  if (!s?.access_token) throw new SyncError("no_session", "ההרשמה דורשת אימות מייל – יש לכבות את Confirm email ב-Supabase.");
  store({ access_token: s.access_token, refresh_token: s.refresh_token,
          expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600),
          user: { id: s.user.id, email: s.user.email } });
  return session.user;
}

export async function signUp(email, password) {
  return keep(await call("/auth/v1/signup", { method: "POST", body: { email, password } }));
}
export async function signIn(email, password) {
  return keep(await call("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } }));
}
export async function signOut() {
  const t = session?.access_token; store(null);
  if (t) await call("/auth/v1/logout", { method: "POST", token: t }).catch(() => {});
}

async function token() {
  if (!session) throw new SyncError("signed_out");
  if (session.expires_at - 60 < Date.now() / 1000) {
    try {
      keep(await call("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: session.refresh_token } }));
    } catch (e) {
      if (e.code !== "network") store(null);  // refresh token revoked or expired: sign in again
      throw e;
    }
  }
  return session.access_token;
}

export async function pull() {
  const rows = await call("/rest/v1/progress?select=data,updated_at", { token: await token() });
  return rows?.[0]?.data ?? null;
}
export async function push(data) {
  await call("/rest/v1/progress", {
    method: "POST", token: await token(),
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: { user_id: session.user.id, data, updated_at: new Date().toISOString() },
  });
}
