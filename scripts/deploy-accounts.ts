export const ACCOUNTS_DATABASE = "sharpen-accounts";
export const ACCOUNTS_MIGRATIONS_DIR = "migrations/accounts";

/** The ID of the named database in `cf d1 list --fields uuid,name --quiet` output. */
export function databaseIdFrom(listOutput: string, name: string): string {
  let databases: unknown;
  try {
    databases = JSON.parse(listOutput);
  } catch {
    databases = [];
  }
  const match = Array.isArray(databases)
    ? databases.find(
        (database) =>
          database?.name === name && typeof database.uuid === "string",
      )
    : undefined;
  if (!match) throw new Error(`Create the ${name} database before deploying.`);
  return match.uuid;
}

export function migrationArgs(databaseId: string): string[] {
  return [
    "d1",
    "migrations",
    "apply",
    databaseId,
    "--dir",
    ACCOUNTS_MIGRATIONS_DIR,
  ];
}
