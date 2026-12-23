// @ts-check
/** Runs parts one after another and goes on after a failure, so that one run names every red part. */
export function tally() {
  /** @type {string[]} */
  const red = [];
  return {
    /** @param {string} name @param {() => unknown} part */
    async run(name, part) {
      try {
        await part();
        return true;
      } catch (error) {
        red.push(name);
        console.error(`${name} failed.`, error);
        return false;
      }
    },
    /** Fails the run when a part did. */
    end() {
      if (red.length) throw new Error(`Failed: ${red.join(", ")}`);
    },
  };
}
