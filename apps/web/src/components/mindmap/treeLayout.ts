import type { Node, Edge } from "@xyflow/react";
import type { MindMapNodeBase } from "@avana/contracts";
import {
  type LayoutOptions,
  type RoutedEdgeResult,
  type SharedBranchChild,
  type SharedBranchEdgeResult,
  measureTextWidth,
  calculateNodeDimensions,
  createOrthogonalPath,
  lineSegmentIntersectsBoxInterior,
  doesOrthogonalEdgeIntersectNode,
  createWaypointOrthogonalPath,
  isPathIntersectingAnyBox,
  getBranchLane,
  routeCollisionFreeEdge,
  routeSharedBranchGroup,
  computeRtlTreeLayout as computeDomainRtlTreeLayout,
  getOptimalHandles,
  getDescendantNodeIds,
} from "@avana/domain";

export type { LayoutOptions, RoutedEdgeResult, SharedBranchChild, SharedBranchEdgeResult };
export {
  measureTextWidth,
  calculateNodeDimensions,
  createOrthogonalPath,
  lineSegmentIntersectsBoxInterior,
  doesOrthogonalEdgeIntersectNode,
  createWaypointOrthogonalPath,
  isPathIntersectingAnyBox,
  getBranchLane,
  routeCollisionFreeEdge,
  routeSharedBranchGroup,
  getOptimalHandles,
  getDescendantNodeIds,
};

export function computeRtlTreeLayout(
  rootNodeId: string,
  nodesDict: Record<string, MindMapNodeBase & { isUserCustom?: boolean; isOverridden?: boolean; userNote?: string }>,
  options: LayoutOptions = {},
): { nodes: Node[]; edges: Edge[] } {
  return computeDomainRtlTreeLayout(rootNodeId, nodesDict, options) as unknown as {
    nodes: Node[];
    edges: Edge[];
  };
}
