export async function apiRequest(path, options = {}) {
  const response = await fetch(path, {
    cache: "no-store",
    ...options,
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
  });

  const data = await response.json().catch(() => ({
    error: "The server returned an invalid response",
  }));

  if (!response.ok) {
    const err = new Error(data.error || "Request failed");
    err.status = response.status;
    throw err;
  }

  return data;
}

export function register(username, email, password) {
  return apiRequest("/api/register", {
    method: "POST",
    body: JSON.stringify({ username, email, password }),
  });
}

export function login(email, password) {
  return apiRequest("/api/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function getProfile() {
  return apiRequest("/api/profile");
}

export function redeemReward(rewardId) {
  return apiRequest("/api/redeem", {
    method: "POST",
    body: JSON.stringify({ rewardId }),
  });
}

export function syncAccount(moves) {
  return apiRequest("/api/sync", {
    method: "POST",
    body: JSON.stringify({ moves }),
  });
}

export function logout() {
  return apiRequest("/api/logout", { method: "POST" });
}
