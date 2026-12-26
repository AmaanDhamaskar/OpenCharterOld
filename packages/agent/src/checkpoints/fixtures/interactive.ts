import { FakeChatModel } from "@langchain/core/utils/testing";
import { END, interrupt, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { runWithAgentPrivacy } from "../../privacy/runtime.ts";
import type { JournalCheckpointSaver } from "../saver.ts";

const state = z.strictObject({
  topic: z.string(),
  detail: z
    .strictObject({
      note: z.string(),
      samples: z.array(z.unknown()).optional(),
    })
    .optional(),
  summary: z.string().optional(),
  approved: z.boolean().optional(),
});
const proposal = z.strictObject({ proposal: z.literal("synthetic draft") });

export const checkpointInputSchema = state.pick({ topic: true, detail: true });

export const checkpointGraphData = {
  channels: state.shape,
  nodes: ["approval", "summarize"],
  interrupt: proposal,
  resume: z.boolean(),
};

export function compileCheckpointFixture(
  saver: JournalCheckpointSaver,
  summary: () => void,
  modelCalled: () => void,
  beforeModel: () => Promise<void>,
) {
  const model = new FakeChatModel({});
  return new StateGraph(state)
    .addNode("approval", async () => {
      const approved = interrupt<z.infer<typeof proposal>, boolean>({
        proposal: "synthetic draft",
      });
      await beforeModel();
      modelCalled();
      await runWithAgentPrivacy(model, "invoke", "Synthetic approved draft");
      return { approved };
    })
    .addNode("summarize", () => {
      summary();
      return { summary: "Synthetic summary" };
    })
    .addEdge(START, "approval")
    .addEdge(START, "summarize")
    .addEdge("approval", END)
    .addEdge("summarize", END)
    .compile({ checkpointer: saver });
}
