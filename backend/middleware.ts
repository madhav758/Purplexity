
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { supabase } from "./client";



export async function middleware(req: Request, res: Response, next: NextFunction) {
    const token = req.headers.authorization

    const data = await supabase.auth.getUser(token);
    const userId = data.data.user?.id
    if (userId) {
        req.userId = userId;
        next();
    }
    else {
        res.status(403).json({
            message: "Incorrect input"
        })
    }


}

const sha256 = (value: string) => createHash("sha256").update(value).digest();

// Supabase sends this header with its database webhook. Without a configured secret, every call is refused.
export function webhookAuth(req: Request, res: Response, next: NextFunction) {
    const expected = process.env.SUPABASE_WEBHOOK_SECRET;
    if (!expected) {
        console.error("SUPABASE_WEBHOOK_SECRET is not set, so new users cannot be created");
        return res.status(503).json({ error: "Webhook is not configured" });
    }
    if (!timingSafeEqual(sha256(req.get("x-webhook-secret") ?? ""), sha256(expected))) {
        return res.status(401).json({ error: "Unauthorized" });
    }
    next();
}
