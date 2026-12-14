import { createClient } from "@supabase/supabase-js";

let client;

function getConfiguration() {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY must be configured");
  }

  return { url, anonKey };
}

export function getSupabaseClient() {
  const { url, anonKey } = getConfiguration();
  client ??= createClient(url, anonKey);
  return client;
}

export function getAuthenticatedClient(accessToken) {
  const { url, anonKey } = getConfiguration();
  return createClient(url, anonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}
