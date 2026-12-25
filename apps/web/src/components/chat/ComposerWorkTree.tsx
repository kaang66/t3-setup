import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  workflowMemberModelSelection,
  type RuntimeSubagent,
} from "@t3tools/client-runtime/state/subagentRuntime";
import {
  deriveThreadSubagentsOverview,
  type ThreadSubagentOverviewRow,
} from "@t3tools/client-runtime/state/thread-subagents";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { GitForkIcon } from "lucide-react";
import { useState, type ComponentProps } from "react";

import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import {
  useDescendantSubagentShells,
  useHiddenThreadKeys,
  useQuietThreadProjection,
  useReopenedRemoteTasks,
} from "~/state/entities";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { threadFamilies } from "~/state/threads";
import { buildThreadRouteParams } from "~/threadRoutes";

import { useOpenThreadFamily } from "../ThreadRouteView";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { AgentElapsed, WorkflowMemberElapsed } from "./AgentElapsed";
import { SubagentTooltipContent } from "./SubagentTooltipContent";
import { focusOpenedPanelThread } from "./ThreadSubagentsPanel";
import { threadRelationshipStatusLabel } from "./ThreadRelationshipIcon";
import { subagentRowIdentity, toSubagentElapsedInput } from "./threadSubagentsPanel.logic";
import { EnvironmentSubagentAvatar } from "./V2LifecycleRow";
import { layoutWorkTree, type WorkTreePoint } from "./workTree.logic";

const COLUMN = 48;
const ROW = 68;
const MARGIN = 28;

type AgentCard = ComponentProps<typeof SubagentTooltipContent>;

interface WorkTreeAgent {
  readonly id: string;
  readonly parentId: string | null;
  readonly wave: string;
  readonly startedMs: number;
  readonly active: boolean;
  readonly childThreadId: ThreadId | null;
  readonly card: AgentCard;
}

/** Ghost: the button beside the context meter that opens the work done for this chat as a tree. */
export function ComposerWorkTree(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const threadRef = scopeThreadRef(props.environmentId, props.threadId);
  // The projection holds recent turns only; the child chats still tell that older work exists.
  const subagents = useQuietThreadProjection(threadRef)?.projection.subagents ?? [];
  const shells = useDescendantSubagentShells(threadRef);
  if (subagents.length === 0 && shells.length === 0) return null;
  const running = subagents.filter((agent) =>
    ["pending", "running", "waiting"].includes(agent.status),
  ).length;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost-muted"
            size="xs"
            data-ghost-work-tree=""
            aria-label={running > 0 ? gt`Work tree, ${{ running }} running` : gt`Work tree`}
            className="shrink-0"
          />
        }
      >
        <GitForkIcon aria-hidden className="size-3.5" />
        {running > 0 ? <span className="text-2xs font-normal tabular-nums">{running}</span> : null}
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" padding="none">
        <WorkTree threadRef={threadRef} close={() => setOpen(false)} />
      </PopoverPopup>
    </Popover>
  );
}

function WorkTree({
  threadRef,
  close,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly close: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const { environmentId, threadId } = threadRef;
  useOpenThreadFamily(threadRef, true);
  const family = threadFamilyRead(useAtomValue(threadFamilies.familyAtom(environmentId, threadId)));
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const shells = useDescendantSubagentShells(threadRef);
  const hiddenKeys = useHiddenThreadKeys();
  const reopenedRemoteTaskIds = useReopenedRemoteTasks(threadRef);
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(environmentId);
  const [shownId, setShownId] = useState<string | null>(null);

  const overview = deriveThreadSubagentsOverview({
    currentThreadId: threadId,
    projection,
    shells,
    reopenedRemoteTaskIds,
    isThreadHidden: (id) => hiddenKeys.has(threadKey({ environmentId, threadId: id })),
    childShellsComplete: family === "settled",
    resolve: m,
  });

  const agents: WorkTreeAgent[] = [];
  const addRows = (rows: ReadonlyArray<ThreadSubagentOverviewRow>, rootId: string | null) => {
    const ancestors: string[] = [];
    for (const row of rows) {
      const { title, childSelection, providerInstanceId } = subagentRowIdentity(row, gt`Subagent`);
      ancestors.length = row.depth;
      ancestors.push(row.key);
      if (providerInstanceId === undefined) continue;
      const { subagent, workflowGroup } = row;
      const provider = providers?.find((entry) => entry.instanceId === providerInstanceId);
      const shared = { providerInstanceId, provider, providers, driver: provider?.driver };
      const wave = subagent?.runId ?? "";
      agents.push({
        id: row.key,
        parentId: ancestors[row.depth - 1] ?? rootId,
        wave,
        startedMs: row.sortTimeMs,
        active: row.active,
        childThreadId: subagent?.remoteChild === undefined ? row.childThreadId : null,
        card: {
          ...shared,
          driver: shared.driver ?? subagent?.driver,
          title,
          model: subagent?.model ?? null,
          origin: subagent?.origin ?? "app_owned",
          modelSelection: childSelection,
          elapsed: <AgentElapsed agent={toSubagentElapsedInput(row)} />,
          status: row.status,
          result: subagent?.result,
          progress: subagent?.progress,
        },
      });
      const members: ReadonlyArray<RuntimeSubagent> = workflowGroup
        ? [
            ...workflowGroup.phases.flatMap((phase) => phase.members),
            ...workflowGroup.unphasedMembers,
          ]
        : [];
      for (const member of members) {
        const childThreadId = member.childThreadId as ThreadId | null;
        const id = `${row.key}:${member.id}`;
        agents.push({
          id,
          parentId: row.key,
          wave,
          startedMs: Date.parse(member.startedAt ?? member.firstSeenAt),
          active: member.status === "running",
          childThreadId,
          card: {
            ...shared,
            title: member.title,
            model: member.model,
            origin: "provider_native",
            modelSelection: workflowMemberModelSelection(member, providerInstanceId),
            elapsed: <WorkflowMemberElapsed member={member} />,
            status: member.status,
            result: member.result ?? member.error,
            progress: member.progress,
          },
        });
        if (childThreadId !== null) {
          addRows(overview.workflowMemberDescendants.get(childThreadId) ?? [], id);
        }
      }
    }
  };
  addRows(overview.rows, null);
  agents.sort((a, b) => a.startedMs - b.startedMs);

  const tree = layoutWorkTree(agents);
  const width = (tree.maxX - tree.minX) * COLUMN + MARGIN * 2;
  const height = tree.height * ROW + MARGIN * 2;
  const px = ({ x, y }: WorkTreePoint) => ({
    x: (x - tree.minX) * COLUMN + MARGIN,
    y: height - MARGIN - y * ROW,
  });
  const trunkBottom = px({ x: 0, y: 0 });
  const trunkTop = px({ x: 0, y: tree.height });
  const pipes = [
    `M${trunkBottom.x} ${trunkBottom.y}V${trunkTop.y}`,
    ...tree.branches.map((branch) => {
      const from = px(branch.from);
      const to = px(branch.to);
      const middle = (from.y + to.y) / 2;
      return `M${from.x} ${from.y}C${from.x} ${middle} ${to.x} ${middle} ${to.x} ${to.y}`;
    }),
  ].join("");

  const requestOf = (wave: string | null) => {
    const messageId = projection?.runs.find((run) => run.id === wave)?.userMessageId;
    return projection?.messages.find((message) => message.id === messageId)?.text.trim() || null;
  };
  const turnId = (y: number) => `turn:${y}`;
  const shownTurn = tree.trunk.find((node) => turnId(node.y) === shownId);
  const shownAgent =
    agents.find((agent) => agent.id === shownId) ??
    agents.findLast((agent) => agent.active) ??
    agents.at(-1);

  const openAgent = (childThreadId: ThreadId) =>
    trigger((intent) => {
      close();
      const target = openSideThread({
        threadRef: scopeThreadRef(environmentId, childThreadId),
        panelRef: threadRef,
        intent,
        navigate: (ref) =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(ref),
          }),
      });
      if (target === "panel") focusOpenedPanelThread(threadRef, childThreadId);
    });

  return (
    <div className="flex w-96 max-w-full flex-col">
      <div className="max-h-[min(28rem,55vh)] scrollbar-gutter-both overflow-auto overscroll-contain">
        <div className="relative mx-auto" style={{ width, height }}>
          <svg aria-hidden width={width} height={height} fill="none" className="absolute inset-0">
            <path d={pipes} strokeWidth={9} strokeLinecap="round" className="stroke-icon-muted" />
            <path d={pipes} strokeWidth={6.5} strokeLinecap="round" className="stroke-popover" />
          </svg>
          {/* Newest first, so opening it focuses and shows the latest work. */}
          {agents.toReversed().map((agent) => {
            const at = px(tree.nodes.get(agent.id)!);
            return (
              <button
                key={agent.id}
                type="button"
                aria-label={`${agent.card.title}, ${threadRelationshipStatusLabel(agent.card.status, m)}`}
                className={cn(
                  "absolute flex size-8 -translate-1/2 items-center justify-center rounded-full border bg-popover outline-none hover:border-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  agent.card.status === "failed" ? "border-destructive" : "border-icon-muted",
                )}
                style={{ left: at.x, top: at.y }}
                onFocus={() => setShownId(agent.id)}
                onMouseEnter={() => setShownId(agent.id)}
                {...(agent.childThreadId ? openAgent(agent.childThreadId) : {})}
              >
                {agent.active ? (
                  <span
                    aria-hidden
                    className="absolute -inset-px rounded-full border-2 border-foreground motion-safe:animate-pulse"
                  />
                ) : null}
                <EnvironmentSubagentAvatar
                  environmentId={environmentId}
                  providerInstanceId={agent.card.providerInstanceId}
                  driver={agent.card.driver}
                  status={agent.card.status}
                  plain
                />
              </button>
            );
          })}
          {tree.trunk.toReversed().map((node) => {
            const at = px({ x: 0, y: node.y });
            const request = requestOf(node.wave);
            const dot =
              "absolute size-4 -translate-1/2 rounded-full border border-icon-muted bg-popover";
            return request ? (
              <button
                key={node.y}
                type="button"
                aria-label={gt`Your request: ${{ request }}`}
                className={cn(
                  dot,
                  "outline-none hover:border-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                )}
                style={{ left: at.x, top: at.y }}
                onClick={() => setShownId(turnId(node.y))}
                onFocus={() => setShownId(turnId(node.y))}
                onMouseEnter={() => setShownId(turnId(node.y))}
              />
            ) : (
              <span key={node.y} aria-hidden className={dot} style={{ left: at.x, top: at.y }} />
            );
          })}
        </div>
      </div>
      <div className="h-28 overflow-hidden border-t border-border/60 p-3 text-xs">
        {shownTurn ? (
          <>
            <p className="text-muted-foreground">
              <T>Your request</T>
            </p>
            <p className="line-clamp-4">{requestOf(shownTurn.wave)}</p>
          </>
        ) : shownAgent ? (
          <SubagentTooltipContent {...shownAgent.card} />
        ) : null}
      </div>
    </div>
  );
}
