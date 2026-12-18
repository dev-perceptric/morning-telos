// The LinkedIn kill switch (Omniscient's docs/linkedin-plan.md, "Kill switch"). Nothing goes out on LinkedIn unless the server's
// LINKEDIN_LIVE is on and the workspace's own switch (workspaces.linkedin_live, 043) is on. Otherwise every LinkedIn
// send Midas makes is a dry run that logs what it would send.

const ON = new Set(["1", "true", "on", "yes"]);

/** The server's switch: LINKEDIN_LIVE, off unless set. */
export const linkedinLiveEnv = (env: NodeJS.ProcessEnv = process.env) => ON.has((env.LINKEDIN_LIVE ?? "").trim().toLowerCase());

/** Whether a LinkedIn step really sends: both switches on. */
export const sendsForReal = (workspaceLive: boolean, env: NodeJS.ProcessEnv = process.env) => workspaceLive && linkedinLiveEnv(env);
