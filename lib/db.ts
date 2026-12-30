import postgres from "postgres";

// Vercel functions are fresh processes per invocation, so keep the pool tiny —
// there's no benefit to holding a large connection pool across invocations.
let sql: ReturnType<typeof postgres> | null = null;

export function getDb() {
  if (!sql) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set");
    }
    // The driver waits 30 seconds by default, which is longer than a function
    // may run: an unreachable database would end in a timeout, not an error.
    sql = postgres(connectionString, { max: 1, connect_timeout: 5 });
  }
  return sql;
}
