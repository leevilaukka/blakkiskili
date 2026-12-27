// Per-user flood protection: stops a script or a stuck client from hammering the bot and
// stuffing the database. Kept in memory only (keyed by Telegram id in the bot, by account or
// IP address on the website; never persisted).
//
// With an Escalation (the bots), someone who floods again and again gets a cooldown: no answers
// at all for a while, twice as long each time, until they have been quiet for a day. Also in
// memory only; lasting restrictions are an admin's (src/services/restrictions.ts).

import { platformLocale, withLocale } from "../i18n.ts";
import type { MiddlewareFn } from "grammy";
import type { BotContext } from "./context.ts";
import { fmt } from "../lib/format.ts";
import { S } from "../strings.ts";

/**
 * "warn" is the first hit over the limit in a window; "cooldown" is that hit when it starts a
 * cooldown instead; "drop" is any later hit, over the limit or in a cooldown.
 */
export type Verdict = "ok" | "warn" | "cooldown" | "drop";

export interface Escalation {
  /** This many windows over the limit within `withinMs` start a cooldown. */
  strikes: number;
  withinMs: number;
  /** The first cooldown; each next one is twice as long, up to `maxMs`. */
  firstMs: number;
  maxMs: number;
  /** Quiet this long after the last strike or cooldown, and it starts over from `firstMs`. */
  resetMs: number;
}

/** Three floods (30 updates a minute each) within ten minutes: 10 min, then 20 min, …, a day at most. */
export const BOT_ESCALATION: Escalation = {
  strikes: 3,
  withinMs: 10 * 60_000,
  firstMs: 10 * 60_000,
  maxMs: 24 * 3600_000,
  resetMs: 24 * 3600_000,
};

interface Offender {
  strikes: number[];
  /** Cooldowns so far (the next one is firstMs × 2^level). */
  level: number;
  /** In a cooldown until this time (epoch ms). */
  until: number;
  lastStrike: number;
}

export class RateLimiter {
  private readonly windows = new Map<string | number, { start: number; count: number }>();
  private readonly offenders = new Map<string | number, Offender>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => Date.now(),
    private readonly escalation: Escalation | null = null,
  ) {}

  /** Counts one more for the key. `limit`: its own limit this time, in place of the usual. */
  hit(key: string | number, limit = this.limit): Verdict {
    const t = this.now();
    if (this.cooldownLeft(key) > 0) return "drop";
    let w = this.windows.get(key);
    if (!w || t - w.start >= this.windowMs) {
      if (this.windows.size > 10_000) this.sweep(t);
      w = { start: t, count: 0 };
      this.windows.set(key, w);
    }
    w.count += 1;
    if (w.count <= limit) return "ok";
    if (w.count > limit + 1) return "drop";
    return this.strike(key, t) ? "cooldown" : "warn";
  }

  /** How long the key's cooldown still lasts (ms), 0 when it isn't in one. */
  cooldownLeft(key: string | number): number {
    const o = this.offenders.get(key);
    return o ? Math.max(0, o.until - this.now()) : 0;
  }

  /** Records a window over the limit; whether it started a cooldown. */
  private strike(key: string | number, t: number): boolean {
    const e = this.escalation;
    if (!e) return false;
    let o = this.offenders.get(key);
    if (o && t - Math.max(o.lastStrike, o.until) >= e.resetMs) o = undefined;
    if (!o) {
      if (this.offenders.size > 10_000) this.sweep(t);
      o = { strikes: [], level: 0, until: 0, lastStrike: t };
      this.offenders.set(key, o);
    }
    o.lastStrike = t;
    o.strikes = [...o.strikes.filter((s) => t - s < e.withinMs), t];
    if (o.strikes.length < e.strikes) return false;
    o.until = t + Math.min(e.maxMs, e.firstMs * 2 ** o.level);
    o.level += 1;
    o.strikes = [];
    this.windows.delete(key);
    return true;
  }

  private sweep(t: number) {
    for (const [k, w] of this.windows) if (t - w.start >= this.windowMs) this.windows.delete(k);
    const reset = this.escalation?.resetMs ?? 0;
    for (const [k, o] of this.offenders) if (t - Math.max(o.lastStrike, o.until) >= reset) this.offenders.delete(k);
  }
}

/** The cooldown notice, with its length in whole minutes (no markup: callback answers are plain text). */
export const cooldownText = (ms: number) => fmt(S.restricted.cooldown, { minutes: Math.max(1, Math.ceil(ms / 60_000)) });

export function rateLimit(limiter: RateLimiter): MiddlewareFn<BotContext> {
  return async (ctx, next) => {
    const id = ctx.from?.id;
    // Inline queries fire on every keystroke; they're read-only and cheap, so don't count them.
    if (id === undefined || ctx.inlineQuery) return next();
    const verdict = limiter.hit(id);
    if (verdict === "ok") return next();
    if (verdict === "warn" || verdict === "cooldown") {
      // Before the account is read (floods are dropped early), so in the platform's language.
      const text = withLocale(platformLocale(ctx.from?.language_code), () =>
        verdict === "cooldown" ? cooldownText(limiter.cooldownLeft(id)) : S.restricted.flood,
      );
      if (ctx.callbackQuery) await ctx.answerCallbackQuery({ text }).catch(() => {});
      else if (ctx.chat?.type === "private") await ctx.reply(text).catch(() => {});
    } else if (ctx.callbackQuery) {
      await ctx.answerCallbackQuery().catch(() => {});
    }
  };
}
