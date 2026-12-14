import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import cors from "cors";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { fileURLToPath } from "node:url";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const port = Number(process.env.PORT) || 3000;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY must be configured");
}

const configuredSupabaseUrl = supabaseUrl;
const configuredSupabaseAnonKey = supabaseAnonKey;
const supabase = createClient(configuredSupabaseUrl, configuredSupabaseAnonKey);
const app = express();

app.use(cors());
app.use(express.json({ limit: "10kb" }));
app.use(express.static("frontend"));

function getBearerToken(req: Request): string | null {
  const authorization = req.header("authorization");
  if (!authorization?.startsWith("Bearer ")) return null;
  return authorization.slice("Bearer ".length).trim() || null;
}

function authenticatedClient(accessToken: string) {
  return createClient(configuredSupabaseUrl, configuredSupabaseAnonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

app.post("/api/register", async (req, res, next) => {
  try {
    const { username, email, password } = req.body ?? {};
    if (
      typeof username !== "string" ||
      username.trim().length < 3 ||
      username.trim().length > 30 ||
      typeof email !== "string" ||
      !email.trim() ||
      typeof password !== "string" ||
      password.length < 8
    ) {
      res.status(400).json({
        error:
          "Username must be 3-30 characters and password must be at least 8 characters",
      });
      return;
    }

    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { username: username.trim() } },
    });

    if (error || !data.user) {
      res.status(400).json({ error: error?.message ?? "Registration failed" });
      return;
    }

    res.status(201).json({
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
    next(error);
  }
});

app.post("/api/login", async (req, res, next) => {
  try {
    const { email, password } = req.body ?? {};
    if (
      typeof email !== "string" ||
      !email.trim() ||
      typeof password !== "string" ||
      !password
    ) {
      res.status(400).json({ error: "Email and password are required" });
      return;
    }

    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error || !data.session) {
      res.status(401).json({ error: error?.message ?? "Login failed" });
      return;
    }

    const client = authenticatedClient(data.session.access_token);
    const { data: profile, error: profileError } = await client
      .from("ProfileScores")
      .select("id, username, points")
      .eq("id", data.user.id)
      .maybeSingle();

    if (profileError) {
      res.status(500).json({ error: "Unable to load user profile" });
      return;
    }

    const username =
      profile?.username ??
      (data.user.user_metadata.username as string | undefined) ??
      data.user.email ??
      "Player";

    if (!profile) {
      const { error: insertError } = await client
        .from("ProfileScores")
        .insert({ id: data.user.id, username, points: 0 });

      if (insertError) {
        res.status(500).json({ error: "Unable to create user profile" });
        return;
      }
    }

    res.status(200).json({
      message: "Login successful",
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      user: {
        id: data.user.id,
        email: data.user.email,
        username,
        points: profile?.points ?? 0,
      },
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/save-score", async (req, res, next) => {
  try {
    const accessToken = getBearerToken(req);
    if (!accessToken) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    const { word } = req.body ?? {};
    if (
      typeof word !== "string" ||
      word.trim().length < 2 ||
      word.trim().length > 30 ||
      !/^[a-z]+$/i.test(word.trim())
    ) {
      res.status(400).json({ error: "Word must contain 2-30 letters" });
      return;
    }

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(accessToken);

    if (authError || !user) {
      res.status(401).json({ error: "Invalid or expired session" });
      return;
    }

    const client = authenticatedClient(accessToken);
    const normalizedWord = word.trim().toLowerCase();
    const points = normalizedWord.length;
    const { data: profile, error: profileError } = await client
      .from("ProfileScores")
      .select("points")
      .eq("id", user.id)
      .single();

    if (profileError || !profile) {
      res.status(404).json({ error: "User profile not found" });
      return;
    }

    const nextPoints = profile.points + points;
    const { error: updateError } = await client
      .from("ProfileScores")
      .update({ points: nextPoints })
      .eq("id", user.id);

    if (updateError) {
      res.status(500).json({ error: "Unable to update score" });
      return;
    }

    res.status(200).json({
      word: normalizedWord,
      points: nextPoints,
      addedPoints: points,
    });
  } catch (error) {
    next(error);
  }
});

app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use(
  (
    error: unknown,
    _req: Request,
    res: Response,
    _next: NextFunction,
  ) => {
    console.error("Unexpected server error", error);
    res.status(500).json({ error: "Internal server error" });
  },
);

app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
});
