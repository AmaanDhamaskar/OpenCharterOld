import { OCF_VALIDATION_LIMITS } from "./json-input.ts";
import { orderByDependencies } from "./replay-order.ts";
import {
  addDependency,
  recordField,
  recordList,
  rejectRelationship,
  textField,
  textList,
} from "./relationship-types.ts";
import type {
  JsonFields,
  OcfIssuance,
  OcfRecord,
  OcfTransaction,
} from "./relationship-types.ts";

interface VestingGraph {
  version: 1;
  conditions: ReadonlyMap<string, JsonFields>;
  ordered: readonly JsonFields[];
  prerequisites: ReadonlyMap<JsonFields, ReadonlySet<JsonFields>>;
  size: number;
}

type VestingReferences =
  VestingGraph | { version: 2; events: ReadonlySet<string> };

interface VestingBarrier {
  readonly date: string;
  readonly kind: "vesting_barrier";
}

export type ReplayNode = OcfTransaction | VestingBarrier;

export interface RecordedVesting {
  graph: VestingGraph;
  events: Map<JsonFields, OcfTransaction[]>;
}

export function indexVestingReferences(terms: OcfRecord): VestingReferences {
  if (terms.statements !== undefined) {
    const events = new Set<string>();
    for (const statement of recordList(terms, "statements")) {
      const event = recordField(statement, "event_condition");
      if (event) events.add(textField(event, "event_id")!);
    }
    return { version: 2, events };
  }

  const conditions = new Map<string, JsonFields>();
  for (const condition of recordList(terms, "vesting_conditions")) {
    const id = textField(condition, "id")!;
    if (conditions.has(id)) rejectRelationship("duplicate_edge");
    conditions.set(id, condition);
  }

  const prerequisites = new Map<JsonFields, Set<JsonFields>>();
  for (const condition of conditions.values()) {
    for (const next of textList(condition, "next_condition_ids")) {
      const dependent = conditions.get(next);
      if (!dependent) rejectRelationship("missing_reference");
      addDependency(prerequisites, dependent, condition);
    }
    const relative = textField(
      recordField(condition, "trigger")!,
      "relative_to_condition_id",
    );
    if (relative !== undefined) {
      const anchor = conditions.get(relative);
      if (!anchor) rejectRelationship("missing_reference");
      addDependency(prerequisites, condition, anchor);
    }
  }

  const ordered = orderByDependencies([...conditions.values()], prerequisites);
  if (!ordered) rejectRelationship("cyclic_relationship");
  let size = ordered.length;
  for (const edges of prerequisites.values()) size += edges.size;
  return { version: 1, conditions, ordered, prerequisites, size };
}

export function checkVestingReferences(
  issuance: OcfIssuance,
  terms: ReadonlyMap<string, VestingReferences>,
): VestingReferences | undefined {
  const v1 = textField(issuance, "vesting_terms_id");
  const v2 = textField(issuance, "vesting_template_id");
  const id = v1 ?? v2;
  if (id === undefined) return;
  const references = terms.get(id);
  if (!references) rejectRelationship("missing_reference");
  if (references.version !== (v1 === undefined ? 2 : 1))
    rejectRelationship("wrong_reference_type");
  return references;
}

export function checkVestingEvent(
  event: OcfTransaction,
  references: VestingReferences | undefined,
) {
  const eventId = textField(event, "event_id");
  if (eventId !== undefined) {
    if (!references) rejectRelationship("missing_reference");
    if (references.version !== 2) rejectRelationship("wrong_reference_type");
    if (!references.events.has(eventId))
      rejectRelationship("missing_reference");
    return;
  }

  if (!references) rejectRelationship("missing_reference");
  if (references.version !== 1) rejectRelationship("wrong_reference_type");
  const condition = references.conditions.get(
    textField(event, "vesting_condition_id")!,
  );
  if (!condition) rejectRelationship("missing_reference");
  const trigger = recordField(condition, "trigger")!;
  const expected =
    event.object_type === "TX_VESTING_START"
      ? "VESTING_START_DATE"
      : "VESTING_EVENT";
  if (textField(trigger, "type") !== expected)
    rejectRelationship("wrong_reference_type");
  return { graph: references, condition };
}

export function addVestingDependencies(
  recorded: Iterable<RecordedVesting>,
  prerequisites: Map<ReplayNode, Set<ReplayNode>>,
): VestingBarrier[] {
  const barriers: VestingBarrier[] = [];
  let workRemaining = OCF_VALIDATION_LIMITS.nodes;

  // A shared barrier joins prerequisites without a pairwise expansion of events.
  function join(nodes: readonly ReplayNode[]): ReplayNode | undefined {
    if (nodes.length < 2) return nodes[0];
    let date = nodes[0].date;
    for (const node of nodes) if (node.date > date) date = node.date;
    const barrier: VestingBarrier = { kind: "vesting_barrier", date };
    barriers.push(barrier);
    prerequisites.set(barrier, new Set(nodes));
    return barrier;
  }

  for (const { graph, events } of recorded) {
    if (events.size < 2) continue;
    workRemaining -= graph.size;
    if (workRemaining < 0) rejectRelationship("input_limit");

    const completed = new Map<JsonFields, ReplayNode>();
    for (const condition of graph.ordered) {
      const ancestors: ReplayNode[] = [];
      for (const parent of graph.prerequisites.get(condition) ?? []) {
        const completion = completed.get(parent);
        if (completion) ancestors.push(completion);
      }
      const prerequisite = join(ancestors);
      const conditionEvents = events.get(condition);
      if (conditionEvents && prerequisite) {
        for (const event of conditionEvents) {
          if (event.date < prerequisite.date)
            rejectRelationship("invalid_date_order");
          addDependency(prerequisites, event, prerequisite);
        }
      }
      const completion = conditionEvents ? join(conditionEvents) : prerequisite;
      if (completion) completed.set(condition, completion);
    }
  }
  return barriers;
}
