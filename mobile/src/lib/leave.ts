/** Signs out: this phone's alerts first, while the person can still say so, then the sign-in. */
export async function leave(forgetPhone: () => Promise<unknown>, signOut: () => Promise<unknown>) {
  await forgetPhone().catch(() => {});
  await signOut();
}
