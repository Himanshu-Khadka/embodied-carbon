import type { ConnectionOptions } from "mysql2";
export function migrate(
  target?: string | ConnectionOptions | null,
  log?: (msg: string, fields: object) => void,
): Promise<string[]>;
