import type { ConnectionOptions } from "mysql2";
export function dbConfig(env?: Record<string, string | undefined>): ConnectionOptions | null;
export function dbProblem(err: unknown): string;
