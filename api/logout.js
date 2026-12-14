import { clearSessionCookies } from "./_lib/auth.js";
import { requireMethod, sendJson } from "./_lib/http.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, "POST")) return res;
  clearSessionCookies(req, res);
  return sendJson(res, 200, { message: "Logged out" });
}
