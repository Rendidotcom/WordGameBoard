import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import cors from "cors";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const port = Number(process.env.PORT) || 3000;
const app = express();

app.use(cors());
app.use(express.json({ limit: "10kb" }));
app.use(express.static("frontend"));

async function runApi(
  modulePath: string,
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const module = await import(modulePath);
    await module.default(req, res);
  } catch (error) {
    next(error);
  }
}

app.post("/api/register", (req, res, next) =>
  runApi("../../api/register.js", req, res, next),
);
app.post("/api/login", (req, res, next) =>
  runApi("../../api/login.js", req, res, next),
);
app.post("/api/logout", (req, res, next) =>
  runApi("../../api/logout.js", req, res, next),
);
app.get("/api/profile", (req, res, next) =>
  runApi("../../api/profile.js", req, res, next),
);
app.post("/api/save-score", (req, res, next) =>
  runApi("../../api/save-score.js", req, res, next),
);

app.use((_req, res) => {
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
