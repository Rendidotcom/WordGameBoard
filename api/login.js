import { isNonEmptyString, requireMethod, sendJson } from "./_lib/http.js";
import { setSessionCookies } from "./_lib/auth.js";
import {
  getAuthenticatedClient,
  getOrCreateFallbackProfile,
  getSupabaseClient,
} from "./_lib/supabase.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, "POST")) return res;

  const { email, password } = req.body ?? {};
  if (!isNonEmptyString(email) || !isNonEmptyString(password)) {
    return sendJson(res, 400, { error: "Email and password are required" });
  }

  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error || !data.session || !data.user) {
      return sendJson(res, 401, {
        error: error?.message ?? "Login failed",
      });
    }

    const authenticated = getAuthenticatedClient(data.session.access_token);
    const { data: profileRow, error: profileError } = await authenticated
      .from("profiles")
      .select("id, username, points")
      .eq("id", data.user.id)
      .maybeSingle();

    if (profileError) {
      console.warn("Supabase profile lookup failed, using fallback:", profileError.message);
    }

    const profile = profileRow ?? getOrCreateFallbackProfile(data.user);

    setSessionCookies(req, res, data.session);

    return sendJson(res, 200, {
      message: "Login successful",
      user: {
        id: data.user.id,
        email: data.user.email,
        username: profile.username,
        points: profile.points,
      },
    });
  } catch (error) {
    console.error("Login failed", error);
    return sendJson(res, 500, { error: "Login failed" });
  }
}
