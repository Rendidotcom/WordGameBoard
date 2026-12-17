import crypto from "node:crypto";
import { getRequestUser, getUserClient } from "./_lib/auth.js";
import { normalizeLanguage, validateWordInDictionary } from "./_lib/dictionaries.js";
import { calculateScrabblePoints, normalizeWord } from "./_lib/game.js";
import { requireMethod, sendJson } from "./_lib/http.js";
import {
  annotateSoloMoveMetadata,
  getPlayerWallet,
  recordFallbackMove,
} from "./_lib/supabase.js";

export default async function handler(req, res) {
  if (!requireMethod(req, res, "POST")) return res;
  res.setHeader("Cache-Control", "no-store");

  const authenticated = await getRequestUser(req, res);
  if (!authenticated) {
    return sendJson(res, 401, { error: "Authentication required" });
  }

  const { word, language } = req.body ?? {};
  const normalizedWord = normalizeWord(word);
  const selectedLanguage = normalizeLanguage(language);

  try {
    let addedPoints;
    try {
      addedPoints = calculateScrabblePoints(normalizedWord);
    } catch (error) {
      return sendJson(res, 400, { error: error.message });
    }

    const validation = await validateWordInDictionary(normalizedWord, selectedLanguage);
    if (!validation.valid) {
      return sendJson(res, 400, { error: validation.error });
    }

    const authenticatedClient = getUserClient(authenticated.accessToken);
    const moveId = crypto.randomUUID();
    const { data: creditData, error: creditError } = await authenticatedClient.rpc(
      "credit_points",
      {
        p_user_id: authenticated.user.id,
        p_move_id: moveId,
        p_word: normalizedWord,
        p_points: addedPoints,
        p_language: selectedLanguage,
        p_mode: "solo",
        p_room_code: null,
      },
    );

    if (!creditError && creditData?.[0]) {
      annotateSoloMoveMetadata(authenticated.user, {
        moveId: creditData[0].move_id ?? moveId,
        word: creditData[0].word,
        points: creditData[0].points,
        language: selectedLanguage,
      });
      const wallet = getPlayerWallet(authenticated.user, creditData[0].total_points);
      const move = {
        id: creditData[0].move_id ?? moveId,
        user_id: authenticated.user.id,
        word: creditData[0].word,
        points: creditData[0].points,
        language: selectedLanguage,
        mode: "solo",
        created_at: new Date().toISOString(),
      };
      return sendJson(res, 200, {
        word: creditData[0].word,
        points: wallet.totalPoints,
        availablePoints: wallet.availablePoints,
        addedPoints: creditData[0].points,
        wallet,
        move,
        language: selectedLanguage,
      });
    }

    if (creditError) {
      console.warn("Supabase credit_points failed, trying submit_word:", creditError.message);
      const { data, error } = await authenticatedClient.rpc("submit_word", {
        p_user_id: authenticated.user.id,
        p_word: normalizedWord,
      });

      if (!error && data?.[0]) {
        const resolvedId = data[0].move_id ?? moveId;
        annotateSoloMoveMetadata(authenticated.user, {
          moveId: resolvedId,
          word: data[0].word,
          points: data[0].points,
          language: selectedLanguage,
        });
        const wallet = getPlayerWallet(authenticated.user, data[0].total_points);
        const move = {
          id: resolvedId,
          user_id: authenticated.user.id,
          word: data[0].word,
          points: data[0].points,
          language: selectedLanguage,
          mode: "solo",
          created_at: new Date().toISOString(),
        };
        return sendJson(res, 200, {
          word: data[0].word,
          points: wallet.totalPoints,
          availablePoints: wallet.availablePoints,
          addedPoints: data[0].points,
          wallet,
          move,
          language: selectedLanguage,
        });
      }

      if (error) {
        console.warn("Supabase submit_word failed, using local fallback:", error.message);
      }
    }

    const fallback = recordFallbackMove(
      authenticated.user,
      normalizedWord,
      selectedLanguage,
    );

    return sendJson(res, 200, {
      word: fallback.word,
      points: fallback.wallet.totalPoints,
      availablePoints: fallback.wallet.availablePoints,
      addedPoints: fallback.points,
      wallet: fallback.wallet,
      move: fallback.move,
      language: selectedLanguage,
    });
  } catch (error) {
    console.error("Score update failed", error);
    return sendJson(res, 500, { error: "Unable to update score" });
  }
}
