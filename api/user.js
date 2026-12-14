import { getRequestUser } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, "GET")) return res;

  const authenticated = await getRequestUser(req, res);
  if (!authenticated) {
    return sendJson(res, 401, { error: "Authentication required" });
  }

  try {
    return sendJson(res, 200, {
      user: {
        id: authenticated.user.id,
        email: authenticated.user.email,
      },
    });
  } catch (error) {
    console.error("User lookup failed", error);
    return sendJson(res, 500, { error: "Unable to load user" });
  }
}
