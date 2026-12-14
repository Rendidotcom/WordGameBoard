import type { VercelRequest, VercelResponse } from "@vercel/node";
import { isNonEmptyString, requireMethod, sendJson } from "./_lib/http";
import {
  getAuthenticatedClient,
  getSupabaseClient,
} from "./_lib/supabase";

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<VercelResponse> {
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

    if (error || !data.session) {
      return sendJson(res, 401, {
        error: error?.message ?? "Login failed",
      });
    }

    const authenticated = getAuthenticatedClient(data.session.access_token);
    const { data: profile, error: profileError } = await authenticated
      .from("ProfileScores")
      .select("id, username, points")
      .eq("id", data.user.id)
      .maybeSingle();

    if (profileError) {
      return sendJson(res, 500, { error: "Unable to load user profile" });
    }

    const username =
      profile?.username ??
      (data.user.user_metadata.username as string | undefined) ??
      data.user.email ??
      "Player";

    if (!profile) {
      const { error: insertError } = await authenticated
        .from("ProfileScores")
        .insert({ id: data.user.id, username, points: 0 });

      if (insertError) {
        return sendJson(res, 500, { error: "Unable to create user profile" });
      }
    }

    return sendJson(res, 200, {
      message: "Login successful",
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      user: {
        id: data.user.id,
        email: data.user.email,
        username,
        points: profile?.points ?? 0,
      },
    });
  } catch (error) {
    console.error("Login failed", error);
    return sendJson(res, 500, { error: "Login failed" });
  }
}
