const SESSION_KEY = "word-game-board-session";

export async function apiRequest(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
  });

  const data = await response.json().catch(() => ({
    error: "The server returned an invalid response",
  }));

  if (!response.ok) {
    throw new Error(data.error || "Request failed");
  }

  return data;
}

export function getSession() {
  try {
    const value = sessionStorage.getItem(SESSION_KEY);
    return value ? JSON.parse(value) : null;
  } catch {
    sessionStorage.removeItem(SESSION_KEY);
    return null;
  }
}

export function saveSession(session) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
}

export async function register(username, email, password) {
  return apiRequest("/api/register", {
    method: "POST",
    body: JSON.stringify({ username, email, password }),
  });
}

export async function login(email, password) {
  const data = await apiRequest("/api/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });

  saveSession({
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    user: data.user,
  });

  return data;
}
