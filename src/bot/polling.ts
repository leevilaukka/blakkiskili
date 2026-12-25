// Long polling that handles updates concurrently.
//
// grammY's `bot.start()` finishes one update before it takes the next, so a slow handler (the
// /data upload to Telegram, a barcode photo download, a backend call) froze the bot for every
// user until it was done. The runner takes updates in parallel instead. Updates from the same
// user still run one after another (`sequentialize` in createBot), so a flow's typed steps
// can't overtake each other.

import { run, type RunnerHandle } from "@grammyjs/runner";
import type { Bot } from "grammy";
import type { Update } from "grammy/types";
import { describeError } from "../lib/redact.ts";
import type { BotContext } from "./context.ts";

/** How long stopping may take: less than Docker's 10 s before it kills the process. */
const STOP_MS = 5_000;

/**
 * The runner's own stop() only stops asking. This one also lets the updates being handled finish
 * (the caller closes the database next), and tells Telegram which ones were taken: it hears that
 * only from the next getUpdates, so those of the last moment, or of a while when Telegram couldn't
 * be reached, came again to the next process, and a drink was logged twice.
 */
export function startPolling(bot: Bot<BotContext>, allowedUpdates: readonly string[]): RunnerHandle {
  let taken = -1;
  bot.api.config.use(async (previous, method, payload, signal) => {
    const answer = await previous(method, payload, signal);
    if (method === "getUpdates" && answer.ok) for (const u of answer.result as Update[]) taken = Math.max(taken, u.update_id);
    return answer;
  });
  const runner = run(bot, {
    runner: { fetch: { allowed_updates: [...allowedUpdates] as never } },
  });
  const confirm = async () => {
    // With this offset Telegram forgets the ones before it; the one it may answer with stays there.
    const next = taken + 1;
    if (next > 0) await bot.api.getUpdates({ offset: next, limit: 1, timeout: 0 }, AbortSignal.timeout(STOP_MS) as never);
  };
  const finish = async () => {
    for (let waited = 0; runner.size() > 0 && waited < STOP_MS; waited += 20) await Bun.sleep(20);
    if (runner.size() > 0) console.warn(`Stopped with ${runner.size()} update(s) still being handled`);
  };
  return {
    ...runner,
    async stop() {
      await runner.stop();
      await Promise.all([finish(), confirm().catch((e) => console.warn("Could not tell Telegram which updates were taken:", describeError(e)))]);
    },
  };
}
