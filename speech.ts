import express from "express";
import cookieParser from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import Groq, { toFile } from "groq-sdk";
import type { database } from "./database.ts";

export function speech(
  db: ReturnType<typeof database> | undefined,
  cookie: string,
) {
  const formats = new Map([
    ["audio/webm", "webm"],
    ["audio/mp4", "mp4"],
    ["audio/ogg", "ogg"],
    ["audio/wav", "wav"],
  ]);
  const router = express.Router();
  router.post(
    "/",
    cookieParser(),
    rateLimit({ windowMs: 60000, limit: 6, legacyHeaders: false }),
    async (req, res, next) => {
      res.set("Cache-Control", "no-store");
      const token = req.cookies[cookie];
      if (typeof token !== "string" || !db || !(await db.valid(token)))
        return res.sendStatus(401);
      if (
        req.get("sec-fetch-site") &&
        req.get("sec-fetch-site") !== "same-origin"
      )
        return res.sendStatus(403);
      if (!formats.has(req.get("content-type")?.split(";")[0] ?? ""))
        return res.sendStatus(415);
      next();
    },
    express.raw({ type: "audio/*", limit: "1mb" }),
    async (req, res) => {
      if (!Buffer.isBuffer(req.body) || req.body.length < 500)
        return res.sendStatus(400);
      const type = req.get("content-type")!.split(";")[0];
      try {
        const result = await new Groq({
          timeout: 18000,
          maxRetries: 0,
        }).audio.transcriptions.create({
          model: "whisper-large-v3-turbo",
          file: await toFile(req.body, "voice." + formats.get(type), { type }),
          temperature: 0,
          ...(req.query.lang === "hi" ? { language: "hi" } : {}),
        });
        const text = result.text.trim();
        if (!text || text.length > 500) return res.sendStatus(422);
        res.json({ text });
      } catch (e) {
        res.sendStatus(
          e instanceof Groq.APIError && e.status === 429 ? 429 : 502,
        );
      }
    },
  );
  return router;
}
