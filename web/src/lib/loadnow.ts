import type { AdminLoadNow } from "#shared/api.ts";

const tenths = (n: number) => Math.round(n * 10) / 10;

/** The processor's use (%) between two answers of GET /api/admin/load/now; null when it can't be told, as after a restart. */
export function usageBetween(a: AdminLoadNow | null, b: AdminLoadNow): { botUse: number | null; serverUse: number | null } {
  if (!a || a.startedAt !== b.startedAt || b.clockMs <= a.clockMs) return { botUse: null, serverUse: null };
  const total = a.cpu && b.cpu ? b.cpu.total - a.cpu.total : 0;
  return {
    botUse: tenths((100 * (b.botCpuMs - a.botCpuMs)) / (b.clockMs - a.clockMs)),
    serverUse: total > 0 ? tenths((100 * (b.cpu!.busy - a.cpu!.busy)) / total) : null,
  };
}
