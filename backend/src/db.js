import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 프로젝트 루트의 .env 로드
dotenv.config({ path: path.resolve(__dirname, "..", "..", ".env") });

const { Pool } = pg;

export const pool = new Pool({
  host: process.env.POSTGRES_HOST || "localhost",
  port: Number(process.env.POSTGRES_PORT || 5432),
  database: process.env.POSTGRES_DB || "jeonju_iot",
  user: process.env.POSTGRES_USER || "jeonju_admin",
  password: process.env.POSTGRES_PASSWORD || "jeonju_pass1234",
  max: 15,
  idleTimeoutMillis: 30000,
});

pool.on("error", (err) => {
  console.error("[PostgreSQL Pool Error]", err.message);
});
