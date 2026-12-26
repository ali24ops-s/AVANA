/**
 * Standalone Offline Interactive HTML Exporter for AVANA Mind Map.
 *
 * Guarantees:
 * - 100% self-contained single file with zero external dependencies (no CDN, no remote scripts).
 * - Full offline operation in all modern browsers.
 * - Pan, Zoom, Fit to View, and Reset View.
 * - Multi-field Deep Search with live highlight and match navigation.
 * - 100% visible mind map hierarchy with fully expanded nodes and subtrees.
 * - Comprehensive Educational Detail Drawer on node click (structured details, exam tips, notes).
 * - Embedded Estedad WOFF2 font in Base64 (SIL OFL) for authentic AVANA typography.
 * - Strict XSS prevention using safe HTML escaping.
 */

import type { MindMapPayload } from "@avana/contracts";
import { computeEffectiveMindMap } from "../mind-map.js";
import { escapeHtml } from "./mindMapExportUtils.js";
import { ESTEDAD_REGULAR_WOFF2_BASE64, ESTEDAD_BOLD_WOFF2_BASE64 } from "./estedadFontBase64.js";
import { AVANA_LOGO_SVG, AVANA_WEBSITE_URL, AVANA_WEBSITE_DISPLAY } from "./avanaLogoSvg.js";
import { calculateNodeDimensions, computeRtlTreeLayout } from "./treeLayout.js";


export function buildMindMapHtml(
  payload: MindMapPayload,
  _initialCollapsedNodeIds: Set<string> = new Set(),
  title = "مایندمپ تعاملی AVANA",
  chapterTitle?: string,
  renderChemicalSvg?: (smiles: string) => string | null,
): string {
  const effective = computeEffectiveMindMap(payload);

  // 1. Compute tree depths for all nodes
  const nodeDepths: Record<string, number> = {};
  nodeDepths[effective.rootNodeId] = 0;
  const q = [effective.rootNodeId];
  while (q.length > 0) {
    const curr = q.shift()!;
    const d = nodeDepths[curr] ?? 0;
    for (const node of Object.values(effective.nodes)) {
      if (node.parentId === curr) {
        nodeDepths[node.id] = d + 1;
        q.push(node.id);
      }
    }
  }

  // 2. Precompute exact individual node dimensions using calculateNodeDimensions
  const dimensions: Record<string, { width: number; height: number }> = {};
  for (const [id, node] of Object.entries(effective.nodes)) {
    const depth = nodeDepths[id] ?? (id === effective.rootNodeId ? 0 : 1);
    dimensions[id] = calculateNodeDimensions(node.title, depth, {
      hasDescription: Boolean(node.shortDescription),
      description: node.shortDescription,
      hasIndicators: Boolean(
        node.isUserCustom ||
        node.isOverridden ||
        node.userNote,
      ),
      isRoot: id === effective.rootNodeId,
    });
  }

  // 3. Precompute sorted children for each parent
  const sortedChildren: Record<string, string[]> = {};
  for (const node of Object.values(effective.nodes)) {
    if (node.parentId) {
      if (!sortedChildren[node.parentId]) {
        sortedChildren[node.parentId] = [];
      }
      sortedChildren[node.parentId].push(node.id);
    }
  }
  for (const list of Object.values(sortedChildren)) {
    list.sort((a, b) => {
      const nodeA = effective.nodes[a];
      const nodeB = effective.nodes[b];
      return (nodeA?.sortOrder ?? 0) - (nodeB?.sortOrder ?? 0);
    });
  }

  // 4. Initial layout computed using core engine with all nodes expanded from start
  const initialLayout = computeRtlTreeLayout(effective.rootNodeId, effective.nodes, {
    collapsedNodeIds: new Set(),
    nodePositions: payload.userModifications?.nodePositions,
  });

  // Pre-render offline chemical structures for nodes with chemicalStructure
  for (const node of Object.values(effective.nodes)) {
    if (node.chemicalStructure?.smiles) {
      const chemSvg = renderChemicalSvg ? renderChemicalSvg(node.chemicalStructure.smiles) : null;
      ((node as unknown) as Record<string, unknown>).chemicalSvg = chemSvg;
    }
  }

  const serializedData = JSON.stringify({
    rootNodeId: effective.rootNodeId,
    nodes: effective.nodes,
    dimensions,
    sortedChildren,
    nodeDepths,
    customEdges: payload.userModifications?.customEdges || [],
    nodePositions: payload.userModifications?.nodePositions || {},
    title: title || "مایندمپ AVANA",
    chapterTitle: chapterTitle || "",
    exportedAt: new Date().toISOString(),
  }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");

  // Pre-render initial nodes & edges using <foreignObject>
  const initialNodesHtml = initialLayout.nodes
    .map((node) => {
      const data = node.data as { depth?: number; shortDescription?: string; isUserCustom?: boolean; isOverridden?: boolean; userNote?: string; title?: string } | undefined;
      const depth = typeof data?.depth === "number" ? data.depth : (nodeDepths[node.id] || 0);
      const isRoot = depth === 0;
      const w = (node.style?.width as number) || dimensions[node.id]?.width || 180;
      const h = (node.style?.height as number) || dimensions[node.id]?.height || 56;
      const x = node.position.x;
      const y = node.position.y;
      let fill = "#ffffff";
      let stroke = "#cbd5e1";
      let strokeWidth = 1.2;
      let rx = 12;
      let titleFill = "#2c3b42";
      let titleWeight = "600";
      let titleSize = 12.5;

      if (isRoot) {
        fill = "#f0fdfa";
        stroke = "#008080";
        strokeWidth = 2.5;
        rx = 16;
        titleFill = "#006666";
        titleWeight = "800";
        titleSize = 15;
      } else if (depth === 1) {
        stroke = "#008080";
        strokeWidth = 1.8;
        rx = 14;
        titleFill = "#1a2226";
        titleWeight = "700";
        titleSize = 13.5;
      } else if (depth === 2) {
        stroke = "#5ba0c4";
        strokeWidth = 1.5;
        rx = 12;
        titleFill = "#2c3b42";
        titleWeight = "600";
        titleSize = 13;
      }

      const hasDesc = Boolean(!isRoot && data?.shortDescription);
      const padX = isRoot ? "20px" : "16px";
      const padY = isRoot ? "12px" : "10px";

      return `
        <g class="node-group" data-id="${escapeHtml(node.id)}" transform="translate(${x}, ${y})">
          <rect class="node-rect" width="${w}" height="${h}" rx="${rx}" ry="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />
          <foreignObject class="node-foreign-object" x="0" y="0" width="${w}" height="${h}">
            <div xmlns="http://www.w3.org/1999/xhtml" class="node-card-content" data-node-id="${escapeHtml(node.id)}" style="padding: ${padY} ${padX}; border-radius: ${rx}px;">
              <div class="node-card-title" style="font-size: ${titleSize}px; font-weight: ${titleWeight}; color: ${titleFill};">${escapeHtml(data?.title || "")}</div>
              ${hasDesc ? `<div class="node-card-desc" style="font-size: ${depth === 1 ? 11.5 : 11}px;">${escapeHtml(data?.shortDescription || "")}</div>` : ""}
            </div>
          </foreignObject>
        </g>
      `;
    })
    .join("");

  const initialEdgesHtml = initialLayout.edges
    .map((edge) => {
      const pathD = (edge.data?.path as string) || "";
      if (!pathD) return "";
      return `<path class="edge-path" data-edge-id="${escapeHtml(edge.id)}" d="${escapeHtml(pathD)}" stroke="#008080" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="0.8" />`;
    })
    .filter(Boolean)
    .join("");

  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0, user-scalable=yes, viewport-fit=cover">
  <title>${escapeHtml(title)} - AVANA</title>
  <style>
    @font-face {
      font-family: 'Estedad';
      font-style: normal;
      font-weight: 400;
      font-display: swap;
      src: url('data:font/woff2;charset=utf-8;base64,${ESTEDAD_REGULAR_WOFF2_BASE64}') format('woff2');
    }
    @font-face {
      font-family: 'Estedad';
      font-style: normal;
      font-weight: 700 800;
      font-display: swap;
      src: url('data:font/woff2;charset=utf-8;base64,${ESTEDAD_BOLD_WOFF2_BASE64}') format('woff2');
    }

    :root {
      --color-primary: #008080;
      --color-primary-hover: #006666;
      --color-primary-light: #f0fdfa;
      --color-primary-border: #99f6e4;
      --color-bg: #f9fafb;
      --color-surface: #ffffff;
      --color-border: #e2e8f0;
      --color-text: #0f172a;
      --color-text-muted: #64748b;
      --color-amber: #f59e0b;
      --color-rose: #e11d48;
      --font-family: 'Estedad', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Tahoma, sans-serif;
    }

    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      -webkit-tap-highlight-color: transparent;
    }

    html, body {
      width: 100%;
      max-width: 100%;
      height: 100vh;
      height: 100dvh;
      overflow: hidden;
    }

    body {
      font-family: var(--font-family);
      background-color: var(--color-bg);
      color: var(--color-text);
      display: flex;
      flex-direction: column;
      user-select: none;
      direction: rtl;
    }

    /* Top Toolbar */
    .toolbar {
      height: calc(56px + env(safe-area-inset-top, 0px));
      max-width: 100%;
      background: var(--color-surface);
      border-bottom: 1px solid var(--color-border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: env(safe-area-inset-top, 0px) calc(16px + env(safe-area-inset-right, 0px)) 0 calc(16px + env(safe-area-inset-left, 0px));
      gap: 12px;
      z-index: 30;
      box-shadow: 0 1px 2px 0 rgba(0, 0, 0, 0.04);
      flex-shrink: 0;
    }

    .toolbar-start, .toolbar-end {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      flex-shrink: 1;
    }

    /* Brand Link (Official Logo & Website URL) */
    .brand-link {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      text-decoration: none;
      padding: 4px 10px 4px 8px;
      border-radius: 10px;
      background: var(--color-primary-light);
      border: 1px solid var(--color-primary-border);
      transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
      cursor: pointer;
      user-select: none;
      flex-shrink: 0;
    }

    .brand-link:hover {
      background: #ccfbf1;
      border-color: var(--color-primary);
      box-shadow: 0 0 10px rgba(0, 128, 128, 0.18);
      transform: translateY(-0.5px);
    }

    .brand-link:active {
      transform: translateY(0) scale(0.98);
    }

    .brand-link:focus-visible {
      outline: 2px solid var(--color-primary);
      outline-offset: 2px;
    }

    .brand-logo-wrap {
      display: flex;
      align-items: center;
      justify-content: center;
      height: 24px;
      width: 35.5px;
      flex-shrink: 0;
    }

    .brand-logo {
      height: 24px;
      width: auto;
      max-width: 36px;
      aspect-ratio: 512 / 346;
      display: block;
      filter: drop-shadow(0 0 4px rgba(45, 212, 191, 0.25));
    }

    .brand-url {
      font-size: 12px;
      font-weight: 700;
      color: var(--color-primary);
      direction: ltr;
      letter-spacing: 0.3px;
      font-family: inherit;
      line-height: 1;
    }

    .brand-badge {
      display: flex;
      align-items: center;
      gap: 8px;
      font-weight: 800;
      font-size: 14px;
      color: var(--color-primary);
      background: var(--color-primary-light);
      padding: 4px 12px;
      border-radius: 10px;
      border: 1px solid var(--color-primary-border);
      white-space: nowrap;
    }

    .search-box {
      position: relative;
      display: flex;
      align-items: center;
      width: 260px;
    }

    .search-input {
      width: 100%;
      height: 36px;
      padding: 0 32px 0 12px;
      border-radius: 10px;
      border: 1px solid var(--color-border);
      background: #f8fafc;
      font-family: inherit;
      font-size: 12px;
      color: var(--color-text);
      outline: none;
      transition: all 0.15s;
    }

    .search-input:focus {
      border-color: var(--color-primary);
      background: #ffffff;
      box-shadow: 0 0 0 2px rgba(0, 128, 128, 0.15);
    }

    .search-icon {
      position: absolute;
      right: 10px;
      width: 14px;
      height: 14px;
      fill: none;
      stroke: var(--color-text-muted);
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
      pointer-events: none;
    }

    .search-stats {
      font-size: 11px;
      color: var(--color-text-muted);
      white-space: nowrap;
      min-width: 60px;
    }

    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 34px;
      padding: 0 10px;
      border-radius: 9px;
      border: 1px solid var(--color-border);
      background: var(--color-surface);
      color: var(--color-text);
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s;
      white-space: nowrap;
    }

    .btn:hover {
      background: #f1f5f9;
      border-color: #cbd5e1;
    }

    .btn:active {
      transform: scale(0.97);
    }

    .btn-primary {
      background: var(--color-primary);
      color: #ffffff;
      border-color: var(--color-primary);
    }

    .btn-primary:hover {
      background: var(--color-primary-hover);
    }

    .divider {
      width: 1px;
      height: 20px;
      background: var(--color-border);
      margin: 0 4px;
    }

    /* Main Viewport */
    .canvas-container {
      flex: 1;
      min-height: 0;
      width: 100%;
      position: relative;
      overflow: hidden;
      cursor: grab;
      touch-action: none;
      overscroll-behavior: none;
      -webkit-user-select: none;
      user-select: none;
      -webkit-touch-callout: none;
      background-color: var(--color-bg);
      background-image: radial-gradient(#cbd5e1 0.75px, transparent 0.75px);
      background-size: 20px 20px;
    }

    .canvas-container.grabbing {
      cursor: grabbing;
    }

    .mindmap-svg {
      width: 100%;
      height: 100%;
      display: block;
      touch-action: none;
    }

    #viewportGroup {
      transform-origin: 0 0;
      will-change: transform;
    }

    /* Floating Zoom & Navigation Controls Dock (42px touch targets) */
    .floating-controls {
      position: absolute;
      bottom: calc(24px + env(safe-area-inset-bottom, 0px));
      right: calc(20px + env(safe-area-inset-right, 0px));
      background: rgba(255, 255, 255, 0.96);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      border: 1px solid var(--color-border);
      border-radius: 14px;
      box-shadow: 0 4px 18px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.04);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
      padding: 5px;
      z-index: 25;
      touch-action: auto;
      user-select: none;
      -webkit-user-select: none;
    }

    .tool-btn {
      width: 42px;
      height: 42px;
      min-width: 42px;
      min-height: 42px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 10px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--color-text);
      cursor: pointer;
      transition: all 0.15s ease;
      -webkit-tap-highlight-color: transparent;
      padding: 0;
    }

    .tool-btn:hover {
      background: var(--color-primary-light);
      color: var(--color-primary);
      border-color: var(--color-primary-border);
    }

    .tool-btn:active {
      background: #ccfbf1;
      transform: scale(0.94);
    }

    .tool-divider {
      width: 26px;
      height: 1px;
      background: var(--color-border);
      margin: 2px 0;
    }

    .zoom-level-text {
      font-size: 11px;
      font-weight: 700;
      color: var(--color-text-muted);
      text-align: center;
      padding: 2px 0;
      min-width: 42px;
      font-family: inherit;
    }

    @media (max-height: 500px) and (orientation: landscape) {
      .floating-controls {
        flex-direction: row;
        bottom: 12px;
        right: 12px;
      }
      .tool-divider {
        width: 1px;
        height: 26px;
        margin: 0 2px;
      }
      .drawer {
        max-height: 94vh;
        max-height: 94dvh;
      }
      .drawer-header {
        padding: 6px 14px 8px 14px;
      }
      .drawer-drag-handle {
        margin: 4px auto 2px auto;
      }
      .drawer-body {
        padding: 10px 14px;
        padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
      }
    }

    /* Node Card Styles */
    .node-group {
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
    }

    .node-rect {
      transition: stroke 0.15s ease, stroke-width 0.15s ease;
    }

    .node-foreign-object {
      overflow: visible;
      pointer-events: auto;
    }

    .node-card-content {
      box-sizing: border-box;
      width: 100%;
      height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      text-align: center;
      direction: rtl;
      user-select: none;
      -webkit-user-select: none;
      -webkit-touch-callout: none;
      cursor: pointer;
      pointer-events: auto;
      box-shadow: 0 1px 4px 0 rgba(0, 0, 0, 0.06), 0 1px 2px -1px rgba(0, 0, 0, 0.04);
      transition: box-shadow 0.15s ease;
    }

    .node-card-title {
      font-family: var(--font-family);
      line-height: 1.35;
      white-space: normal;
      word-break: break-word;
      overflow-wrap: anywhere;
      text-align: center;
      width: 100%;
    }

    .node-card-desc {
      font-family: var(--font-family);
      font-weight: 400;
      color: #64748b;
      line-height: 1.45;
      white-space: normal;
      word-break: break-word;
      overflow-wrap: anywhere;
      text-align: center;
      width: 100%;
      margin-top: 4px;
    }

    .node-group:hover .node-rect {
      stroke: var(--color-primary);
      stroke-width: 2px;
    }

    .node-group:hover .node-card-content {
      box-shadow: 0 4px 12px 0 rgba(0, 128, 128, 0.14), 0 2px 4px -1px rgba(0, 128, 128, 0.08);
    }

    .node-group.search-match .node-rect {
      stroke: var(--color-amber) !important;
      stroke-width: 2.5px !important;
    }

    .node-group.search-match .node-card-content {
      box-shadow: 0 0 0 1px var(--color-amber), 0 4px 14px 0 rgba(245, 158, 11, 0.35) !important;
    }

    .node-group.selected .node-rect {
      stroke: var(--color-primary) !important;
      stroke-width: 2.5px !important;
    }

    .node-group.selected .node-card-content {
      box-shadow: 0 0 0 1px var(--color-primary), 0 4px 14px 0 rgba(0, 128, 128, 0.28) !important;
    }

    /* Detail Drawer */
    .drawer-overlay {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.3);
      backdrop-filter: blur(2px);
      -webkit-backdrop-filter: blur(2px);
      z-index: 50;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition: opacity 0.25s ease, visibility 0.25s ease;
    }

    .drawer-overlay.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
    }

    .drawer {
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      width: 440px;
      max-width: 90vw;
      background: var(--color-surface);
      border-left: 1px solid var(--color-border);
      box-shadow: none;
      z-index: 51;
      transform: translateX(100%);
      visibility: hidden;
      pointer-events: none;
      transition: transform 0.28s cubic-bezier(0.16, 1, 0.3, 1),
                  visibility 0.28s cubic-bezier(0.16, 1, 0.3, 1),
                  box-shadow 0.28s ease;
      display: flex;
      flex-direction: column;
      user-select: text;
    }

    .drawer.open {
      transform: translateX(0);
      visibility: visible;
      pointer-events: auto;
      box-shadow: -8px 0 24px rgba(0, 0, 0, 0.1);
    }

    .drawer-drag-handle {
      display: none;
    }

    .drawer-header {
      padding: 16px 20px;
      border-bottom: 1px solid var(--color-border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-shrink: 0;
    }

    .drawer-title-wrap {
      flex: 1;
      min-width: 0;
    }

    .drawer-title {
      font-size: 16px;
      font-weight: 800;
      color: var(--color-text);
      line-height: 1.4;
    }

    .drawer-tag {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      color: var(--color-primary);
      background: var(--color-primary-light);
      padding: 2px 8px;
      border-radius: 6px;
      margin-top: 4px;
    }

    .close-btn {
      width: 34px;
      height: 34px;
      border-radius: 8px;
      border: 1px solid var(--color-border);
      background: #f8fafc;
      color: var(--color-text-muted);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
      transition: all 0.15s;
    }

    .close-btn:hover {
      background: #f1f5f9;
      color: var(--color-rose);
    }

    .drawer-body {
      flex: 1 1 auto;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .section-card {
      background: #f8fafc;
      border: 1px solid var(--color-border);
      border-radius: 12px;
      padding: 14px;
    }

    .section-title {
      font-size: 12.5px;
      font-weight: 700;
      color: var(--color-primary);
      margin-bottom: 8px;
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .section-content {
      font-size: 12px;
      line-height: 1.8;
      color: #334155;
    }

    .pill-list {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 6px;
    }

    .pill-item {
      font-size: 11px;
      background: #ffffff;
      border: 1px solid var(--color-border);
      padding: 4px 10px;
      border-radius: 8px;
      color: #1e293b;
    }

    .exam-tip-card {
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-radius: 12px;
      padding: 14px;
    }

    .exam-tip-title {
      font-size: 12.5px;
      font-weight: 700;
      color: #b45309;
      margin-bottom: 6px;
    }

    /* Responsive Mobile Toolbar & Drawer Optimizations */
    @media (max-width: 768px) {
      .toolbar {
        padding: env(safe-area-inset-top, 0px) calc(10px + env(safe-area-inset-right, 0px)) 0 calc(10px + env(safe-area-inset-left, 0px));
        gap: 8px;
      }
      .search-box {
        width: 180px;
      }
      .search-input {
        font-size: 16px;
      }
      .brand-badge {
        max-width: 200px;
        font-size: 13px;
        padding: 4px 10px;
      }
      .brand-badge span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      /* Mobile Detail Bottom Sheet */
      .drawer {
        top: auto;
        bottom: 0;
        right: 0;
        left: 0;
        width: 100%;
        max-width: 100%;
        height: auto;
        min-height: 180px;
        max-height: 85vh;
        max-height: 85dvh;
        border-left: none;
        border-top: 1px solid var(--color-border);
        border-radius: 20px 20px 0 0;
        transform: translateY(100%);
        box-shadow: none;
        visibility: hidden;
        pointer-events: none;
        transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1),
                    visibility 0.3s cubic-bezier(0.16, 1, 0.3, 1),
                    box-shadow 0.3s ease;
      }

      .drawer.open {
        transform: translateY(0);
        visibility: visible;
        pointer-events: auto;
        box-shadow: 0 -8px 30px rgba(0, 0, 0, 0.16);
      }

      .drawer-drag-handle {
        display: block;
        width: 38px;
        height: 4px;
        background: #cbd5e1;
        border-radius: 9999px;
        margin: 8px auto 2px auto;
        flex-shrink: 0;
      }

      .drawer-header {
        padding: 8px 16px 12px 16px;
        flex-shrink: 0;
      }

      .close-btn {
        width: 42px;
        height: 42px;
      }

      .drawer-body {
        padding: 14px 16px;
        padding-bottom: calc(18px + env(safe-area-inset-bottom, 0px));
        overscroll-behavior: contain;
        touch-action: pan-y;
      }
    }

    @media (max-width: 640px) {
      .toolbar-end {
        display: none;
      }
      .toolbar {
        padding: env(safe-area-inset-top, 0px) calc(8px + env(safe-area-inset-right, 0px)) 0 calc(8px + env(safe-area-inset-left, 0px));
        gap: 6px;
      }
      .floating-controls {
        right: calc(10px + env(safe-area-inset-right, 0px));
        bottom: calc(14px + env(safe-area-inset-bottom, 0px));
      }
    }

    @media (max-width: 540px) {
      .toolbar {
        padding: env(safe-area-inset-top, 0px) calc(8px + env(safe-area-inset-right, 0px)) 0 calc(8px + env(safe-area-inset-left, 0px));
        gap: 6px;
      }
      .toolbar-start:first-child {
        flex: 0 1 auto;
        min-width: 0;
        gap: 5px;
      }
      .toolbar-start:nth-child(2) {
        flex: 1 1 130px;
        min-width: 120px;
        gap: 4px;
      }
      .brand-link {
        padding: 4px 5px;
        gap: 0;
        min-height: 38px;
      }
      .brand-logo-wrap {
        height: 20px;
        width: 28px;
      }
      .brand-logo {
        height: 20px;
        max-width: 28px;
      }
      .brand-url {
        display: none;
      }
      .brand-badge {
        max-width: 112px;
        font-size: 11.5px;
        padding: 4px 7px;
        gap: 4px;
      }
      .brand-badge svg {
        width: 13px;
        height: 13px;
        flex-shrink: 0;
      }
      .search-box {
        flex: 1 1 auto;
        width: 100%;
        min-width: 0;
      }
      .search-input {
        padding: 0 26px 0 8px;
        font-size: 16px;
        height: 36px;
      }
      .search-icon {
        right: 8px;
        width: 13px;
        height: 13px;
      }
      .btn {
        padding: 0 8px;
        font-size: 11px;
        min-height: 36px;
      }
      .btn span {
        display: none;
      }
      .divider {
        margin: 0 1px;
      }
    }

    @media (max-width: 420px) {
      .divider {
        display: none;
      }
      .brand-badge {
        max-width: 90px;
      }
    }
  </style>
</head>
<body>
  <!-- Top Navigation Toolbar -->
  <header class="toolbar">
    <div class="toolbar-start">
      <a href="${AVANA_WEBSITE_URL}" target="_blank" rel="noopener noreferrer" class="brand-link" title="وبسایت رسمی آوانا - ${AVANA_WEBSITE_DISPLAY}">
        <span class="brand-logo-wrap">
          ${AVANA_LOGO_SVG}
        </span>
        <span class="brand-url">${AVANA_WEBSITE_DISPLAY}</span>
      </a>
      <div class="divider"></div>
      <div class="brand-badge">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m10 15 5-3-5-3v6Z"/></svg>
        <span>${escapeHtml(title)}</span>
      </div>
    </div>

    <div class="toolbar-start">
      <div class="search-box">
        <svg class="search-icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <input type="text" id="searchInput" class="search-input" placeholder="جستجو در کل محتوا و شاخه‌ها..." />
      </div>
      <span id="searchStats" class="search-stats"></span>
      <button type="button" id="prevMatchBtn" class="btn" style="display:none;" title="نتیجه قبلی">قبلی</button>
      <button type="button" id="nextMatchBtn" class="btn" style="display:none;" title="نتیجه بعدی">بعدی</button>
    </div>

    <div class="toolbar-end">
      <button type="button" id="headerFitViewBtn" class="btn btn-primary" title="تطبیق با صفحه">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
        <span>تطبیق نما</span>
      </button>
      <button type="button" id="headerResetViewBtn" class="btn" title="نمای ۱۰۰٪ اولیه">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
        <span>بازنشانی</span>
      </button>
    </div>
  </header>

  <!-- Interactive SVG Canvas -->
  <main class="canvas-container" id="canvasContainer">
    <svg class="mindmap-svg" id="mindmapSvg">
      <defs>
        <filter id="nodeShadow" x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000000" flood-opacity="0.06" />
        </filter>
      </defs>
      <g id="viewportGroup">
        <g id="edgesLayer">${initialEdgesHtml}</g>
        <g id="customEdgesLayer"></g>
        <g id="nodesLayer">${initialNodesHtml}</g>
      </g>
    </svg>

    <!-- Floating Zoom & Navigation Controls Dock (42px touch targets) -->
    <div class="floating-controls" id="floatingControls" role="toolbar" aria-label="ابزارهای بزرگ‌نمایی و ناوبری نقشه">
      <button type="button" id="zoomInBtn" class="tool-btn" title="بزرگ‌نمایی (+)" aria-label="بزرگ‌نمایی">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
      </button>
      <div id="zoomLevelText" class="zoom-level-text" aria-live="polite">100%</div>
      <button type="button" id="zoomOutBtn" class="tool-btn" title="کوچک‌نمایی (-)" aria-label="کوچک‌نمایی">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>
      </button>
      <div class="tool-divider"></div>
      <button type="button" id="fitViewBtn" class="tool-btn" title="تطبیق با صفحه" aria-label="تطبیق با صفحه">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
      </button>
      <button type="button" id="resetViewBtn" class="tool-btn" title="نمای ۱۰۰٪ اولیه" aria-label="بازنشانی نما">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
      </button>
    </div>
  </main>

  <!-- Detail Drawer -->
  <div class="drawer-overlay" id="drawerOverlay" aria-hidden="true"></div>
  <aside class="drawer" id="drawer" role="dialog" aria-modal="true" aria-hidden="true" aria-labelledby="drawerTitle">
    <div class="drawer-drag-handle" aria-hidden="true"></div>
    <div class="drawer-header">
      <div class="drawer-title-wrap">
        <h2 id="drawerTitle" class="drawer-title">عنوان شاخه</h2>
        <span id="drawerTag" class="drawer-tag">مفهوم</span>
      </div>
      <button type="button" id="closeDrawerBtn" class="close-btn" title="بستن (Esc)" aria-label="بستن پنل جزئیات">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </div>
    <div class="drawer-body" id="drawerBody"></div>
  </aside>

  <!-- Offline Runtime Engine (Pure Vanilla JS, 0 dependencies) -->
  <script>
    (function () {
      const DATA = ${serializedData};
      const rootNodeId = DATA.rootNodeId;
      const nodesDict = DATA.nodes;
      const customEdges = DATA.customEdges || [];
      const manualPositions = DATA.nodePositions || {};
      const dimensionsMap = DATA.dimensions || {};
      const sortedChildren = DATA.sortedChildren || {};
      const nodeDepths = DATA.nodeDepths || {};

      function getNodeDimensions(id) {
        return dimensionsMap[id] || { width: 180, height: 56 };
      }

      // Build hierarchy map
      const childrenMap = new Map();
      for (const [pId, list] of Object.entries(sortedChildren)) {
        childrenMap.set(pId, list);
      }

      // Active state
      let selectedNodeId = null;
      let searchMatches = [];
      let currentMatchIndex = -1;

      // Viewport Transform State: x, y, scale
      let transform = { x: 0, y: 0, scale: 1 };
      let isPanning = false;
      let isPinching = false;
      let hasDragged = false;
      let suppressNextClick = false;
      let activePointerId = null;
      let downTarget = null;
      let startPointer = { x: 0, y: 0 };
      let startTransform = { x: 0, y: 0, scale: 1 };

      // Multi-pointer tracking map for seamless 2-finger pinch & 1-finger pan
      const activePointers = new Map();
      let initialPinchDist = 0;
      let initialPinchScale = 1;
      let initialFocalPoint = { x: 0, y: 0 };
      let initialTransform = { x: 0, y: 0, scale: 1 };

      // High-performance requestAnimationFrame scheduler
      let rafId = null;
      let rafPending = false;

      // DOM Elements
      const container = document.getElementById("canvasContainer");
      const viewportGroup = document.getElementById("viewportGroup");
      const nodesLayer = document.getElementById("nodesLayer");
      const edgesLayer = document.getElementById("edgesLayer");
      const customEdgesLayer = document.getElementById("customEdgesLayer");
      const zoomText = document.getElementById("zoomLevelText");

      const drawer = document.getElementById("drawer");
      const drawerOverlay = document.getElementById("drawerOverlay");
      const drawerTitle = document.getElementById("drawerTitle");
      const drawerTag = document.getElementById("drawerTag");
      const drawerBody = document.getElementById("drawerBody");
      const closeDrawerBtn = document.getElementById("closeDrawerBtn");

      const searchInput = document.getElementById("searchInput");
      const searchStats = document.getElementById("searchStats");
      const prevMatchBtn = document.getElementById("prevMatchBtn");
      const nextMatchBtn = document.getElementById("nextMatchBtn");

      // Safe Persian digits converter
      function toPersianDigits(str) {
        const persianDigits = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];
        return String(str).replace(/[0-9]/g, (w) => persianDigits[+w]);
      }

      function escapeText(str) {
        if (!str) return "";
        return String(str)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#039;");
      }

      // Check if node is visible (all nodes are fully visible)
      function isNodeVisible(nodeId) {
        return Boolean(nodesDict[nodeId]);
      }

      function getDescendantNodeIds(nodeId) {
        const result = [];
        const q = [nodeId];
        while (q.length > 0) {
          const curr = q.shift();
          const children = childrenMap.get(curr) || [];
          for (let i = 0; i < children.length; i++) {
            result.push(children[i]);
            q.push(children[i]);
          }
        }
        return result;
      }

      function getSubtreeHeight(nodeId) {
        const dim = getNodeDimensions(nodeId);
        const children = childrenMap.get(nodeId) || [];
        if (children.length === 0) {
          return dim.height;
        }
        let total = 0;
        for (let i = 0; i < children.length; i++) {
          total += getSubtreeHeight(children[i]);
          if (i < children.length - 1) {
            total += 28;
          }
        }
        return Math.max(dim.height, total);
      }

      function getFullSubtreeHeight(nodeId) {
        const dim = getNodeDimensions(nodeId);
        const children = childrenMap.get(nodeId) || [];
        if (children.length === 0) {
          return dim.height;
        }
        let total = 0;
        for (let i = 0; i < children.length; i++) {
          total += getFullSubtreeHeight(children[i]);
          if (i < children.length - 1) {
            total += 28;
          }
        }
        return Math.max(dim.height, total);
      }

      function getSubtreeNodeCount(nodeId) {
        const children = childrenMap.get(nodeId) || [];
        let count = 1;
        for (let i = 0; i < children.length; i++) {
          count += getSubtreeNodeCount(children[i]);
        }
        return count;
      }

      function getFullSubtreeWeight(nodeId) {
        return getFullSubtreeHeight(nodeId) + getSubtreeNodeCount(nodeId) * 16;
      }

      function getSubtreeMaxDepth(nodeId, currentDepth) {
        const d = currentDepth || 1;
        const children = childrenMap.get(nodeId) || [];
        if (children.length === 0) return d;
        let maxD = d;
        for (let i = 0; i < children.length; i++) {
          maxD = Math.max(maxD, getSubtreeMaxDepth(children[i], d + 1));
        }
        return maxD;
      }

      function getBranchLane(index, totalBranches, branchHeight, branchDepth) {
        if (totalBranches <= 1) return 0;
        if (totalBranches === 2) {
          return branchHeight && branchHeight > 240 && index === 1 ? 1 : 0;
        }
        if (totalBranches === 3) {
          if (branchDepth && branchDepth >= 3 && index !== 1) return 0;
          return index === 1 ? 0 : 1;
        }
        if (totalBranches === 4) {
          return index === 0 || index === 3 ? 1 : 0;
        }
        if (totalBranches === 5) {
          const distFromCenter = Math.abs(index - 2);
          return Math.min(2, distFromCenter);
        }
        if (totalBranches === 6) {
          const distFromCenter = Math.abs(index - 2.5);
          if (distFromCenter > 2) return 2;
          if (distFromCenter > 1) return 1;
          return 0;
        }
        const center = (totalBranches - 1) / 2;
        const normalizedDist = Math.abs(index - center) / center;
        let lane = Math.round(normalizedDist * (totalBranches >= 9 ? 3 : 2));
        if (branchDepth && branchDepth >= 4 && lane > 0) {
          lane--;
        }
        return Math.max(0, Math.min(3, lane));
      }

      // High-Fidelity Geometry Layout Calculation matching core mind map engine
      function computeLayout() {
        const horizontalSpacing = 105;
        const verticalSpacing = 28;

        const rootDim = getNodeDimensions(rootNodeId);
        const nodePositions = new Map();
        const nodeSides = new Map();

        const rawRootManual = manualPositions[rootNodeId];
        const rootPos =
          rawRootManual && Number.isFinite(rawRootManual.x) && Number.isFinite(rawRootManual.y)
            ? { x: Math.round(rawRootManual.x), y: Math.round(rawRootManual.y) }
            : { x: 0, y: -Math.round(rootDim.height / 2) };

        nodePositions.set(rootNodeId, rootPos);
        nodeSides.set(rootNodeId, "root");

        function shiftSubtree(rootId, dx, dy) {
          if (dx === 0 && dy === 0) return;
          const allIds = [rootId, ...getDescendantNodeIds(rootId)];
          for (let i = 0; i < allIds.length; i++) {
            const pos = nodePositions.get(allIds[i]);
            if (pos) {
              pos.x += dx;
              pos.y += dy;
            }
          }
        }

        function getSubtreeBoxes(rootId) {
          const allIds = [rootId, ...getDescendantNodeIds(rootId)];
          const boxes = [];
          for (let i = 0; i < allIds.length; i++) {
            const id = allIds[i];
            const pos = nodePositions.get(id);
            const dim = getNodeDimensions(id);
            if (pos) {
              boxes.push({ id, x: pos.x, y: pos.y, width: dim.width, height: dim.height });
            }
          }
          return boxes;
        }

        function layoutSubtree(nodeId, depth, parentX, startY, side, laneOffset) {
          const offset = laneOffset || 0;
          const nodeDim = getNodeDimensions(nodeId);
          const children = childrenMap.get(nodeId) || [];

          nodeSides.set(nodeId, side);

          let nodeX = 0;
          if (depth === 1) {
            nodeX =
              side === "left"
                ? -(nodeDim.width + horizontalSpacing + offset)
                : rootDim.width + horizontalSpacing + offset;
          } else {
            if (side === "left") {
              nodeX = parentX - horizontalSpacing - nodeDim.width;
            } else {
              const pId = nodesDict[nodeId]?.parentId || "";
              const parentDim = getNodeDimensions(pId);
              nodeX = parentX + parentDim.width + horizontalSpacing;
            }
          }

          if (children.length === 0) {
            nodePositions.set(nodeId, { x: nodeX, y: startY });
            return { minY: startY, maxY: startY + nodeDim.height };
          }

          let currentChildY = startY;
          let minChildY = Infinity;
          let maxChildY = -Infinity;
          const childBounds = [];

          for (let i = 0; i < children.length; i++) {
            const childId = children[i];
            const childRes = layoutSubtree(childId, depth + 1, nodeX, currentChildY, side, 0);
            childBounds.push({ id: childId, ...childRes });

            minChildY = Math.min(minChildY, childRes.minY);
            maxChildY = Math.max(maxChildY, childRes.maxY);

            currentChildY = childRes.maxY + verticalSpacing;
          }

          const firstChild = childBounds[0];
          const lastChild = childBounds[childBounds.length - 1];
          const firstChildDim = getNodeDimensions(children[0]);
          const lastChildDim = getNodeDimensions(children[children.length - 1]);

          const firstChildCenterY = firstChild.minY + firstChildDim.height / 2;
          const lastChildCenterY = lastChild.minY + lastChildDim.height / 2;
          const childrenGeometricCenterY = (firstChildCenterY + lastChildCenterY) / 2;

          const parentY = Math.round(childrenGeometricCenterY - nodeDim.height / 2);
          nodePositions.set(nodeId, { x: nodeX, y: parentY });

          return {
            minY: Math.min(parentY, minChildY),
            maxY: Math.max(parentY + nodeDim.height, maxChildY),
          };
        }

        // Side Partitioning using LPT Greedy Weight
        const mainBranchIds = childrenMap.get(rootNodeId) || [];
        let leftBranchIds = [];
        let rightBranchIds = [];

        if (mainBranchIds.length === 1) {
          const prev = manualPositions[mainBranchIds[0]];
          if (prev && prev.x > 0) {
            rightBranchIds = [mainBranchIds[0]];
          } else {
            leftBranchIds = [mainBranchIds[0]];
          }
        } else if (mainBranchIds.length > 1) {
          const leftSet = new Set();
          const rightSet = new Set();
          const unassigned = [];

          for (let i = 0; i < mainBranchIds.length; i++) {
            const bId = mainBranchIds[i];
            const prev = manualPositions[bId];
            if (prev) {
              if (prev.x < 0) leftSet.add(bId);
              else if (prev.x > 0) rightSet.add(bId);
              else unassigned.push(bId);
            } else {
              unassigned.push(bId);
            }
          }

          if (unassigned.length > 0) {
            let leftAccumWeight = 0;
            for (const bId of leftSet) leftAccumWeight += getFullSubtreeWeight(bId) + verticalSpacing;
            let rightAccumWeight = 0;
            for (const bId of rightSet) rightAccumWeight += getFullSubtreeWeight(bId) + verticalSpacing;

            const sortedByWeight = [...unassigned].sort(
              (a, b) => getFullSubtreeWeight(b) - getFullSubtreeWeight(a)
            );

            for (let i = 0; i < sortedByWeight.length; i++) {
              const bId = sortedByWeight[i];
              const w = getFullSubtreeWeight(bId);
              if (leftAccumWeight <= rightAccumWeight) {
                leftSet.add(bId);
                leftAccumWeight += w + verticalSpacing;
              } else {
                rightSet.add(bId);
                rightAccumWeight += w + verticalSpacing;
              }
            }
          }

          leftBranchIds = mainBranchIds.filter((id) => leftSet.has(id));
          rightBranchIds = mainBranchIds.filter((id) => rightSet.has(id));
        }

        // Skyline Profile Packing
        function packBranchesOnSide(branchIds, side) {
          if (branchIds.length === 0) return;
          const totalBranches = branchIds.length;

          for (let i = 0; i < branchIds.length; i++) {
            const bId = branchIds[i];
            const bHeight = getSubtreeHeight(bId);
            const bDepth = getSubtreeMaxDepth(bId);
            const lane = getBranchLane(i, totalBranches, bHeight, bDepth);
            const laneOffset = lane * Math.round(horizontalSpacing * 1.1);
            layoutSubtree(bId, 1, 0, 0, side, laneOffset);
          }

          const placedBoxes = [];
          const interBranchGapY = verticalSpacing + 16;
          const hClearanceMargin = 16;

          for (let i = 0; i < branchIds.length; i++) {
            const bId = branchIds[i];
            const currentBoxes = getSubtreeBoxes(bId);

            if (i === 0) {
              placedBoxes.push(...currentBoxes);
              continue;
            }

            let requiredShiftY = 0;
            for (let c = 0; c < currentBoxes.length; c++) {
              const cur = currentBoxes[c];
              for (let p = 0; p < placedBoxes.length; p++) {
                const prev = placedBoxes[p];
                const xOverlap =
                  cur.x < prev.x + prev.width + hClearanceMargin &&
                  cur.x + cur.width + hClearanceMargin > prev.x;
                if (xOverlap) {
                  const overlapY = prev.y + prev.height + interBranchGapY - cur.y;
                  if (overlapY > requiredShiftY) {
                    requiredShiftY = overlapY;
                  }
                }
              }
            }

            if (requiredShiftY === 0 && placedBoxes.length > 0) {
              const prevBranchBox = placedBoxes.find((p) => p.id === branchIds[i - 1]);
              if (prevBranchBox) {
                const curBranchBox = currentBoxes.find((c) => c.id === bId);
                if (curBranchBox && curBranchBox.y < prevBranchBox.y + 24) {
                  requiredShiftY = prevBranchBox.y + 24 - curBranchBox.y;
                }
              }
            }

            shiftSubtree(bId, 0, requiredShiftY);
            placedBoxes.push(...getSubtreeBoxes(bId));
          }

          if (placedBoxes.length > 0) {
            const allBoxes = branchIds.flatMap((id) => getSubtreeBoxes(id));
            const minY = Math.min(...allBoxes.map((b) => b.y));
            const maxY = Math.max(...allBoxes.map((b) => b.y + b.height));
            const sideHeight = maxY - minY;
            const targetCenterShift = Math.round(-minY - sideHeight / 2);
            for (let i = 0; i < branchIds.length; i++) {
              shiftSubtree(branchIds[i], 0, targetCenterShift);
            }
          }
        }

        packBranchesOnSide(leftBranchIds, "left");
        packBranchesOnSide(rightBranchIds, "right");

        // Apply manual positions if provided
        for (const [mId, mPos] of Object.entries(manualPositions)) {
          if (nodePositions.has(mId) && Number.isFinite(mPos.x) && Number.isFinite(mPos.y)) {
            nodePositions.set(mId, { x: Math.round(mPos.x), y: Math.round(mPos.y) });
          }
        }

        // Global 2D Conflict Resolution Pass (20 iterations)
        function boxesOverlap(a, b, gapX, gapY) {
          const gx = gapX || 12;
          const gy = gapY || 12;
          return (
            a.x < b.x + b.width + gx &&
            a.x + a.width + gx > b.x &&
            a.y < b.y + b.height + gy &&
            a.y + a.height + gy > b.y
          );
        }

        for (let iter = 0; iter < 20; iter++) {
          let collisionFound = false;
          const allNodes = Array.from(nodePositions.keys()).filter((id) => isNodeVisible(id));
          for (let i = 0; i < allNodes.length; i++) {
            const idA = allNodes[i];
            const posA = nodePositions.get(idA);
            const dimA = getNodeDimensions(idA);
            const boxA = { id: idA, x: posA.x, y: posA.y, width: dimA.width, height: dimA.height };

            for (let j = i + 1; j < allNodes.length; j++) {
              const idB = allNodes[j];
              const posB = nodePositions.get(idB);
              const dimB = getNodeDimensions(idB);
              const boxB = { id: idB, x: posB.x, y: posB.y, width: dimB.width, height: dimB.height };

              if (boxesOverlap(boxA, boxB, 12, 12)) {
                collisionFound = true;
                let targetId = idB;
                let obstacleBox = boxA;
                let mobileBox = boxB;

                const depthA = nodeDepths[idA] || 1;
                const depthB = nodeDepths[idB] || 1;
                if (depthB > depthA || (depthB === depthA && posB.y > posA.y)) {
                  targetId = idB;
                  obstacleBox = boxA;
                  mobileBox = boxB;
                } else {
                  targetId = idA;
                  obstacleBox = boxB;
                  mobileBox = boxA;
                }

                let targetRootId = targetId;
                let p = nodesDict[targetId]?.parentId;
                while (p && p !== rootNodeId) {
                  targetRootId = p;
                  p = nodesDict[p]?.parentId;
                }

                const deltaY = (obstacleBox.y + obstacleBox.height + 20) - mobileBox.y;
                if (deltaY > 0) {
                  shiftSubtree(targetRootId, 0, deltaY);
                } else {
                  const sideDir = nodeSides.get(targetId) === "left" ? -1 : 1;
                  const deltaX = ((obstacleBox.x + obstacleBox.width + 20) - mobileBox.x) * sideDir;
                  shiftSubtree(targetRootId, Math.max(24, Math.abs(deltaX)) * sideDir, 0);
                }
                break;
              }
            }
            if (collisionFound) break;
          }
          if (!collisionFound) break;
        }

        return { positions: nodePositions, nodeSides };
      }

      // Line-segment intersection with box interior (matching treeLayout.ts)
      function lineSegmentIntersectsBoxInterior(x1, y1, x2, y2, bx, by, bw, bh, epsilon) {
        const eps = epsilon !== undefined ? epsilon : 2;
        const minBoxX = bx + eps;
        const maxBoxX = bx + bw - eps;
        const minBoxY = by + eps;
        const maxBoxY = by + bh - eps;

        if (minBoxX >= maxBoxX || minBoxY >= maxBoxY) return false;

        const minX = Math.min(x1, x2);
        const maxX = Math.max(x1, x2);
        const minY = Math.min(y1, y2);
        const maxY = Math.max(y1, y2);

        if (maxX <= minBoxX || minX >= maxBoxX || maxY <= minBoxY || minY >= maxBoxY) {
          return false;
        }

        if (Math.abs(y1 - y2) <= 0.001) {
          const y = y1;
          return y > minBoxY && y < maxBoxY && maxX > minBoxX && minX < maxBoxX;
        }

        if (Math.abs(x1 - x2) <= 0.001) {
          const x = x1;
          return x > minBoxX && x < maxBoxX && maxY > minBoxY && minY < maxBoxY;
        }

        return false;
      }

      // Generate orthogonal step path with rounded corners (matching treeLayout.ts)
      function createOrthogonalPath(sourceX, sourceY, targetX, targetY, trunkX, borderRadius) {
        const br = borderRadius !== undefined ? borderRadius : 12;
        if (!Number.isFinite(sourceX) || !Number.isFinite(sourceY) || !Number.isFinite(targetX) || !Number.isFinite(targetY)) {
          return "";
        }
        if (Math.abs(sourceY - targetY) <= 1) {
          return \`M \${sourceX} \${sourceY} L \${targetX} \${targetY}\`;
        }
        const tx = trunkX !== undefined && Number.isFinite(trunkX) ? trunkX : Math.round((sourceX + targetX) / 2);
        const dx1 = tx > sourceX ? 1 : -1;
        const dx2 = targetX > tx ? 1 : -1;
        const dy = targetY > sourceY ? 1 : -1;

        const maxR = Math.min(
          br,
          Math.abs(tx - sourceX) / 2,
          Math.abs(targetX - tx) / 2,
          Math.abs(targetY - sourceY) / 2
        );
        const r = Number.isFinite(maxR) ? Math.max(0, maxR) : 0;
        if (r < 1) {
          return \`M \${sourceX} \${sourceY} L \${tx} \${sourceY} L \${tx} \${targetY} L \${targetX} \${targetY}\`;
        }

        const p0 = \`M \${sourceX} \${sourceY}\`;
        const p1 = \`L \${tx - dx1 * r} \${sourceY}\`;
        const c1 = \`Q \${tx} \${sourceY}, \${tx} \${sourceY + dy * r}\`;
        const p2 = \`L \${tx} \${targetY - dy * r}\`;
        const c2 = \`Q \${tx} \${targetY}, \${tx + dx2 * r} \${targetY}\`;
        const p3 = \`L \${targetX} \${targetY}\`;
        return \`\${p0} \${p1} \${c1} \${p2} \${c2} \${p3}\`;
      }

      // Shared branch routing for siblings (100% identical to treeLayout.ts routeSharedBranchGroup)
      function routeSharedBranchGroup(parent, children, side, obstacleBoxes, borderRadius) {
        if (!children || children.length === 0) return [];
        const br = borderRadius !== undefined ? borderRadius : 12;

        const sourceHandle = side === "left" ? "left" : "right";
        const targetHandle = side === "left" ? "right" : "left";
        const sourceX = side === "left" ? parent.x : parent.x + parent.width;
        const sourceY = Math.round(parent.y + parent.height / 2);

        if (children.length === 1) {
          const c = children[0];
          const targetX = side === "left" ? c.x + c.width : c.x;
          const targetY = Math.round(c.y + c.height / 2);
          const corridorW = Math.abs(sourceX - targetX);
          const stub = Math.min(34, Math.max(22, Math.round(corridorW * 0.28)));
          const preferredTrunkX = side === "left" ? targetX + stub : targetX - stub;

          let path = "";
          if (Math.abs(sourceY - targetY) <= 1) {
            path = \`M \${sourceX} \${sourceY} L \${targetX} \${targetY}\`;
          } else {
            path = createOrthogonalPath(sourceX, sourceY, targetX, targetY, preferredTrunkX, br);
          }
          return [
            {
              childId: c.id,
              path: path,
              trunkX: preferredTrunkX,
              sourceHandle: sourceHandle,
              targetHandle: targetHandle,
            },
          ];
        }

        const sorted = children.slice().sort((a, b) => {
          const aY = a.y + a.height / 2;
          const bY = b.y + b.height / 2;
          return aY - bY;
        });

        let trunkX;
        if (side === "left") {
          const maxChildRightEdge = Math.max.apply(null, sorted.map((c) => c.x + c.width));
          const corridorW = sourceX - maxChildRightEdge;
          const stub = Math.min(34, Math.max(22, Math.round(corridorW * 0.28)));
          let tx = maxChildRightEdge + stub;
          if (tx > sourceX - 20) tx = Math.round((sourceX + maxChildRightEdge) / 2);
          if (tx < maxChildRightEdge + 14) tx = maxChildRightEdge + 14;
          trunkX = tx;
        } else {
          const minChildLeftEdge = Math.min.apply(null, sorted.map((c) => c.x));
          const corridorW = minChildLeftEdge - sourceX;
          const stub = Math.min(34, Math.max(22, Math.round(corridorW * 0.28)));
          let tx = minChildLeftEdge - stub;
          if (tx < sourceX + 20) tx = Math.round((sourceX + minChildLeftEdge) / 2);
          if (tx > minChildLeftEdge - 14) tx = minChildLeftEdge - 14;
          trunkX = tx;
        }

        const obstacles = (obstacleBoxes || []).filter(
          (b) => b.id !== parent.id && !children.some((c) => c.id === b.id)
        );
        const minY = Math.min.apply(null, [sourceY].concat(sorted.map((c) => Math.round(c.y + c.height / 2))));
        const maxY = Math.max.apply(null, [sourceY].concat(sorted.map((c) => Math.round(c.y + c.height / 2))));

        const isTrunkBlocked = (tx) => {
          return obstacles.some((obs) => {
            return (
              lineSegmentIntersectsBoxInterior(tx, minY, tx, maxY, obs.x, obs.y, obs.width, obs.height, 2) ||
              lineSegmentIntersectsBoxInterior(sourceX, sourceY, tx, sourceY, obs.x, obs.y, obs.width, obs.height, 2)
            );
          });
        };

        if (isTrunkBlocked(trunkX)) {
          const midX = Math.round(
            (sourceX +
              (side === "left"
                ? Math.max.apply(null, sorted.map((c) => c.x + c.width))
                : Math.min.apply(null, sorted.map((c) => c.x)))) /
              2
          );
          const candidateXs = [
            midX,
            trunkX + (side === "left" ? 16 : -16),
            trunkX + (side === "left" ? -16 : 16),
          ];
          for (let ci = 0; ci < candidateXs.length; ci++) {
            const cx = candidateXs[ci];
            if (!isTrunkBlocked(cx)) {
              trunkX = cx;
              break;
            }
          }
        }

        const collinear = sorted.filter(
          (c) => Math.abs(Math.round(c.y + c.height / 2) - sourceY) <= 1
        );
        const upper = sorted.filter(
          (c) => Math.round(c.y + c.height / 2) < sourceY - 1
        );
        upper.sort((a, b) => Math.round(b.y + b.height / 2) - Math.round(a.y + a.height / 2));

        const lower = sorted.filter(
          (c) => Math.round(c.y + c.height / 2) > sourceY + 1
        );
        lower.sort((a, b) => Math.round(a.y + a.height / 2) - Math.round(b.y + b.height / 2));

        const results = [];
        const stemDx = side === "left" ? -1 : 1;
        const dx = side === "left" ? -1 : 1;
        let stemDrawn = false;

        // A. Collinear children
        if (collinear.length > 0) {
          const c0 = collinear[0];
          const targetX = side === "left" ? c0.x + c0.width : c0.x;
          const targetY = Math.round(c0.y + c0.height / 2);
          results.push({
            childId: c0.id,
            path: \`M \${sourceX} \${sourceY} L \${targetX} \${targetY}\`,
            trunkX: trunkX,
            sourceHandle: sourceHandle,
            targetHandle: targetHandle,
          });
          stemDrawn = true;

          for (let i = 1; i < collinear.length; i++) {
            const ci = collinear[i];
            const ciX = side === "left" ? ci.x + ci.width : ci.x;
            const ciY = Math.round(ci.y + ci.height / 2);
            results.push({
              childId: ci.id,
              path: \`M \${trunkX} \${ciY} L \${ciX} \${ciY}\`,
              trunkX: trunkX,
              sourceHandle: sourceHandle,
              targetHandle: targetHandle,
            });
          }
        }

        // B. Upper children
        for (let i = 0; i < upper.length; i++) {
          const c = upper[i];
          const tX = side === "left" ? c.x + c.width : c.x;
          const tY = Math.round(c.y + c.height / 2);

          if (i === 0 && !stemDrawn) {
            const r = Math.max(
              0,
              Math.min(
                br,
                Math.abs(trunkX - sourceX) / 2,
                Math.abs(sourceY - tY) / 2,
                Math.abs(tX - trunkX) / 2
              )
            );
            let path = \`M \${sourceX} \${sourceY}\`;
            if (r < 1) {
              path += \` L \${trunkX} \${sourceY} L \${trunkX} \${tY} L \${tX} \${tY}\`;
            } else {
              path += \` L \${trunkX - stemDx * r} \${sourceY} Q \${trunkX} \${sourceY}, \${trunkX} \${sourceY - r}\`;
              path += \` L \${trunkX} \${tY + r} Q \${trunkX} \${tY}, \${trunkX + dx * r} \${tY} L \${tX} \${tY}\`;
            }
            results.push({ childId: c.id, path: path, trunkX: trunkX, sourceHandle: sourceHandle, targetHandle: targetHandle });
            stemDrawn = true;
          } else {
            const prevY = i === 0 ? sourceY : Math.round(upper[i - 1].y + upper[i - 1].height / 2);
            const r = Math.max(
              0,
              Math.min(br, Math.abs(prevY - tY) / 2, Math.abs(tX - trunkX) / 2)
            );
            let path = \`M \${trunkX} \${prevY}\`;
            if (r < 1) {
              path += \` L \${trunkX} \${tY} L \${tX} \${tY}\`;
            } else {
              path += \` L \${trunkX} \${tY + r} Q \${trunkX} \${tY}, \${trunkX + dx * r} \${tY} L \${tX} \${tY}\`;
            }
            results.push({ childId: c.id, path: path, trunkX: trunkX, sourceHandle: sourceHandle, targetHandle: targetHandle });
          }
        }

        // C. Lower children
        for (let i = 0; i < lower.length; i++) {
          const c = lower[i];
          const tX = side === "left" ? c.x + c.width : c.x;
          const tY = Math.round(c.y + c.height / 2);

          if (i === 0 && !stemDrawn) {
            const r = Math.max(
              0,
              Math.min(
                br,
                Math.abs(trunkX - sourceX) / 2,
                Math.abs(tY - sourceY) / 2,
                Math.abs(tX - trunkX) / 2
              )
            );
            let path = \`M \${sourceX} \${sourceY}\`;
            if (r < 1) {
              path += \` L \${trunkX} \${sourceY} L \${trunkX} \${tY} L \${tX} \${tY}\`;
            } else {
              path += \` L \${trunkX - stemDx * r} \${sourceY} Q \${trunkX} \${sourceY}, \${trunkX} \${sourceY + r}\`;
              path += \` L \${trunkX} \${tY - r} Q \${trunkX} \${tY}, \${trunkX + dx * r} \${tY} L \${tX} \${tY}\`;
            }
            results.push({ childId: c.id, path: path, trunkX: trunkX, sourceHandle: sourceHandle, targetHandle: targetHandle });
            stemDrawn = true;
          } else {
            const prevY = i === 0 ? sourceY : Math.round(lower[i - 1].y + lower[i - 1].height / 2);
            const r = Math.max(
              0,
              Math.min(br, Math.abs(tY - prevY) / 2, Math.abs(tX - trunkX) / 2)
            );
            let path = \`M \${trunkX} \${prevY}\`;
            if (i === 0 && upper.length > 0) {
              path = \`M \${trunkX - stemDx * r} \${sourceY} Q \${trunkX} \${sourceY}, \${trunkX} \${sourceY + r}\`;
            }
            if (r < 1) {
              path += \` L \${trunkX} \${tY} L \${tX} \${tY}\`;
            } else {
              path += \` L \${trunkX} \${tY - r} Q \${trunkX} \${tY}, \${trunkX + dx * r} \${tY} L \${tX} \${tY}\`;
            }
            results.push({ childId: c.id, path: path, trunkX: trunkX, sourceHandle: sourceHandle, targetHandle: targetHandle });
          }
        }

        return results;
      }

      // Render nodes and edges
      function renderGraph() {
        const { positions, nodeSides } = computeLayout();

        // 1. Render Edges with routeSharedBranchGroup (100% geometric parity with treeLayout.ts)
        const allBoxes = [];
        for (const [id, pos] of positions.entries()) {
          if (!isNodeVisible(id)) continue;
          const dim = getNodeDimensions(id);
          allBoxes.push({ id: id, x: pos.x, y: pos.y, width: dim.width, height: dim.height });
        }

        let edgesHtml = "";

        const parentIds = new Set();
        for (const [id, pos] of positions.entries()) {
          if (id === rootNodeId) continue;
          const node = nodesDict[id];
          if (node && node.parentId && isNodeVisible(id)) {
            parentIds.add(node.parentId);
          }
        }

        if (isNodeVisible(rootNodeId)) {
          const rootChildren = (childrenMap.get(rootNodeId) || []).filter((cId) => isNodeVisible(cId));
          if (rootChildren.length > 0) {
            parentIds.add(rootNodeId);
          }
        }

        for (const pId of parentIds) {
          const pPos = positions.get(pId);
          if (!pPos || !isNodeVisible(pId)) continue;
          const pDim = getNodeDimensions(pId);
          const parentBox = { id: pId, x: pPos.x, y: pPos.y, width: pDim.width, height: pDim.height };

          const children = childrenMap.get(pId) || [];
          const leftChildren = [];
          const rightChildren = [];

          for (let i = 0; i < children.length; i++) {
            const cId = children[i];
            if (!isNodeVisible(cId)) continue;
            const cPos = positions.get(cId);
            if (!cPos) continue;
            const cDim = getNodeDimensions(cId);

            const isLeft = pId === rootNodeId
              ? (nodeSides.get(cId) === "left")
              : (cPos.x < pPos.x);

            const childObj = {
              id: cId,
              x: cPos.x,
              y: cPos.y,
              width: cDim.width,
              height: cDim.height,
            };

            if (isLeft) {
              leftChildren.push(childObj);
            } else {
              rightChildren.push(childObj);
            }
          }

          if (leftChildren.length > 0) {
            const routed = routeSharedBranchGroup(parentBox, leftChildren, "left", allBoxes, 12);
            for (let k = 0; k < routed.length; k++) {
              edgesHtml += \`<path class="edge-path" data-edge-id="\${'e-' + parentBox.id + '-' + routed[k].childId}" d="\${routed[k].path}" stroke="#008080" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="0.8" />\`;
            }
          }

          if (rightChildren.length > 0) {
            const routed = routeSharedBranchGroup(parentBox, rightChildren, "right", allBoxes, 12);
            for (let k = 0; k < routed.length; k++) {
              edgesHtml += \`<path class="edge-path" data-edge-id="\${'e-' + parentBox.id + '-' + routed[k].childId}" d="\${routed[k].path}" stroke="#008080" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="0.8" />\`;
            }
          }
        }
        edgesLayer.innerHTML = edgesHtml;

        // 2. Render Custom User Edges
        let customEdgesHtml = "";
        for (let i = 0; i < customEdges.length; i++) {
          const ce = customEdges[i];
          if (!isNodeVisible(ce.source) || !isNodeVisible(ce.target)) continue;
          const sPos = positions.get(ce.source);
          const tPos = positions.get(ce.target);
          if (!sPos || !tPos) continue;

          const sDim = getNodeDimensions(ce.source);
          const tDim = getNodeDimensions(ce.target);
          const sX = sPos.x + sDim.width / 2;
          const sY = sPos.y + sDim.height / 2;
          const tX = tPos.x + tDim.width / 2;
          const tY = tPos.y + tDim.height / 2;
          const midX = (sX + tX) / 2;

          customEdgesHtml += \`<path d="M \${sX} \${sY} C \${midX} \${sY}, \${midX} \${tY}, \${tX} \${tY}" stroke="#0d9488" stroke-width="2" stroke-dasharray="6,4" fill="none" opacity="0.85" />\`;
        }
        customEdgesLayer.innerHTML = customEdgesHtml;

        // 3. Render Nodes with foreignObject
        let nodesHtml = "";
        for (const [id, node] of Object.entries(nodesDict)) {
          if (!isNodeVisible(id)) continue;
          const pos = positions.get(id);
          if (!pos) continue;

          const dim = getNodeDimensions(id);
          const depth = nodeDepths[id] || 0;
          const isRoot = depth === 0;
          const isSelected = selectedNodeId === id;
          const isMatch = searchMatches.includes(id);

          let fill = "#ffffff";
          let stroke = "#cbd5e1";
          let strokeWidth = "1.2";
          let rx = "12";
          let titleFill = "#2c3b42";
          let titleWeight = "600";
          let titleSize = "12.5";

          if (isRoot) {
            fill = "#f0fdfa";
            stroke = "#008080";
            strokeWidth = "2.5";
            rx = "16";
            titleFill = "#006666";
            titleWeight = "800";
            titleSize = "15";
          } else if (depth === 1) {
            stroke = "#008080";
            strokeWidth = "1.8";
            rx = "14";
            titleFill = "#1a2226";
            titleWeight = "700";
            titleSize = "13.5";
          } else if (depth === 2) {
            stroke = "#5ba0c4";
            strokeWidth = "1.5";
            rx = "12";
            titleFill = "#2c3b42";
            titleWeight = "600";
            titleSize = "13";
          }

          if (node.isUserCustom) {
            stroke = "#008080";
          }

          let groupClass = "node-group";
          if (isSelected) groupClass += " selected";
          if (isMatch) groupClass += " search-match";

          const hasDesc = Boolean(!isRoot && node.shortDescription);
          const padX = isRoot ? "20px" : "16px";
          const padY = isRoot ? "12px" : "10px";

          nodesHtml += \`
            <g class="\${groupClass}" data-id="\${escapeText(id)}" transform="translate(\${pos.x}, \${pos.y})">
              <rect class="node-rect" width="\${dim.width}" height="\${dim.height}" rx="\${rx}" ry="\${rx}" fill="\${fill}" stroke="\${stroke}" stroke-width="\${strokeWidth}" />
              <foreignObject class="node-foreign-object" x="0" y="0" width="\${dim.width}" height="\${dim.height}">
                <div xmlns="http://www.w3.org/1999/xhtml" class="node-card-content" data-node-id="\${escapeText(id)}" style="padding: \${padY} \${padX}; border-radius: \${rx}px;">
                  <div class="node-card-title" style="font-size: \${titleSize}px; font-weight: \${titleWeight}; color: \${titleFill};">\${escapeText(node.title)}</div>
                  \${hasDesc ? \`<div class="node-card-desc" style="font-size: \${depth === 1 ? 11.5 : 11}px;">\${escapeText(node.shortDescription)}</div>\` : ''}
                </div>
              </foreignObject>
            </g>
          \`;
        }
        nodesLayer.innerHTML = nodesHtml;
      }

      // RAF-Throttled Viewport Matrix Update
      function applyViewportTransform() {
        viewportGroup.setAttribute(
          "transform",
          \`translate(\${transform.x}, \${transform.y}) scale(\${transform.scale})\`
        );
        zoomText.textContent = Math.round(transform.scale * 100) + "%";
      }

      function updateViewport(immediate = false) {
        if (immediate) {
          if (rafPending && rafId !== null) {
            cancelAnimationFrame(rafId);
            rafPending = false;
            rafId = null;
          }
          applyViewportTransform();
        } else {
          if (!rafPending) {
            rafPending = true;
            rafId = requestAnimationFrame(() => {
              applyViewportTransform();
              rafPending = false;
              rafId = null;
            });
          }
        }
      }

      // Multi-Touch Distance & Midpoint (Focal Point) Math
      function getPointerDistance(p1, p2) {
        const dx = p1.clientX - p2.clientX;
        const dy = p1.clientY - p2.clientY;
        return Math.hypot(dx, dy);
      }

      function getPointerFocalPoint(p1, p2, containerRect) {
        return {
          x: (p1.clientX + p2.clientX) / 2 - containerRect.left,
          y: (p1.clientY + p2.clientY) / 2 - containerRect.top,
        };
      }

      // Fit All Visible Nodes to Viewport
      function fitToView(duration = 200) {
        const { positions } = computeLayout();
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

        for (const [id, pos] of positions.entries()) {
          if (!isNodeVisible(id)) continue;
          const dim = getNodeDimensions(id);
          if (pos.x < minX) minX = pos.x;
          if (pos.y < minY) minY = pos.y;
          if (pos.x + dim.width > maxX) maxX = pos.x + dim.width;
          if (pos.y + dim.height > maxY) maxY = pos.y + dim.height;
        }

        if (!Number.isFinite(minX)) return;

        const cw = container.clientWidth || window.innerWidth;
        const ch = container.clientHeight || window.innerHeight;
        const isNarrow = cw < 640;
        const padX = isNarrow ? 20 : 80;
        const padY = ch < 640 ? 28 : 80;
        // Reserve right-side space for the floating zoom/fit dock on mobile viewports
        const dockReserveRight = isNarrow ? 66 : 0;
        const availW = Math.max(120, cw - dockReserveRight - padX * 2);
        const availH = Math.max(120, ch - padY * 2);
        const contentW = Math.max(1, maxX - minX);
        const contentH = Math.max(1, maxY - minY);

        const scale = Math.min(1.4, Math.max(0.15, Math.min(availW / contentW, availH / contentH)));
        const safeCenterX = padX + availW / 2;
        const targetX = safeCenterX - (minX + contentW / 2) * scale;
        const targetY = ch / 2 - (minY + contentH / 2) * scale;

        transform = { x: targetX, y: targetY, scale };
        updateViewport(true);
      }

      // Zoom functions
      function zoomAtCenter(factor) {
        const cw = (container.clientWidth || window.innerWidth) / 2;
        const ch = (container.clientHeight || window.innerHeight) / 2;
        const newScale = Math.min(3.0, Math.max(0.12, transform.scale * factor));
        transform.x = cw - (cw - transform.x) * (newScale / transform.scale);
        transform.y = ch - (ch - transform.y) * (newScale / transform.scale);
        transform.scale = newScale;
        updateViewport(true);
      }

      // Advanced Multi-Pointer & Pinch-to-Zoom Engine
      container.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        if (
          e.target.closest(".floating-controls") ||
          e.target.closest(".drawer") ||
          e.target.closest(".drawer-overlay") ||
          e.target.closest(".toolbar")
        ) {
          return;
        }

        activePointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });

        if (activePointers.size === 1) {
          isPanning = true;
          isPinching = false;
          hasDragged = false;
          suppressNextClick = false;
          activePointerId = e.pointerId;
          downTarget = e.target;
          startPointer = { x: e.clientX, y: e.clientY };
          startTransform = { x: transform.x, y: transform.y, scale: transform.scale };
        } else if (activePointers.size === 2) {
          // Switch smoothly to dual-finger Pinch-to-Zoom + Pan
          isPinching = true;
          isPanning = false;
          hasDragged = true;
          suppressNextClick = true;

          const ptrs = Array.from(activePointers.values());
          initialPinchDist = getPointerDistance(ptrs[0], ptrs[1]);
          initialPinchScale = transform.scale;
          const rect = container.getBoundingClientRect();
          initialFocalPoint = getPointerFocalPoint(ptrs[0], ptrs[1], rect);
          initialTransform = { x: transform.x, y: transform.y, scale: transform.scale };
        }
      });

      container.addEventListener("pointermove", (e) => {
        if (!activePointers.has(e.pointerId)) return;
        activePointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });

        if (isPinching && activePointers.size >= 2) {
          const ptrs = Array.from(activePointers.values());
          const curDist = getPointerDistance(ptrs[0], ptrs[1]);

          if (initialPinchDist > 5 && curDist > 5) {
            const factor = curDist / initialPinchDist;
            const newScale = Math.min(3.0, Math.max(0.12, initialPinchScale * factor));
            const rect = container.getBoundingClientRect();
            const curFocal = getPointerFocalPoint(ptrs[0], ptrs[1], rect);

            // True Focal-Point Zoom + Combined Pan math:
            const effectiveRatio = newScale / initialTransform.scale;
            transform.x = curFocal.x - (initialFocalPoint.x - initialTransform.x) * effectiveRatio;
            transform.y = curFocal.y - (initialFocalPoint.y - initialTransform.y) * effectiveRatio;
            transform.scale = newScale;
            updateViewport();
          }
        } else if (isPanning && activePointers.size === 1) {
          const dx = e.clientX - startPointer.x;
          const dy = e.clientY - startPointer.y;
          if (!hasDragged && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
            hasDragged = true;
            container.classList.add("grabbing");
            try {
              container.setPointerCapture(activePointerId);
            } catch (err) {}
          }
          if (hasDragged) {
            transform.x = startTransform.x + dx;
            transform.y = startTransform.y + dy;
            updateViewport();
          }
        }
      });

      function handlePointerEnd(e) {
        if (e && e.pointerId !== undefined) {
          activePointers.delete(e.pointerId);
        }

        if (activePointers.size === 2) {
          // Re-anchor remaining 2 pointers to eliminate pinch jump when lifting extra fingers
          isPinching = true;
          isPanning = false;
          const ptrs = Array.from(activePointers.values());
          initialPinchDist = getPointerDistance(ptrs[0], ptrs[1]);
          initialPinchScale = transform.scale;
          const rect = container.getBoundingClientRect();
          initialFocalPoint = getPointerFocalPoint(ptrs[0], ptrs[1], rect);
          initialTransform = { x: transform.x, y: transform.y, scale: transform.scale };
        } else if (activePointers.size === 1) {
          // Seamless transition from 2 fingers to 1 finger: re-anchor immediately to eliminate jump
          isPinching = false;
          isPanning = true;
          const remainingEntry = Array.from(activePointers.entries())[0];
          activePointerId = remainingEntry[0];
          const remainingPointer = remainingEntry[1];
          startPointer = { x: remainingPointer.clientX, y: remainingPointer.clientY };
          startTransform = { x: transform.x, y: transform.y, scale: transform.scale };
        } else if (activePointers.size === 0) {
          isPanning = false;
          isPinching = false;
          container.classList.remove("grabbing");

          if (activePointerId !== null) {
            try {
              if (container.hasPointerCapture(activePointerId)) {
                container.releasePointerCapture(activePointerId);
              }
            } catch (err) {}
            activePointerId = null;
          }

          if (hasDragged) {
            suppressNextClick = true;
            setTimeout(() => {
              suppressNextClick = false;
              hasDragged = false;
            }, 60);
          }
        }
      }

      container.addEventListener("pointerup", handlePointerEnd);
      container.addEventListener("pointercancel", handlePointerEnd);
      window.addEventListener("pointerup", handlePointerEnd);
      window.addEventListener("pointercancel", handlePointerEnd);
      window.addEventListener("blur", () => {
        activePointers.clear();
        handlePointerEnd();
      });

      // Prevent mobile Chrome & Safari default gesture collision specifically inside map canvas
      container.addEventListener("touchstart", (e) => {
        if (
          e.target.closest(".floating-controls") ||
          e.target.closest(".drawer") ||
          e.target.closest(".drawer-overlay") ||
          e.target.closest(".toolbar")
        ) {
          return;
        }
        if (e.touches.length >= 2) {
          e.preventDefault();
        }
      }, { passive: false });

      container.addEventListener("touchmove", (e) => {
        if (
          e.target.closest(".floating-controls") ||
          e.target.closest(".drawer") ||
          e.target.closest(".drawer-overlay") ||
          e.target.closest(".toolbar")
        ) {
          return;
        }
        if (e.touches.length > 0) {
          e.preventDefault();
        }
      }, { passive: false });

      // Cursor-anchored Desktop Wheel Zoom
      container.addEventListener("wheel", (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 0.88;
        const rect = container.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;
        const newScale = Math.min(3.0, Math.max(0.12, transform.scale * factor));
        transform.x = mouseX - (mouseX - transform.x) * (newScale / transform.scale);
        transform.y = mouseY - (mouseY - transform.y) * (newScale / transform.scale);
        transform.scale = newScale;
        updateViewport();
      }, { passive: false });

      // Node Selection & Drawer Handling
      function openDrawer(nodeId) {
        const node = nodesDict[nodeId];
        if (!node) return;

        selectedNodeId = nodeId;
        renderGraph();

        drawerTitle.textContent = node.title || "";
        drawerTag.textContent = node.depth === 0 ? "گره ریشه" : node.isUserCustom ? "شاخه من" : "مفهوم کلیدی";

        let bodyHtml = "";

        if (node.shortDescription) {
          bodyHtml += \`
            <div class="section-card">
              <div class="section-title">چکیده مفهوم</div>
              <div class="section-content">\${escapeText(node.shortDescription)}</div>
            </div>
          \`;
        }

        if (node.detailedExplanation) {
          bodyHtml += \`
            <div class="section-card">
              <div class="section-title">شرح تفصیلی</div>
              <div class="section-content">\${escapeText(node.detailedExplanation)}</div>
            </div>
          \`;
        }

        if (Array.isArray(node.keyPoints) && node.keyPoints.length > 0) {
          bodyHtml += \`
            <div class="section-card">
              <div class="section-title">نکات کلیدی</div>
              <ul style="padding-right: 18px; font-size: 12px; line-height: 1.8; color: #334155;">
                \${node.keyPoints.map((k) => \`<li>\${escapeText(k)}</li>\`).join("")}
              </ul>
            </div>
          \`;
        }

        if (Array.isArray(node.examTips) && node.examTips.length > 0) {
          bodyHtml += \`
            <div class="exam-tip-card">
              <div class="exam-tip-title">نکات کنکوری و امتحانی</div>
              <ul style="padding-right: 18px; font-size: 12px; line-height: 1.8; color: #92400e;">
                \${node.examTips.map((t) => \`<li>\${escapeText(t)}</li>\`).join("")}
              </ul>
            </div>
          \`;
        }

        if (node.chemicalStructure) {
          const cs = node.chemicalStructure;
          const compName = cs.compoundName || cs.canonicalName || node.title || "ترکیب شیمیایی";
          const drugClass = cs.drugClass || "ترکیب شیمیایی دارویی";

          let chemHtml = \`
            <div class="chemical-structure-card" style="margin-bottom: 16px; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff; padding: 14px; box-shadow: 0 1px 3px rgba(0,0,0,0.04);">
              <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; border-bottom: 1px solid #f1f5f9; padding-bottom: 8px;">
                <div style="display: flex; align-items: center; gap: 8px;">
                  <span style="display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 8px; background: #f0fdfa; color: #008080; font-size: 14px;">⚗️</span>
                  <div>
                    <span style="font-weight: 700; font-size: 13px; color: #0f172a; display: block;">\${escapeText(compName)}</span>
                    \${cs.iupacName ? \`<span style="font-size: 10px; color: #64748b; font-family: monospace; display: block;" dir="ltr">\${escapeText(cs.iupacName)}</span>\` : ""}
                  </div>
                </div>
                <span style="font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 9999px; background: #f0fdfa; color: #0f766e; border: 1px solid #ccfbf1;">
                  \${escapeText(drugClass)}
                </span>
              </div>
          \`;

          if (node.chemicalSvg) {
            chemHtml += \`
              <div class="chemical-svg-viewport" style="display: flex; justify-content: center; align-items: center; background: #f8fafc; border-radius: 8px; padding: 12px; border: 1px solid #f1f5f9; min-height: 140px; overflow: hidden;" dir="ltr">
                \${node.chemicalSvg}
              </div>
            \`;
          } else if (cs.smiles) {
            chemHtml += \`
              <div class="chemical-error-viewport" style="display: flex; flex-direction: column; justify-content: center; align-items: center; background: #fff1f2; border-radius: 8px; padding: 12px; border: 1px solid #fecdd3; color: #9f1239; font-size: 11px; text-align: center;">
                <span style="font-weight: 600; margin-bottom: 2px;">امکان ترسیم ساختار مولکولی وجود ندارد</span>
                <span style="font-size: 10px; color: #be123c;">ساختار شیمیایی (SMILES) نامعتبر است یا پشتیبانی نمی‌شود.</span>
              </div>
            \`;
          }

          if (cs.formula || cs.molecularWeight) {
            chemHtml += \`
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; font-size: 11px; color: #475569; background: #f8fafc; padding: 8px 10px; border-radius: 6px;">
                \${cs.formula ? \`<div><strong>فرمول:</strong> <span dir="ltr" style="font-family: monospace; font-weight: 600;">\${escapeText(cs.formula)}</span></div>\` : ""}
                \${cs.molecularWeight ? \`<div><strong>جرم مولی:</strong> <span dir="ltr">\${escapeText(String(cs.molecularWeight))} g/mol</span></div>\` : ""}
              </div>
            \`;
          }

          if (cs.educationalNote) {
            chemHtml += \`
              <div style="margin-top: 8px; font-size: 11px; color: #475569; background: #f0fdfa; border: 1px solid #ccfbf1; padding: 8px 10px; border-radius: 6px; line-height: 1.6;">
                <strong style="color: #0f766e;">نکته آموزشی شیمی دارویی:</strong> \${escapeText(cs.educationalNote)}
              </div>
            \`;
          }

          if (Array.isArray(cs.sarHighlights) && cs.sarHighlights.length > 0) {
            chemHtml += \`
              <div style="margin-top: 10px; border-top: 1px dashed #e2e8f0; padding-top: 8px;">
                <div style="font-size: 11px; font-weight: 700; color: #008080; margin-bottom: 4px;">نکات رابطه ساختار-اثر (SAR):</div>
                <ul style="padding-right: 16px; font-size: 11px; color: #334155; margin: 0; line-height: 1.7;">
                  \${cs.sarHighlights.map((h) => \`<li><strong style="color: #0f172a;">\${escapeText(h.targetName || h.feature || "")}:</strong> \${escapeText(h.importance || h.description || "")}</li>\`).join("")}
                </ul>
              </div>
            \`;
          }

          chemHtml += '</div>';
          bodyHtml += chemHtml;
        }

        if (node.structuredDetails) {
          const sd = node.structuredDetails;
          bodyHtml += '<div class="section-card"><div class="section-title">اطلاعات علمی و ساختاریافته</div>';
          if (sd.mechanismOfAction) {
            bodyHtml += \`<div style="margin-bottom: 8px;"><strong>مکانیسم اثر:</strong> \${escapeText(sd.mechanismOfAction)}</div>\`;
          }
          if (sd.pharmacology) {
            bodyHtml += \`<div style="margin-bottom: 8px;"><strong>ویژگی‌های فارماکولوژی:</strong> \${escapeText(sd.pharmacology)}</div>\`;
          }
          if (Array.isArray(sd.indications) && sd.indications.length > 0) {
            bodyHtml += \`<div><strong>کاربردها و اندیکاسیون‌ها:</strong><div class="pill-list">\${sd.indications.map((i) => \`<span class="pill-item">\${escapeText(i)}</span>\`).join("")}</div></div>\`;
          }
          if (Array.isArray(sd.adverseEffects) && sd.adverseEffects.length > 0) {
            bodyHtml += \`<div style="margin-top: 8px;"><strong>عوارض جانبی:</strong><div class="pill-list">\${sd.adverseEffects.map((a) => \`<span class="pill-item" style="color:#b91c1c;">\${escapeText(a)}</span>\`).join("")}</div></div>\`;
          }
          if (Array.isArray(sd.contraindications) && sd.contraindications.length > 0) {
            bodyHtml += \`<div style="margin-top: 8px;"><strong>موارد منع مصرف:</strong><div class="pill-list">\${sd.contraindications.map((c) => \`<span class="pill-item" style="color:#c2410c;">\${escapeText(c)}</span>\`).join("")}</div></div>\`;
          }
          if (Array.isArray(sd.interactions) && sd.interactions.length > 0) {
            bodyHtml += \`<div style="margin-top: 8px;"><strong>تداخلات مهم:</strong><div class="pill-list">\${sd.interactions.map((it) => \`<span class="pill-item">\${escapeText(it)}</span>\`).join("")}</div></div>\`;
          }
          if (Array.isArray(sd.clinicalPearls) && sd.clinicalPearls.length > 0) {
            bodyHtml += \`<div style="margin-top: 8px;"><strong>مرواریدهای بالینی و نکات کلیدی:</strong><div class="pill-list">\${sd.clinicalPearls.map((p) => \`<span class="pill-item" style="color:#008080;">\${escapeText(p)}</span>\`).join("")}</div></div>\`;
          }
          if (Array.isArray(sd.commonPitfalls) && sd.commonPitfalls.length > 0) {
            bodyHtml += \`<div style="margin-top: 8px;"><strong>اشتباهات رایج:</strong><div class="pill-list">\${sd.commonPitfalls.map((cp) => \`<span class="pill-item" style="color:#e11d48;">\${escapeText(cp)}</span>\`).join("")}</div></div>\`;
          }
          bodyHtml += '</div>';
        }

        if (node.userNote) {
          bodyHtml += \`
            <div class="section-card" style="border-color: #a7f3d0; background: #ecfdf5;">
              <div class="section-title" style="color: #047857;">یادداشت شخصی من</div>
              <div class="section-content" style="color: #065f46;">\${escapeText(node.userNote)}</div>
            </div>
          \`;
        }

        drawerBody.innerHTML = bodyHtml || '<div style="color: #94a3b8; font-size: 12px; text-align: center; padding: 20px;">توضیحات بیشتری برای این گره ثبت نشده است.</div>';
        drawerBody.scrollTop = 0;

        drawer.classList.add("open");
        drawerOverlay.classList.add("open");
        drawer.setAttribute("aria-hidden", "false");
        drawerOverlay.setAttribute("aria-hidden", "false");
        closeDrawerBtn.focus({ preventScroll: true });
      }

      function closeDrawer() {
        if (drawer.contains(document.activeElement)) {
          closeDrawerBtn.blur();
        }
        drawer.classList.remove("open");
        drawerOverlay.classList.remove("open");
        drawer.setAttribute("aria-hidden", "true");
        drawerOverlay.setAttribute("aria-hidden", "true");
        selectedNodeId = null;
        renderGraph();
      }

      closeDrawerBtn.addEventListener("click", closeDrawer);
      drawerOverlay.addEventListener("click", (e) => {
        drawerOverlay.style.pointerEvents = "none";
        const elUnderneath = document.elementFromPoint(e.clientX, e.clientY);
        drawerOverlay.style.pointerEvents = "";

        const nodeEl = elUnderneath && (elUnderneath.closest(".node-group") || elUnderneath.closest("[data-node-id]"));
        if (nodeEl) {
          const nodeId = nodeEl.getAttribute("data-node-id") || nodeEl.getAttribute("data-id");
          if (nodeId) {
            openDrawer(nodeId);
            return;
          }
        }
        closeDrawer();
      });
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") closeDrawer();
      });

      // Node Click Dispatcher
      container.addEventListener("click", (e) => {
        if (suppressNextClick || hasDragged) {
          suppressNextClick = false;
          hasDragged = false;
          downTarget = null;
          return;
        }

        const nodeEl = (e.target && (e.target.closest(".node-group") || e.target.closest("[data-node-id]"))) ||
                       (downTarget && (downTarget.closest(".node-group") || downTarget.closest("[data-node-id]")));
        if (nodeEl) {
          const nodeId = nodeEl.getAttribute("data-node-id") || nodeEl.getAttribute("data-id");
          downTarget = null;
          if (nodeId) {
            openDrawer(nodeId);
          }
        }
      });

      // Deep Multi-Field Search Implementation
      function performSearch(query) {
        const q = (query || "").trim().toLowerCase();
        if (!q || q.length < 2) {
          searchMatches = [];
          currentMatchIndex = -1;
          searchStats.textContent = "";
          prevMatchBtn.style.display = "none";
          nextMatchBtn.style.display = "none";
          renderGraph();
          return;
        }

        searchMatches = [];
        for (const [id, node] of Object.entries(nodesDict)) {
          const title = (node.title || "").toLowerCase();
          const desc = (node.shortDescription || "").toLowerCase();
          const detailed = (node.detailedExplanation || "").toLowerCase();
          const note = (node.userNote || "").toLowerCase();
          const keys = Array.isArray(node.keyPoints) ? node.keyPoints.join(" ").toLowerCase() : "";
          const tips = Array.isArray(node.examTips) ? node.examTips.join(" ").toLowerCase() : "";

          if (
            title.includes(q) ||
            desc.includes(q) ||
            detailed.includes(q) ||
            note.includes(q) ||
            keys.includes(q) ||
            tips.includes(q)
          ) {
            searchMatches.push(id);
          }
        }

        if (searchMatches.length > 0) {
          currentMatchIndex = 0;
          searchStats.textContent = toPersianDigits(searchMatches.length) + " مورد یافت شد";
          prevMatchBtn.style.display = "inline-flex";
          nextMatchBtn.style.display = "inline-flex";
          focusMatch(currentMatchIndex);
        } else {
          currentMatchIndex = -1;
          searchStats.textContent = "موردی یافت نشد";
          prevMatchBtn.style.display = "none";
          nextMatchBtn.style.display = "none";
          renderGraph();
        }
      }

      function focusMatch(index) {
        if (index < 0 || index >= searchMatches.length) return;
        const targetId = searchMatches[index];

        selectedNodeId = targetId;
        renderGraph();

        // Pan to target node
        const { positions } = computeLayout();
        const pos = positions.get(targetId);
        const dim = getNodeDimensions(targetId);
        if (!pos) return;

        const cw = container.clientWidth / 2;
        const ch = container.clientHeight / 2;
        transform.x = cw - (pos.x + dim.width / 2) * transform.scale;
        transform.y = ch - (pos.y + dim.height / 2) * transform.scale;
        updateViewport();
      }

      searchInput.addEventListener("input", (e) => performSearch(e.target.value));
      searchInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (searchMatches.length > 0) {
            currentMatchIndex = (currentMatchIndex + 1) % searchMatches.length;
            focusMatch(currentMatchIndex);
          }
        }
      });

      nextMatchBtn.addEventListener("click", () => {
        if (searchMatches.length > 0) {
          currentMatchIndex = (currentMatchIndex + 1) % searchMatches.length;
          focusMatch(currentMatchIndex);
        }
      });

      prevMatchBtn.addEventListener("click", () => {
        if (searchMatches.length > 0) {
          currentMatchIndex = (currentMatchIndex - 1 + searchMatches.length) % searchMatches.length;
          focusMatch(currentMatchIndex);
        }
      });

      // Toolbar Controls
      document.getElementById("zoomInBtn").addEventListener("click", () => zoomAtCenter(1.15));
      document.getElementById("zoomOutBtn").addEventListener("click", () => zoomAtCenter(0.85));
      document.getElementById("fitViewBtn").addEventListener("click", () => fitToView());
      document.getElementById("resetViewBtn").addEventListener("click", () => {
        const cw = (container.clientWidth || window.innerWidth) / 2;
        const ch = (container.clientHeight || window.innerHeight) / 2;
        const rootDim = getNodeDimensions(rootNodeId);
        const { positions } = computeLayout();
        const rootPos = positions.get(rootNodeId) || { x: 0, y: 0 };
        transform = {
          x: cw - (rootPos.x + rootDim.width / 2),
          y: ch - (rootPos.y + rootDim.height / 2),
          scale: 1
        };
        updateViewport(true);
      });

      const headerFit = document.getElementById("headerFitViewBtn");
      if (headerFit) headerFit.addEventListener("click", () => fitToView());
      const headerReset = document.getElementById("headerResetViewBtn");
      if (headerReset) headerReset.addEventListener("click", () => {
        const cw = (container.clientWidth || window.innerWidth) / 2;
        const ch = (container.clientHeight || window.innerHeight) / 2;
        const rootDim = getNodeDimensions(rootNodeId);
        const { positions } = computeLayout();
        const rootPos = positions.get(rootNodeId) || { x: 0, y: 0 };
        transform = {
          x: cw - (rootPos.x + rootDim.width / 2),
          y: ch - (rootPos.y + rootDim.height / 2),
          scale: 1
        };
        updateViewport(true);
      });

      // Initial Bootstrap
      renderGraph();
      setTimeout(fitToView, 50);
      window.addEventListener("resize", () => fitToView(0));
    })();
  </script>
</body>
</html>`;
}
