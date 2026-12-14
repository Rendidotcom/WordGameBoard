import { isNonEmptyString, requireMethod, sendJson } from "./_lib/http.js";
import { setSessionCookies } from "./_lib/auth.js";
import { getSupabaseClient } from "./_lib/supabase.js";

export default async function handler(req, res) {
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

    if (data.session) {
      setSessionCookies(req, res, data.session);
    }

    return sendJson(res, data.session ? 201 : 202, {
      message: data.session
        ? "Registration successful"
        : "Account created. Check your email to confirm it before logging in.",
      authenticated: Boolean(data.session),
      user: data.session
        ? {
            id: data.user.id,
            email: data.user.email,
            username: username.trim(),
          }
        : undefined,
    });
  } catch (error) {
    console.error("Registration failed", error);
    return sendJson(res, 500, { error: "Registration failed" });
  }
}
