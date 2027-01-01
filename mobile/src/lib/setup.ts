/**
 * Makes one workspace, however many times Continue is pressed. After the first press it looks first, because the
 * workspace may be there already: made, with an answer that never came back. `refresh` returns how many there are, or
 * null when it couldn't tell.
 */
export function setUpOnce() {
  let tried = false;
  return async (create: () => Promise<unknown>, refresh: () => Promise<number | null>) => {
    const look = async () => {
      const n = await refresh();
      if (n === null) throw new Error("We couldn't load your workspace. Check your connection and try again.");
      return n > 0;
    };
    if (tried && (await look())) return;
    tried = true;
    await create();
    await look();
  };
}
