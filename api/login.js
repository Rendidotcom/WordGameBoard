import { metric } from "@vercel/functions";
import { isNonEmptyString, requireMethod, sendJson } from "./_lib/http.js";
import { setSessionCookies } from "./_lib/auth.js";
import {
  getAuthenticatedClient,
  getSupabaseClient,
} from "./_lib/supabase.js";
import { getPersistentWallet } from "./_lib/wallet.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, "POST")) return res;
  const startedAt = performance.now();
  let outcome = "error";

  const { email, password } = req.body ?? {};
  if (!isNonEmptyString(email) || !isNonEmptyString(password)) {
    outcome = "rejected";
    return sendJson(res, 400, { error: "Email and password are required" });
  }

  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error || !data.session || !data.user) {
      outcome = "unauthorized";
      return sendJson(res, 401, {
        error: error?.message ?? "Login failed",
      });
    }

    const authenticated = getAuthenticatedClient(data.session.access_token);
    const { profile, wallet } = await getPersistentWallet(authenticated, data.user);

    setSessionCookies(req, res, data.session);

    outcome = "success";
    return sendJson(res, 200, {
      message: "Login successful",
      user: {
        id: data.user.id,
        email: data.user.email,
        username: profile.username,
        points: wallet.totalPoints,
        availablePoints: wallet.availablePoints,
      },
    });
  } catch (error) {
    console.error("Login failed", error);
    return sendJson(res, 500, { error: "Login failed" });
  } finally {
    metric("points.login_wallet_read", 1, { outcome });
    metric("points.login_wallet_read.duration_ms", performance.now() - startedAt);
  }
}
