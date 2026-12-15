/** Compare OCF dates and opaque IDs without depending on the host locale. */
export function compareText(left: string, right: string): number {
  return left < right ? -1 : Number(left > right);
}

class ReadyQueue {
  private readonly entries: number[] = [];

  push(rank: number) {
    const entries = this.entries;
    let index = entries.length;
    entries.push(rank);
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (entries[parent] <= rank) break;
      entries[index] = entries[parent];
      index = parent;
    }
    entries[index] = rank;
  }

  take(): number | undefined {
    const entries = this.entries;
    const first = entries[0];
    const last = entries.pop();
    if (last === undefined || entries.length === 0) return first;

    let index = 0;
    for (let child = 1; child < entries.length; child = 2 * index + 1) {
      if (child + 1 < entries.length && entries[child + 1] < entries[child])
        child += 1;
      if (entries[child] >= last) break;
      entries[index] = entries[child];
      index = child;
    }
    entries[index] = last;
    return first;
  }
}

/** Emit the earliest preferred ready item. Dependencies must belong to the input. */
export function orderByDependencies<T>(
  preferred: readonly T[],
  prerequisites: ReadonlyMap<T, ReadonlySet<T>>,
): T[] | undefined {
  const rank = new Map(preferred.map((item, index) => [item, index]));
  const waiting = preferred.map((item) => prerequisites.get(item)?.size ?? 0);
  const dependents = preferred.map((): number[] => []);
  for (const [item, dependencies] of prerequisites) {
    const index = rank.get(item)!;
    for (const dependency of dependencies) {
      dependents[rank.get(dependency)!].push(index);
    }
  }

  const ready = new ReadyQueue();
  for (const [index, count] of waiting.entries()) {
    if (count === 0) ready.push(index);
  }
  const ordered: T[] = [];
  for (let index = ready.take(); index !== undefined; index = ready.take()) {
    ordered.push(preferred[index]);
    for (const dependent of dependents[index]) {
      if (--waiting[dependent] === 0) ready.push(dependent);
    }
  }
  return ordered.length === preferred.length ? ordered : undefined;
}
