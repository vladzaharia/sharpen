/** What the log says of a failure. Only the database's own words are kept: any other message may hold what a person wrote. */
export const fault = (error: unknown) =>
  error instanceof Error
    ? /: SQLITE_[A-Z_]+( \(extended: SQLITE_[A-Z_]+\))?$/.test(error.message)
      ? `${error.name}: ${error.message.slice(0, 200)}`
      : error.name
    : typeof error;
