import { describe, expect, it } from "vite-plus/test";

import { layoutWorkTree, type WorkTreeItem } from "./workTree.logic";

const item = (id: string, wave = "1", parentId: string | null = null): WorkTreeItem => ({
  id,
  wave,
  parentId,
});

describe("layoutWorkTree", () => {
  it("forks one turn's helpers to both sides and grows the next turn above them", () => {
    const tree = layoutWorkTree([item("a"), item("b"), item("c"), item("d", "2")]);
    expect(tree.nodes.get("a")).toEqual({ x: -1, y: 1 });
    expect(tree.nodes.get("b")).toEqual({ x: 1, y: 1 });
    expect(tree.nodes.get("c")).toEqual({ x: -2, y: 1 });
    expect(tree.nodes.get("d")).toEqual({ x: -1, y: 2 });
    expect(tree.trunk).toEqual([
      { y: 0, wave: "1" },
      { y: 1, wave: "2" },
      { y: 2, wave: null },
    ]);
  });

  it("grows a helper's own helpers along a stem above it and keeps the next turn clear", () => {
    const tree = layoutWorkTree([
      item("a"),
      ...["a1", "a2", "a3"].map((id) => item(id, "x", "a")),
      item("b", "2"),
    ]);
    expect(tree.nodes.get("a")).toEqual({ x: -2, y: 1 });
    expect(tree.nodes.get("a1")).toEqual({ x: -3, y: 2 });
    expect(tree.nodes.get("a2")).toEqual({ x: -1, y: 2 });
    expect(tree.nodes.get("a3")).toEqual({ x: -2, y: 3 });
    expect(tree.nodes.get("b")?.y).toBe(4);
  });

  it("never puts two nodes on one spot, however many one turn starts", () => {
    const items = Array.from({ length: 111 }, (_, index) =>
      item(`n${index}`, "1", index % 3 === 0 ? null : `n${index - (index % 9)}`),
    );
    const tree = layoutWorkTree(items);
    const spots = new Set([...tree.nodes.values()].map(({ x, y }) => `${x},${y}`));
    expect(spots.size).toBe(111);
    expect(tree.minX).toBeGreaterThanOrEqual(-4);
    expect(tree.maxX).toBeLessThanOrEqual(4);
  });

  it("keeps a helper whose parent is gone", () => {
    expect(layoutWorkTree([item("a", "1", "gone")]).nodes.get("a")).toEqual({ x: -1, y: 1 });
  });
});
