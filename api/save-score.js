import { metric } from "@vercel/functions";
import { getRequestUser } from "./_lib/auth.js";
import { normalizeLanguage, validateWordInDictionary } from "./_lib/dictionaries.js";
import { calculateScrabblePoints, normalizeWord } from "./_lib/game.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import { getPointsClient } from "./_lib/supabase.js";
import { getPersistentWallet } from "./_lib/wallet.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, "POST")) return res;
  res.setHeader("Cache-Control", "no-store");
  const startedAt = performance.now();
  let outcome = "error";

  try {
    const authenticated = await getRequestUser(req, res);
    if (!authenticated) {
      outcome = "unauthorized";
      return sendJson(res, 401, { error: "Authentication required" });
    }

    const { word, language } = req.body ?? {};
    const normalizedWord = normalizeWord(word);
    const selectedLanguage = normalizeLanguage(language);

    try {
      calculateScrabblePoints(normalizedWord);
    } catch (error) {
      outcome = "rejected";
      return sendJson(res, 400, { error: error.message });
    }

    const validation = await validateWordInDictionary(normalizedWord, selectedLanguage);
    if (!validation.valid) {
      outcome = "rejected";
      return sendJson(res, 400, { error: validation.error });
    }

    const client = getPointsClient(authenticated.accessToken);
    const { data, error } = await client.rpc("submit_word", {
      p_user_id: authenticated.user.id,
      p_word: normalizedWord,
      p_language: selectedLanguage,
    });

    if (error || !data?.[0]) {
      console.error("Persistent solo score update failed", error);
      return sendJson(res, 500, {
        error: "Poin gagal disimpan. Periksa konfigurasi dan migration Supabase.",
      });
    }

    const { wallet } = await getPersistentWallet(client, authenticated.user);
    const move = {
      id: data[0].move_id,
      user_id: authenticated.user.id,
      word: data[0].word,
      points: data[0].points,
      language: selectedLanguage,
      mode: "solo",
      created_at: new Date().toISOString(),
    };

    outcome = "success";
    return sendJson(res, 200, {
      word: data[0].word,
      points: wallet.totalPoints,
      availablePoints: wallet.availablePoints,
      addedPoints: data[0].points,
      wallet,
      move,
      language: selectedLanguage,
    });
  } catch (error) {
    console.error("Score update failed", error);
    return sendJson(res, 500, {
      error:
        error instanceof Error && error.message.includes("SUPABASE_SERVICE_ROLE_KEY")
          ? error.message
          : "Unable to update score",
    });
  } finally {
    metric("points.solo_credit", 1, { outcome });
    metric("points.solo_credit.duration_ms", performance.now() - startedAt);
  }
}
