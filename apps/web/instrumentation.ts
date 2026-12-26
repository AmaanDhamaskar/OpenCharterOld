export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startAssistantReleaseExpiry } =
      await import("./lib/agent/source/handoff.ts");
    startAssistantReleaseExpiry();
  }
}
