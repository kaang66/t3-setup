export interface WorkTreeItem {
  readonly id: string;
  readonly parentId: string | null;
  /** The main chat's turn that started it; one turn's helpers fork from the same trunk node. */
  readonly wave: string;
}

export interface WorkTreePoint {
  /** Columns from the trunk, negative to the left. */
  readonly x: number;
  /** Rows from the root, growing upwards. */
  readonly y: number;
}

export interface WorkTreeLayout {
  /** Bottom to top; `wave` is the turn that forks here, null for the tip and overflow nodes. */
  readonly trunk: ReadonlyArray<{ readonly y: number; readonly wave: string | null }>;
  readonly nodes: ReadonlyMap<string, WorkTreePoint>;
  readonly branches: ReadonlyArray<{
    readonly from: WorkTreePoint;
    readonly to: WorkTreePoint;
  }>;
  readonly minX: number;
  readonly maxX: number;
  readonly height: number;
}

/** Grows the tree from the first turn at the bottom to now at the top. `items` come in start order. */
export function layoutWorkTree(items: ReadonlyArray<WorkTreeItem>, maxSide = 3): WorkTreeLayout {
  const ids = new Set(items.map((item) => item.id));
  const children = new Map<string, WorkTreeItem[]>();
  const waves = new Map<string, WorkTreeItem[]>();
  for (const item of items) {
    const isChild = item.parentId !== null && ids.has(item.parentId);
    const group = isChild ? children : waves;
    const key = isChild ? item.parentId! : item.wave;
    group.set(key, [...(group.get(key) ?? []), item]);
  }
  /** A helper's own helpers grow in pairs along a stem above it, an odd last one on its tip. */
  const rowsOf = (id: string) => {
    const own = children.get(id) ?? [];
    return Array.from({ length: Math.ceil(own.length / 2) }, (_, row) =>
      own.slice(row * 2, row * 2 + 2).map((child) => ({ id: child.id, ...extentOf(child.id) })),
    );
  };
  /** Columns a subtree takes to each side of its node, and rows above it. */
  const extentOf = (id: string): { left: number; right: number; height: number } => {
    const extent = { left: 0.5, right: 0.5, height: 0 };
    for (const [first, second] of rowsOf(id)) {
      extent.left = Math.max(extent.left, first!.left + (second ? first!.right + 0.5 : 0));
      extent.right = Math.max(
        extent.right,
        second ? second.right + second.left + 0.5 : first!.right,
      );
      extent.height += 1 + Math.max(first!.height, second?.height ?? 0);
    }
    return extent;
  };

  const trunk: Array<{ y: number; wave: string | null }> = [{ y: 0, wave: null }];
  const nodes = new Map<string, WorkTreePoint>();
  const branches: Array<WorkTreeLayout["branches"][number]> = [];
  let top = 0;
  const place = (id: string, from: WorkTreePoint, to: WorkTreePoint) => {
    nodes.set(id, to);
    branches.push({ from, to });
    top = Math.max(top, to.y);
    let stem = to;
    for (const [first, second] of rowsOf(id)) {
      const y = stem.y + 1;
      if (second) {
        place(first!.id, stem, { x: to.x - 0.5 - first!.right, y });
        place(second.id, stem, { x: to.x + 0.5 + second.left, y });
      } else {
        place(first!.id, stem, { x: to.x, y });
      }
      const next = { x: to.x, y: y + Math.max(first!.height, second?.height ?? 0) };
      if (second && children.get(id)?.at(-1)?.id !== second.id)
        branches.push({ from: stem, to: next });
      stem = next;
    }
  };

  for (const [key, wave] of waves) {
    let used = { left: 0, right: 0 };
    let base = top;
    trunk.at(-1)!.wave = key;
    for (const item of wave) {
      const extent = extentOf(item.id);
      const width = extent.left + extent.right;
      let side: "left" | "right" = used.left <= used.right ? "left" : "right";
      if (used[side] > 0 && used[side] + width > maxSide) {
        base = top;
        trunk.push({ y: base, wave: null });
        used = { left: 0, right: 0 };
        side = "left";
      }
      const x =
        side === "left" ? -(0.5 + used.left + extent.right) : 0.5 + used.right + extent.left;
      place(item.id, { x: 0, y: base }, { x, y: base + 1 });
      used[side] += width;
    }
    trunk.push({ y: top, wave: null });
  }
  const xs = [0, ...[...nodes.values()].map((node) => node.x)];
  return {
    trunk,
    nodes,
    branches,
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    height: top,
  };
}
