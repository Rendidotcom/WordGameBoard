import type { VercelRequest, VercelResponse } from "@vercel/node";
import { isNonEmptyString, requireMethod, sendJson } from "./_lib/http";
import { getSupabaseClient } from "./_lib/supabase";

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<VercelResponse> {
  if (!requireMethod(req, res, "POST")) return res;

  const { username, email, password } = req.body ?? {};
  if (
    !isNonEmptyString(username) ||
    username.trim().length < 3 ||
    username.trim().length > 30 ||
    !isNonEmptyString(email) ||
    !isNonEmptyString(password) ||
    password.length < 8
  ) {
    return sendJson(res, 400, {
      error:
        "Username must be 3-30 characters and password must be at least 8 characters",
    });
  }

  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { username: username.trim() },
      },
    });

    if (error || !data.user) {
      return sendJson(res, 400, {
        error: error?.message ?? "Registration failed",
      });
    }

    return sendJson(res, 201, {
      message: data.session
        ? "Registration successful"
        : "Registration successful. Check your email to confirm your account.",
      user: {
        id: data.user.id,
        email: data.user.email,
        username: username.trim(),
      },
    });
  } catch (error) {
    console.error("Registration failed", error);
    return sendJson(res, 500, { error: "Registration failed" });
  }
}
