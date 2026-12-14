import {
  clearSession,
  getSession,
  login,
  register,
} from "./auth.js";

const elements = {
  auth: document.getElementById("auth"),
  game: document.getElementById("game"),
  registerForm: document.getElementById("register-form"),
  loginForm: document.getElementById("login-form"),
  username: document.getElementById("user-name"),
  points: document.getElementById("user-points"),
  wordInput: document.getElementById("word-input"),
  submitWord: document.getElementById("submit-word"),
  wordList: document.getElementById("word-list"),
  logout: document.getElementById("logout"),
  status: document.getElementById("status"),
};

let session = getSession();

function showStatus(message, isError = true) {
  elements.status.textContent = message;
  elements.status.classList.toggle("error", isError);
  elements.status.classList.toggle("success", !isError);
}

function showGame() {
  elements.auth.classList.add("hidden");
  elements.game.classList.remove("hidden");
  elements.username.textContent = session.user.username;
  elements.points.textContent = session.user.points.toString();
}

function showAuth() {
  elements.game.classList.add("hidden");
  elements.auth.classList.remove("hidden");
  elements.username.textContent = "";
  elements.points.textContent = "0";
  elements.wordList.replaceChildren();
  showStatus("");
}

async function validateWord(word) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`,
      { signal: controller.signal },
    );
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

elements.registerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(elements.registerForm);

  try {
    const result = await register(
      form.get("username").toString().trim(),
      form.get("email").toString().trim(),
      form.get("password").toString(),
    );
    elements.registerForm.reset();
    showStatus(result.message, false);
  } catch (error) {
    showStatus(error.message);
  }
});

elements.loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(elements.loginForm);

  try {
    const result = await login(
      form.get("email").toString().trim(),
      form.get("password").toString(),
    );
    session = getSession();
    elements.loginForm.reset();
    showStatus("");
    showGame();
    return result;
  } catch (error) {
    showStatus(error.message);
  }
});

elements.submitWord.addEventListener("click", async () => {
  if (!session) return;

  const word = elements.wordInput.value.trim().toLowerCase();
  if (!word) {
    showStatus("Enter a word");
    return;
  }

  elements.submitWord.disabled = true;
  try {
    if (!(await validateWord(word))) {
      showStatus("Invalid word");
      return;
    }

    const response = await fetch("/api/save-score", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.accessToken}`,
      },
      body: JSON.stringify({ word }),
    });
    const data = await response.json().catch(() => ({
      error: "The server returned an invalid response",
    }));

    if (!response.ok) {
      throw new Error(data.error || "Unable to update score");
    }

    session.user.points = data.points;
    sessionStorage.setItem(
      "word-game-board-session",
      JSON.stringify(session),
    );
    elements.points.textContent = data.points.toString();

    const item = document.createElement("li");
    item.textContent = `${data.word} (+${data.addedPoints})`;
    elements.wordList.append(item);
    elements.wordInput.value = "";
    showStatus("Score updated", false);
  } catch (error) {
    showStatus(error.message);
  } finally {
    elements.submitWord.disabled = false;
  }
});

elements.logout.addEventListener("click", () => {
  clearSession();
  session = null;
  showAuth();
});

if (session?.accessToken && session?.user) {
  showGame();
} else {
  clearSession();
  showAuth();
}
