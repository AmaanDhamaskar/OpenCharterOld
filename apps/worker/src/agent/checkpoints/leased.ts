import { createLeasedAgentJournal } from "../journal/leased.ts";
import { createCheckpointJournal } from "./index.ts";

export function createLeasedCheckpointStorage(
  ...[guard, ownership, options]: Parameters<typeof createLeasedAgentJournal>
) {
  const history = createLeasedAgentJournal(guard, ownership, options);
  return {
    history,
    journal: createCheckpointJournal(history, ownership.signal),
    outputJournal: createCheckpointJournal(history, ownership.signal, "output"),
  };
}
