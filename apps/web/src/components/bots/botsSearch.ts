/** What Settings → Bots shows: a bot on the picked machine, or a new one. */
export interface BotsSearch {
  readonly botId?: string;
  readonly new?: true;
}

const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

export function validateBotsSearch(raw: Record<string, unknown>): BotsSearch {
  return nonEmpty(raw.botId) ? { botId: raw.botId } : raw.new === true ? { new: true } : {};
}
