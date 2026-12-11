import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Cursor,
  Hand,
  ImageSquare,
  ArrowCounterClockwise,
  ArrowClockwise,
  CornersOut,
  SquaresFour,
  Plus,
  GitBranch,
  PaintBrush,
  SplitHorizontal,
  Star,
  DownloadSimple,
  Trash,
  Minus,
} from '@phosphor-icons/react';
import type { Asset, CanvasEdge, CanvasNode, CanvasPlaceholder, CanvasViewport, Task } from '../types';

interface Props {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  placeholders: CanvasPlaceholder[];
  viewport: CanvasViewport;
  revision: number;
  saveStatus: 'saved' | 'saving' | 'conflict';
  assets: Asset[];
  activeTasks: Task[];
  selectedNodeIds: string[];
  canUndo: boolean;
  canRedo: boolean;
  onSelectNodes: (ids: string[]) => void;
  onChangeViewport: (vp: CanvasViewport, commit?: boolean) => void;
  onUpdateNodes: (nodes: CanvasNode[], commit?: boolean) => void;
  onDeleteNodes: (ids: string[]) => void;
  onDropFiles: (files: File[], worldX: number, worldY: number) => void;
  onUploadClick: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onTidyUp: () => void;
  onCompareNode: (node: CanvasNode) => void;
  onInpaintNode: (node: CanvasNode) => void;
  onBranchNode: (node: CanvasNode) => void;
  onToggleAdoptNode: (node: CanvasNode) => void;
}

interface SnapGuide {
  orientation: 'v' | 'h';
  pos: number; // world coordinate
  start: number; // world coordinate
  end: number; // world coordinate
}

interface SpacingIndicator {
  orientation: 'h' | 'v';
  from: number; // world x (if h) or y (if v)
  to: number;
  cross: number; // world y (if h) or x (if v)
  distance: number;
}

interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const SVG_OFFSET = 5000;
const STD_SNAP_GAP = 32; // Comfortable breathing spacing (never flush-touching!)

function computeFigmaSnap(
  movingBox: RectBox,
  staticBoxes: RectBox[],
  zoom: number,
  lockAxis: 'x' | 'y' | null
): {
  dx: number;
  dy: number;
  guides: SnapGuide[];
  spacings: SpacingIndicator[];
} {
  const threshold = 7 / Math.max(0.35, zoom);
  const mLeft = movingBox.x;
  const mRight = movingBox.x + movingBox.width;
  const mCx = movingBox.x + movingBox.width / 2;
  const mTop = movingBox.y;
  const mBottom = movingBox.y + movingBox.height;
  const mCy = movingBox.y + movingBox.height / 2;

  let bestSnapX: { delta: number; dist: number; guide?: SnapGuide; spacings?: SpacingIndicator[] } | null = null;
  let bestSnapY: { delta: number; dist: number; guide?: SnapGuide; spacings?: SpacingIndicator[] } | null = null;

  const tryX = (delta: number, guide?: SnapGuide, spacings?: SpacingIndicator[]) => {
    const dist = Math.abs(delta);
    if (dist <= threshold && (!bestSnapX || dist < bestSnapX.dist)) {
      bestSnapX = { delta, dist, guide, spacings };
    }
  };

  const tryY = (delta: number, guide?: SnapGuide, spacings?: SpacingIndicator[]) => {
    const dist = Math.abs(delta);
    if (dist <= threshold && (!bestSnapY || dist < bestSnapY.dist)) {
      bestSnapY = { delta, dist, guide, spacings };
    }
  };

  // 1. Edge & Center Alignments + Standard Breathing Gap (32px)
  for (const o of staticBoxes) {
    const oLeft = o.x;
    const oRight = o.x + o.width;
    const oCx = o.x + o.width / 2;
    const oTop = o.y;
    const oBottom = o.y + o.height;
    const oCy = o.y + o.height / 2;

    const spanYStart = Math.min(mTop, oTop) - 12;
    const spanYEnd = Math.max(mBottom, oBottom) + 12;
    const spanXStart = Math.min(mLeft, oLeft) - 12;
    const spanXEnd = Math.max(mRight, oRight) + 12;

    if (lockAxis !== 'y') {
      // Align left-to-left, right-to-right, center-to-center
      tryX(oLeft - mLeft, { orientation: 'v', pos: oLeft, start: spanYStart, end: spanYEnd });
      tryX(oRight - mRight, { orientation: 'v', pos: oRight, start: spanYStart, end: spanYEnd });
      tryX(oCx - mCx, { orientation: 'v', pos: oCx, start: spanYStart, end: spanYEnd });

      // Spaced snap horizontally (only when roughly in the same vertical band)
      const vOverlap = Math.min(mBottom, oBottom) - Math.max(mTop, oTop);
      if (vOverlap > -80) {
        const crossY = vOverlap > 0
          ? (Math.max(mTop, oTop) + Math.min(mBottom, oBottom)) / 2
          : (mCy + oCy) / 2;

        // Place moving box to the RIGHT of static box with STD_SNAP_GAP
        const targetLeft = oRight + STD_SNAP_GAP;
        tryX(targetLeft - mLeft, undefined, [
          { orientation: 'h', from: oRight, to: targetLeft, cross: crossY, distance: STD_SNAP_GAP },
        ]);

        // Place moving box to the LEFT of static box with STD_SNAP_GAP
        const targetRight = oLeft - STD_SNAP_GAP;
        tryX(targetRight - mRight, undefined, [
          { orientation: 'h', from: targetRight, to: oLeft, cross: crossY, distance: STD_SNAP_GAP },
        ]);
      }
    }

    if (lockAxis !== 'x') {
      // Align top-to-top, bottom-to-bottom, center-to-center
      tryY(oTop - mTop, { orientation: 'h', pos: oTop, start: spanXStart, end: spanXEnd });
      tryY(oBottom - mBottom, { orientation: 'h', pos: oBottom, start: spanXStart, end: spanXEnd });
      tryY(oCy - mCy, { orientation: 'h', pos: oCy, start: spanXStart, end: spanXEnd });

      // Spaced snap vertically (only when roughly in the same horizontal band)
      const hOverlap = Math.min(mRight, oRight) - Math.max(mLeft, oLeft);
      if (hOverlap > -80) {
        const crossX = hOverlap > 0
          ? (Math.max(mLeft, oLeft) + Math.min(mRight, oRight)) / 2
          : (mCx + oCx) / 2;

        // Place moving box BELOW static box with STD_SNAP_GAP
        const targetTop = oBottom + STD_SNAP_GAP;
        tryY(targetTop - mTop, undefined, [
          { orientation: 'v', from: oBottom, to: targetTop, cross: crossX, distance: STD_SNAP_GAP },
        ]);

        // Place moving box ABOVE static box with STD_SNAP_GAP
        const targetBottom = oTop - STD_SNAP_GAP;
        tryY(targetBottom - mBottom, undefined, [
          { orientation: 'v', from: targetBottom, to: oTop, cross: crossX, distance: STD_SNAP_GAP },
        ]);
      }
    }
  }

  // 2. Dynamic Equal-Spacing Smart Distribute across sibling pairs (Figma Smart Spacing)
  if (staticBoxes.length >= 2) {
    // Horizontal row siblings
    if (lockAxis !== 'y') {
      const rowSiblings = staticBoxes
        .filter((o) => Math.min(mBottom, o.y + o.height) - Math.max(mTop, o.y) > -40)
        .sort((a, b) => a.x - b.x);
      for (let i = 0; i < rowSiblings.length - 1; i++) {
        const a = rowSiblings[i];
        const b = rowSiblings[i + 1];
        const gap = Math.round(b.x - (a.x + a.width));
        if (gap < 8 || gap > 180) continue;
        const crossY = (Math.max(mTop, b.y) + Math.min(mBottom, b.y + b.height)) / 2;
        const pairCrossY = (Math.max(a.y, b.y) + Math.min(a.y + a.height, b.y + b.height)) / 2;

        // Snap after B with same gap
        const rightTarget = b.x + b.width + gap;
        tryX(rightTarget - mLeft, undefined, [
          { orientation: 'h', from: a.x + a.width, to: b.x, cross: pairCrossY, distance: gap },
          { orientation: 'h', from: b.x + b.width, to: rightTarget, cross: crossY, distance: gap },
        ]);

        // Snap before A with same gap
        const leftTarget = a.x - gap;
        tryX(leftTarget - mRight, undefined, [
          { orientation: 'h', from: leftTarget, to: a.x, cross: crossY, distance: gap },
          { orientation: 'h', from: a.x + a.width, to: b.x, cross: pairCrossY, distance: gap },
        ]);
      }
    }

    // Vertical column siblings
    if (lockAxis !== 'x') {
      const colSiblings = staticBoxes
        .filter((o) => Math.min(mRight, o.x + o.width) - Math.max(mLeft, o.x) > -40)
        .sort((a, b) => a.y - b.y);
      for (let i = 0; i < colSiblings.length - 1; i++) {
        const a = colSiblings[i];
        const b = colSiblings[i + 1];
        const gap = Math.round(b.y - (a.y + a.height));
        if (gap < 8 || gap > 180) continue;
        const crossX = (Math.max(mLeft, b.x) + Math.min(mRight, b.x + b.width)) / 2;
        const pairCrossX = (Math.max(a.x, b.x) + Math.min(a.x + a.width, b.x + b.width)) / 2;

        // Snap below B with same gap
        const bottomTarget = b.y + b.height + gap;
        tryY(bottomTarget - mTop, undefined, [
          { orientation: 'v', from: a.y + a.height, to: b.y, cross: pairCrossX, distance: gap },
          { orientation: 'v', from: b.y + b.height, to: bottomTarget, cross: crossX, distance: gap },
        ]);

        // Snap above A with same gap
        const topTarget = a.y - gap;
        tryY(topTarget - mBottom, undefined, [
          { orientation: 'v', from: topTarget, to: a.y, cross: crossX, distance: gap },
          { orientation: 'v', from: a.y + a.height, to: b.y, cross: pairCrossX, distance: gap },
        ]);
      }
    }
  }

  const guides: SnapGuide[] = [];
  const spacings: SpacingIndicator[] = [];
  const snapX = bestSnapX as { delta: number; dist: number; guide?: SnapGuide; spacings?: SpacingIndicator[] } | null;
  const snapY = bestSnapY as { delta: number; dist: number; guide?: SnapGuide; spacings?: SpacingIndicator[] } | null;

  if (snapX?.guide) guides.push(snapX.guide);
  if (snapY?.guide) guides.push(snapY.guide);
  if (snapX?.spacings) spacings.push(...snapX.spacings);
  if (snapY?.spacings) spacings.push(...snapY.spacings);

  return {
    dx: snapX ? snapX.delta : 0,
    dy: snapY ? snapY.delta : 0,
    guides,
    spacings,
  };
}

export const InfiniteCanvas: React.FC<Props> = ({
  nodes,
  edges,
  placeholders,
  viewport,
  revision,
  saveStatus,
  assets,
  selectedNodeIds,
  canUndo,
  canRedo,
  onSelectNodes,
  onChangeViewport,
  onUpdateNodes,
  onDeleteNodes,
  onDropFiles,
  onUploadClick,
  onUndo,
  onRedo,
  onTidyUp,
  onCompareNode,
  onInpaintNode,
  onBranchNode,
  onToggleAdoptNode,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [tool, setTool] = useState<'select' | 'hand'>('select');
  const [spacePressed, setSpacePressed] = useState(false);
  const [altPressed, setAltPressed] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [isDragOverFile, setIsDragOverFile] = useState(false);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [spacingHints, setSpacingHints] = useState<SpacingIndicator[]>([]);
  const [axisLockHint, setAxisLockHint] = useState<'x' | 'y' | null>(null);

  const vpRef = useRef(viewport);
  vpRef.current = viewport;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const placeholdersRef = useRef(placeholders);
  placeholdersRef.current = placeholders;
  const selRef = useRef(selectedNodeIds);
  selRef.current = selectedNodeIds;

  const dragStateRef = useRef<
    | { type: 'pan'; startX: number; startY: number; origVx: number; origVy: number }
    | {
        type: 'move';
        startX: number;
        startY: number;
        origPositions: Record<string, { x: number; y: number }>;
        movingIds: string[];
        moved: boolean;
        shiftDeselectId?: string;
      }
    | {
        type: 'resize';
        nodeId: string;
        corner: 'nw' | 'ne' | 'sw' | 'se';
        startX: number;
        startY: number;
        orig: { x: number; y: number; w: number; h: number };
      }
    | { type: 'marquee'; startX: number; startY: number }
    | null
  >(null);

  const screenToWorld = (clientX: number, clientY: number) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return { x: 100, y: 100 };
    const vp = vpRef.current;
    return {
      x: (clientX - rect.left - vp.x) / vp.zoom,
      y: (clientY - rect.top - vp.y) / vp.zoom,
    };
  };

  useEffect(() => {
    const isTyping = (el: EventTarget | null) =>
      el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAltPressed(true);
      if (isTyping(e.target)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
      } else if (e.key === 'v' || e.key === 'V') {
        setTool('select');
      } else if (e.key === 'h' || e.key === 'H') {
        setTool('hand');
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) onRedo();
        else onUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key === '0') {
        e.preventDefault();
        handleFitAll();
      } else if ((e.metaKey || e.ctrlKey) && e.key === '1') {
        e.preventDefault();
        onChangeViewport({ ...vpRef.current, zoom: 1 }, true);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selRef.current.length > 0) {
        e.preventDefault();
        onDeleteNodes(selRef.current);
      } else if (
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) &&
        selRef.current.length > 0
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const next = nodesRef.current.map((n) =>
          selRef.current.includes(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n
        );
        onUpdateNodes(next, true);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
      if (e.key === 'Alt') setAltPressed(false);
    };

    const onBlur = () => {
      setSpacePressed(false);
      setAltPressed(false);
    };

    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target)) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        const rect = wrapRef.current?.getBoundingClientRect();
        const cx = rect ? rect.left + rect.width / 2 : 450;
        const cy = rect ? rect.top + rect.height / 2 : 350;
        const pos = screenToWorld(cx, cy);
        onDropFiles(files, pos.x - 160, pos.y - 120);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('paste', onPaste);
    };
  }, [onUndo, onRedo, onDeleteNodes, onDropFiles, onUpdateNodes, onChangeViewport]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      const vp = vpRef.current;

      if (ds.type === 'pan') {
        onChangeViewport(
          { ...vp, x: ds.origVx + (e.clientX - ds.startX), y: ds.origVy + (e.clientY - ds.startY) },
          false
        );
      } else if (ds.type === 'move') {
        let rawDx = (e.clientX - ds.startX) / vp.zoom;
        let rawDy = (e.clientY - ds.startY) / vp.zoom;
        if (Math.abs(rawDx) > 1.5 || Math.abs(rawDy) > 1.5) ds.moved = true;

        // Figma Shift-key axis constraint (strictly horizontal or strictly vertical)
        let lockAxis: 'x' | 'y' | null = null;
        if (e.shiftKey) {
          if (Math.abs(rawDx) >= Math.abs(rawDy)) {
            rawDy = 0;
            lockAxis = 'x';
          } else {
            rawDx = 0;
            lockAxis = 'y';
          }
        }
        setAxisLockHint(lockAxis);

        // Compute combined bounding box of moving nodes before snap
        const movingSet = new Set(ds.movingIds);
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const n of nodesRef.current) {
          const orig = ds.origPositions[n.id];
          if (!orig) continue;
          const nx = orig.x + rawDx;
          const ny = orig.y + rawDy;
          minX = Math.min(minX, nx);
          minY = Math.min(minY, ny);
          maxX = Math.max(maxX, nx + n.width);
          maxY = Math.max(maxY, ny + n.height);
        }

        let snapDx = 0;
        let snapDy = 0;
        // Holding Cmd/Ctrl temporarily disables snapping (classic Figma behavior)
        if (!e.metaKey && !e.ctrlKey && Number.isFinite(minX)) {
          const staticBoxes: RectBox[] = [
            ...nodesRef.current
              .filter((n) => !movingSet.has(n.id))
              .map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height })),
            ...placeholdersRef.current.map((p) => ({ x: p.x, y: p.y, width: p.width, height: p.height })),
          ];
          const snap = computeFigmaSnap(
            { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
            staticBoxes,
            vp.zoom,
            lockAxis
          );
          snapDx = snap.dx;
          snapDy = snap.dy;
          setSnapGuides(snap.guides);
          setSpacingHints(snap.spacings);
        } else {
          setSnapGuides([]);
          setSpacingHints([]);
        }

        const finalDx = rawDx + snapDx;
        const finalDy = rawDy + snapDy;
        const next = nodesRef.current.map((n) => {
          const orig = ds.origPositions[n.id];
          if (!orig) return n;
          return { ...n, x: Math.round(orig.x + finalDx), y: Math.round(orig.y + finalDy) };
        });
        onUpdateNodes(next, false);
      } else if (ds.type === 'resize') {
        const dx = (e.clientX - ds.startX) / vp.zoom;
        const ratio = ds.orig.w / ds.orig.h;
        let newW = ds.orig.w;
        let newX = ds.orig.x;
        let newY = ds.orig.y;
        if (ds.corner === 'se' || ds.corner === 'ne') {
          newW = Math.max(120, Math.round(ds.orig.w + dx));
        } else {
          newW = Math.max(120, Math.round(ds.orig.w - dx));
          newX = Math.round(ds.orig.x + (ds.orig.w - newW));
        }
        const newH = Math.max(90, Math.round(newW / ratio));
        if (ds.corner === 'nw' || ds.corner === 'ne') {
          newY = Math.round(ds.orig.y + (ds.orig.h - newH));
        }
        const next = nodesRef.current.map((n) =>
          n.id === ds.nodeId ? { ...n, x: newX, y: newY, width: newW, height: newH } : n
        );
        onUpdateNodes(next, false);
      } else if (ds.type === 'marquee') {
        const rect = wrapRef.current?.getBoundingClientRect();
        if (!rect) return;
        setMarquee({
          x1: ds.startX - rect.left,
          y1: ds.startY - rect.top,
          x2: e.clientX - rect.left,
          y2: e.clientY - rect.top,
        });
      }
    };

    const onUp = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      dragStateRef.current = null;
      setSnapGuides([]);
      setSpacingHints([]);
      setAxisLockHint(null);

      if (ds.type === 'pan') {
        onChangeViewport(vpRef.current, true);
      } else if (ds.type === 'move') {
        if (ds.moved) {
          onUpdateNodes(nodesRef.current, true);
        } else if (ds.shiftDeselectId) {
          onSelectNodes(selRef.current.filter((id) => id !== ds.shiftDeselectId));
        }
      } else if (ds.type === 'resize') {
        onUpdateNodes(nodesRef.current, true);
      } else if (ds.type === 'marquee') {
        const rect = wrapRef.current?.getBoundingClientRect();
        setMarquee(null);
        if (rect) {
          const vp = vpRef.current;
          const minX = (Math.min(ds.startX, e.clientX) - rect.left - vp.x) / vp.zoom;
          const maxX = (Math.max(ds.startX, e.clientX) - rect.left - vp.x) / vp.zoom;
          const minY = (Math.min(ds.startY, e.clientY) - rect.top - vp.y) / vp.zoom;
          const maxY = (Math.max(ds.startY, e.clientY) - rect.top - vp.y) / vp.zoom;
          if (maxX - minX > 6 || maxY - minY > 6) {
            const hit = nodesRef.current
              .filter((n) => n.x + n.width >= minX && n.x <= maxX && n.y + n.height >= minY && n.y <= maxY)
              .map((n) => n.id);
            onSelectNodes(hit);
          }
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [onChangeViewport, onUpdateNodes, onSelectNodes]);

  // Exact Figma / macOS Trackpad + Mouse Physics:
  // - Trackpad 2-finger pinch (ctrlKey / metaKey): Zoom centered on cursor
  // - External mouse wheel (discrete notch / deltaMode !== 0): Zoom centered on cursor
  // - Shift + mouse wheel: Horizontal pan
  // - Trackpad 2-finger slide: Smooth 2D pan
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const vp = vpRef.current;
      const isPinch = e.ctrlKey || e.metaKey;
      const isMouseWheel =
        !isPinch &&
        !e.shiftKey &&
        e.deltaX === 0 &&
        (e.deltaMode !== 0 || (Math.abs(e.deltaY) >= 48 && Math.abs(e.deltaY) % 1 === 0));

      if (isPinch || isMouseWheel) {
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const sensitivity = isPinch ? 0.01 : 0.0018;
        const zoomFactor = Math.exp(-e.deltaY * sensitivity);
        const nextZoom = Math.max(0.1, Math.min(3.0, +(vp.zoom * zoomFactor).toFixed(4)));
        const nextX = mx - ((mx - vp.x) / vp.zoom) * nextZoom;
        const nextY = my - ((my - vp.y) / vp.zoom) * nextZoom;
        onChangeViewport({ x: nextX, y: nextY, zoom: nextZoom }, false);
      } else if (e.shiftKey && e.deltaX === 0) {
        onChangeViewport({ ...vp, x: vp.x - e.deltaY }, false);
      } else {
        onChangeViewport({ ...vp, x: vp.x - e.deltaX, y: vp.y - e.deltaY }, false);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [onChangeViewport]);

  const handleFitAll = () => {
    const rect = wrapRef.current?.getBoundingClientRect();
    const allBoxes: RectBox[] = [
      ...nodesRef.current.map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height })),
      ...placeholdersRef.current.map((p) => ({ x: p.x, y: p.y, width: p.width, height: p.height })),
    ];
    if (!rect || allBoxes.length === 0) {
      onChangeViewport({ x: 100, y: 100, zoom: 1 }, true);
      return;
    }
    const minX = Math.min(...allBoxes.map((n) => n.x));
    const minY = Math.min(...allBoxes.map((n) => n.y));
    const maxX = Math.max(...allBoxes.map((n) => n.x + n.width));
    const maxY = Math.max(...allBoxes.map((n) => n.y + n.height));
    const padX = 110;
    const padY = 110;
    const contentW = Math.max(100, maxX - minX);
    const contentH = Math.max(100, maxY - minY);
    const zoom = Math.max(
      0.15,
      Math.min(1.15, Math.min((rect.width - padX * 2) / contentW, (rect.height - padY * 2) / contentH))
    );
    const cx = (rect.width - contentW * zoom) / 2 - minX * zoom;
    const cy = (rect.height - contentH * zoom) / 2 - minY * zoom;
    onChangeViewport({ x: Math.round(cx), y: Math.round(cy), zoom: +zoom.toFixed(3) }, true);
  };

  const handleBackgroundPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 1 || tool === 'hand' || spacePressed) {
      dragStateRef.current = {
        type: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origVx: viewport.x,
        origVy: viewport.y,
      };
      return;
    }
    onSelectNodes([]);
    dragStateRef.current = { type: 'marquee', startX: e.clientX, startY: e.clientY };
  };

  const handleNodePointerDown = (e: React.PointerEvent, node: CanvasNode) => {
    e.stopPropagation();
    if (e.button === 1 || tool === 'hand' || spacePressed) {
      e.preventDefault();
      dragStateRef.current = {
        type: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origVx: viewport.x,
        origVy: viewport.y,
      };
      return;
    }
    let nextSelected = selectedNodeIds;
    let shiftDeselectId: string | undefined;
    if (e.shiftKey) {
      if (selectedNodeIds.includes(node.id)) {
        // Defer deselect to pointerup if not dragged, so Shift+Drag still moves constrained!
        shiftDeselectId = node.id;
      } else {
        nextSelected = [...selectedNodeIds, node.id];
        onSelectNodes(nextSelected);
      }
    } else if (!selectedNodeIds.includes(node.id)) {
      nextSelected = [node.id];
      onSelectNodes(nextSelected);
    }

    const origPositions: Record<string, { x: number; y: number }> = {};
    nodes.forEach((n) => {
      if (nextSelected.includes(n.id)) origPositions[n.id] = { x: n.x, y: n.y };
    });
    dragStateRef.current = {
      type: 'move',
      startX: e.clientX,
      startY: e.clientY,
      origPositions,
      movingIds: nextSelected,
      moved: false,
      shiftDeselectId,
    };
  };

  const handleResizePointerDown = (e: React.PointerEvent, node: CanvasNode, corner: 'nw' | 'ne' | 'sw' | 'se') => {
    e.stopPropagation();
    dragStateRef.current = {
      type: 'resize',
      nodeId: node.id,
      corner,
      startX: e.clientX,
      startY: e.clientY,
      orig: { x: node.x, y: node.y, w: node.width, h: node.height },
    };
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!isDragOverFile) setIsDragOverFile(true);
    }
  };
  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) setIsDragOverFile(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOverFile(false);
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;
    const pos = screenToWorld(e.clientX, e.clientY);
    onDropFiles(files, pos.x - 140, pos.y - 100);
  };

  const singleSelected = selectedNodeIds.length === 1 ? nodes.find((n) => n.id === selectedNodeIds[0]) || null : null;
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  // Alt/Option hover measurement indicators (Figma-style spacing inspection)
  const altMeasurements: SpacingIndicator[] = [];
  if (altPressed && singleSelected && hoveredId && hoveredId !== singleSelected.id) {
    const target = nodeMap.get(hoveredId);
    if (target) {
      if (target.x >= singleSelected.x + singleSelected.width) {
        altMeasurements.push({
          orientation: 'h',
          from: singleSelected.x + singleSelected.width,
          to: target.x,
          cross: singleSelected.y + singleSelected.height / 2,
          distance: Math.round(target.x - (singleSelected.x + singleSelected.width)),
        });
      } else if (singleSelected.x >= target.x + target.width) {
        altMeasurements.push({
          orientation: 'h',
          from: target.x + target.width,
          to: singleSelected.x,
          cross: singleSelected.y + singleSelected.height / 2,
          distance: Math.round(singleSelected.x - (target.x + target.width)),
        });
      }
      if (target.y >= singleSelected.y + singleSelected.height) {
        altMeasurements.push({
          orientation: 'v',
          from: singleSelected.y + singleSelected.height,
          to: target.y,
          cross: singleSelected.x + singleSelected.width / 2,
          distance: Math.round(target.y - (singleSelected.y + singleSelected.height)),
        });
      } else if (singleSelected.y >= target.y + target.height) {
        altMeasurements.push({
          orientation: 'v',
          from: target.y + target.height,
          to: singleSelected.y,
          cross: singleSelected.x + singleSelected.width / 2,
          distance: Math.round(singleSelected.y - (target.y + target.height)),
        });
      }
    }
  }

  const allSpacingIndicators = [...spacingHints, ...altMeasurements];

  return (
    <div
      ref={wrapRef}
      onPointerDown={handleBackgroundPointerDown}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative flex-1 w-full h-full overflow-hidden select-none bg-white dark:bg-[#121214] transition-colors ${
        tool === 'hand' || spacePressed ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
      }`}
    >
      {/* LAYER 1: WORLD SPACE (Artwork, Placeholders & Lineage Curves) */}
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}
      >
        <svg
          className="absolute pointer-events-none overflow-visible"
          style={{ left: -SVG_OFFSET, top: -SVG_OFFSET, width: SVG_OFFSET * 2 + 4000, height: SVG_OFFSET * 2 + 4000 }}
        >
          {/* Confirmed lineage curves */}
          {edges.map((edge) => {
            const src = nodeMap.get(edge.source);
            const dst = nodeMap.get(edge.target);
            if (!src || !dst) return null;
            const x1 = src.x + src.width + SVG_OFFSET;
            const y1 = src.y + src.height / 2 + SVG_OFFSET;
            const x2 = dst.x + SVG_OFFSET;
            const y2 = dst.y + dst.height / 2 + SVG_OFFSET;
            const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
            const hi = selectedNodeIds.includes(edge.source) || selectedNodeIds.includes(edge.target);
            const strokeW = Math.max(1.1, (hi ? 1.8 : 1.25) / Math.max(0.4, viewport.zoom));
            const midX = (x1 + x2) / 2;
            const midY = (y1 + y2) / 2;
            return (
              <g key={edge.id}>
                <path
                  d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  className={hi ? 'stroke-[#217EE8]' : 'stroke-[#D4D4D8] dark:stroke-[#3F3F46]'}
                  strokeWidth={strokeW}
                  strokeLinecap="round"
                />
                <circle
                  cx={x2}
                  cy={y2}
                  r={Math.max(2.2, 3.0 / Math.max(0.4, viewport.zoom))}
                  className={hi ? 'fill-[#217EE8]' : 'fill-[#D4D4D8] dark:fill-[#3F3F46]'}
                />
                {edge.label && viewport.zoom >= 0.45 && Math.abs(x2 - x1) > 76 && (
                  <g transform={`translate(${midX}, ${midY})`}>
                    <rect
                      x={-34}
                      y={-10}
                      width={68}
                      height={20}
                      rx={10}
                      className={`fill-white dark:fill-[#1C1C20] ${
                        hi ? 'stroke-[#217EE8]' : 'stroke-[#E4E4E7] dark:stroke-[#3F3F46]'
                      }`}
                      strokeWidth={1}
                    />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={10}
                      className={hi ? 'fill-[#175ED9] dark:fill-[#60A5FA]' : 'fill-[#71717A] dark:fill-[#A1A1AA]'}
                      fontWeight={500}
                    >
                      {edge.label.slice(0, 6)}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Pending placeholder dashed curves */}
          {placeholders.map((ph) => {
            if (!ph.source_node_id) return null;
            const src = nodeMap.get(ph.source_node_id);
            if (!src) return null;
            const x1 = src.x + src.width + SVG_OFFSET;
            const y1 = src.y + src.height / 2 + SVG_OFFSET;
            const x2 = ph.x + SVG_OFFSET;
            const y2 = ph.y + ph.height / 2 + SVG_OFFSET;
            const dx = Math.max(36, Math.abs(x2 - x1) * 0.45);
            const strokeW = Math.max(1.1, 1.4 / Math.max(0.4, viewport.zoom));
            return (
              <path
                key={`ph_edge_${ph.id}`}
                d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
                fill="none"
                className="stroke-[#A1A1AA] dark:stroke-[#52525B]"
                strokeWidth={strokeW}
                strokeDasharray="5 5"
                strokeLinecap="round"
              />
            );
          })}
        </svg>

        {/* Artwork Nodes */}
        {nodes.map((node) => (
          <div
            key={node.id}
            onPointerDown={(e) => handleNodePointerDown(e, node)}
            onPointerEnter={() => setHoveredId(node.id)}
            onPointerLeave={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
            onDoubleClick={(e) => {
              e.stopPropagation();
              onCompareNode(node);
            }}
            style={{
              left: node.x,
              top: node.y,
              width: node.width,
              height: node.height,
            }}
            className="absolute rounded-[2px] overflow-hidden shadow-[0_2px_16px_rgba(0,0,0,0.06)] dark:shadow-[0_4px_24px_rgba(0,0,0,0.45)] bg-[#F4F4F5] dark:bg-[#1E1E22] cursor-move"
          >
            <img
              src={node.url}
              alt={node.title}
              draggable={false}
              className="w-full h-full object-cover block pointer-events-none select-none"
            />
          </div>
        ))}

        {/* Generating Placeholder Cards (Exact Target Aspect Ratio + Monochrome ReactBits GradientText) */}
        {placeholders.map((ph) => (
          <div
            key={ph.id}
            style={{
              left: ph.x,
              top: ph.y,
              width: ph.width,
              height: ph.height,
            }}
            className="canvas-placeholder-card absolute rounded-[6px] bg-white dark:bg-[#1B1B1F] border border-black/[0.09] dark:border-white/[0.11] shadow-[0_2px_18px_rgba(0,0,0,0.045)] dark:shadow-[0_6px_26px_rgba(0,0,0,0.42)] flex flex-col items-center justify-center pointer-events-none select-none overflow-hidden"
          >
            {/* Subtle corner metadata */}
            <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between text-[10px] font-mono text-[#A1A1AA] dark:text-[#71717A]">
              <span className="truncate max-w-[70%]">{ph.template_name}</span>
              <span>{ph.aspect_label}</span>
            </div>

            {/* Center Monochrome Flowing Gradient Text ("正在生成") */}
            <div className="flex flex-col items-center gap-1.5 px-4">
              <span className="gradient-text-mono text-[15px] font-medium tracking-[0.06em]">
                正在生成
              </span>
              {ph.progress > 0 && (
                <span className="text-[10.5px] font-mono text-[#A1A1AA] dark:text-[#71717A]">
                  {ph.progress}%
                </span>
              )}
            </div>

            {/* Ultra-thin monochrome progress bar along bottom edge */}
            <div className="absolute inset-x-0 bottom-0 h-[2px] bg-black/[0.04] dark:bg-white/[0.05]">
              <div
                className="h-full bg-[#18181B]/45 dark:bg-[#F4F4F5]/45 transition-all duration-500 ease-out"
                style={{ width: `${Math.max(12, ph.progress)}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      {/* LAYER 2: SCREEN-SPACE OVERLAY (Constant 1:1 Pixel UI, Figma Guides & Spacing Badges!) */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden z-10">
        {/* Figma Smart Alignment Guides */}
        {snapGuides.map((g, idx) => {
          if (g.orientation === 'v') {
            const x = g.pos * viewport.zoom + viewport.x;
            const y1 = g.start * viewport.zoom + viewport.y;
            const y2 = g.end * viewport.zoom + viewport.y;
            return (
              <div
                key={`guide_v_${idx}`}
                style={{ left: x, top: Math.min(y1, y2), width: 1, height: Math.max(1, Math.abs(y2 - y1)) }}
                className="absolute bg-[#217EE8]"
              />
            );
          }
          const y = g.pos * viewport.zoom + viewport.y;
          const x1 = g.start * viewport.zoom + viewport.x;
          const x2 = g.end * viewport.zoom + viewport.x;
          return (
            <div
              key={`guide_h_${idx}`}
              style={{ left: Math.min(x1, x2), top: y, width: Math.max(1, Math.abs(x2 - x1)), height: 1 }}
              className="absolute bg-[#217EE8]"
            />
          );
        })}

        {/* Figma Smart Spacing Indicators (Breathing Gap / Equal Distribution / Alt Measurement) */}
        {allSpacingIndicators.map((sp, idx) => {
          if (sp.distance <= 0) return null;
          if (sp.orientation === 'h') {
            const x1 = sp.from * viewport.zoom + viewport.x;
            const x2 = sp.to * viewport.zoom + viewport.x;
            const y = sp.cross * viewport.zoom + viewport.y;
            const left = Math.min(x1, x2);
            const width = Math.max(1, Math.abs(x2 - x1));
            return (
              <div key={`sp_h_${idx}`} style={{ left, top: y - 10, width, height: 20 }} className="absolute">
                {/* Main horizontal span line + end ticks */}
                <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-px bg-[#217EE8]" />
                <div className="absolute left-0 top-1/2 -translate-y-1/2 w-px h-2.5 bg-[#217EE8]" />
                <div className="absolute right-0 top-1/2 -translate-y-1/2 w-px h-2.5 bg-[#217EE8]" />
                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 px-1.5 py-[1px] rounded bg-[#217EE8] text-white text-[9.5px] font-mono leading-none shadow-xs">
                  {sp.distance}
                </div>
              </div>
            );
          }
          const y1 = sp.from * viewport.zoom + viewport.y;
          const y2 = sp.to * viewport.zoom + viewport.y;
          const x = sp.cross * viewport.zoom + viewport.x;
          const top = Math.min(y1, y2);
          const height = Math.max(1, Math.abs(y2 - y1));
          return (
            <div key={`sp_v_${idx}`} style={{ left: x - 14, top, width: 28, height }} className="absolute">
              <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-[#217EE8]" />
              <div className="absolute top-0 left-1/2 -translate-x-1/2 h-px w-2.5 bg-[#217EE8]" />
              <div className="absolute bottom-0 left-1/2 -translate-x-1/2 h-px w-2.5 bg-[#217EE8]" />
              <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 px-1.5 py-[1px] rounded bg-[#217EE8] text-white text-[9.5px] font-mono leading-none shadow-xs">
                {sp.distance}
              </div>
            </div>
          );
        })}

        {/* Node Selection Frames, Titles & Resize Handles */}
        {nodes.map((node) => {
          const isSelected = selectedNodeIds.includes(node.id);
          const isHovered = hoveredId === node.id && !isSelected;
          const asset = assets.find((a) => a.id === node.asset_id);
          const sx = node.x * viewport.zoom + viewport.x;
          const sy = node.y * viewport.zoom + viewport.y;
          const sw = node.width * viewport.zoom;
          const sh = node.height * viewport.zoom;

          if (!isSelected && !isHovered && !asset?.is_adopted) return null;

          return (
            <div key={`chrome_${node.id}`} style={{ position: 'absolute', left: sx, top: sy, width: sw, height: sh }}>
              <div
                className={`absolute inset-0 ${
                  isSelected
                    ? 'ring-[1.5px] ring-[#217EE8]'
                    : isHovered
                    ? 'ring-[1px] ring-[#217EE8]/50'
                    : ''
                }`}
              />

              {(isSelected || isHovered) && (
                <div
                  className="absolute left-0 flex items-center gap-1.5 whitespace-nowrap"
                  style={{ bottom: 'calc(100% + 6px)' }}
                >
                  <span className={`text-[11.5px] font-medium ${isSelected ? 'text-[#217EE8]' : 'text-[#71717A] dark:text-[#A1A1AA]'}`}>
                    {node.title}
                  </span>
                  {asset && (
                    <span className="text-[10.5px] text-[#A1A1AA] dark:text-[#71717A] font-mono">
                      {asset.width}×{asset.height}
                    </span>
                  )}
                </div>
              )}

              {asset?.is_adopted && (
                <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-[#217EE8] text-white text-[10px] font-medium shadow-sm flex items-center gap-1">
                  <Star size={10} weight="fill" /> 已采用
                </div>
              )}

              {isSelected && singleSelected?.id === node.id && (
                <>
                  {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                    <div
                      key={corner}
                      onPointerDown={(e) => handleResizePointerDown(e, node, corner)}
                      className={`pointer-events-auto absolute w-2 h-2 bg-white dark:bg-[#1C1C20] border-[1.5px] border-[#217EE8] rounded-[1.5px] ${
                        corner === 'nw'
                          ? '-top-1 -left-1 cursor-nwse-resize'
                          : corner === 'ne'
                          ? '-top-1 -right-1 cursor-nesw-resize'
                          : corner === 'sw'
                          ? '-bottom-1 -left-1 cursor-nesw-resize'
                          : '-bottom-1 -right-1 cursor-nwse-resize'
                      }`}
                    />
                  ))}
                </>
              )}

              {(isSelected || isHovered) && singleSelected?.id === node.id && (
                <button
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => onBranchNode(node)}
                  title="基于此图拉出新分支"
                  style={{ right: -36, top: '50%', transform: 'translateY(-50%)' }}
                  className="pointer-events-auto absolute w-7 h-7 rounded-full btn-cobalt flex items-center justify-center"
                >
                  <Plus size={14} weight="bold" />
                </button>
              )}
            </div>
          );
        })}

        {/* Constant-Size Action Pill above selected image */}
        <AnimatePresence>
          {singleSelected && (() => {
            const rawSx = singleSelected.x * viewport.zoom + viewport.x + (singleSelected.width * viewport.zoom) / 2;
            const wrapW = wrapRef.current?.clientWidth || 1000;
            const sx = Math.max(195, Math.min(wrapW - 195, rawSx));
            const sy = Math.max(66, singleSelected.y * viewport.zoom + viewport.y - 50);
            const asset = assets.find((a) => a.id === singleSelected.asset_id);
            return (
              <div
                key={`toolbar_wrap_${singleSelected.id}`}
                style={{ position: 'absolute', left: sx, top: sy, transform: 'translateX(-50%)' }}
                className="pointer-events-auto"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <motion.div
                  initial={{ opacity: 0, y: 5, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.97 }}
                  transition={{ duration: 0.13 }}
                  className="flex items-center gap-0.5 px-1.5 py-1 rounded-full bg-white/95 dark:bg-[#1E1E22]/95 backdrop-blur-md shadow-float whitespace-nowrap"
                >
                  <ActionPillBtn icon={<GitBranch size={14} weight="regular" />} label="拉分支" accent onClick={() => onBranchNode(singleSelected)} />
                  <ActionPillBtn icon={<PaintBrush size={14} weight="regular" />} label="局部涂抹" onClick={() => onInpaintNode(singleSelected)} />
                  <ActionPillBtn icon={<SplitHorizontal size={14} weight="regular" />} label="对比" onClick={() => onCompareNode(singleSelected)} />
                  <div className="w-px h-3.5 bg-black/[0.08] dark:bg-white/[0.12] mx-0.5" />
                  <ActionPillBtn
                    icon={<Star size={14} weight={asset?.is_adopted ? 'fill' : 'regular'} className={asset?.is_adopted ? 'text-[#217EE8]' : ''} />}
                    label={asset?.is_adopted ? '已采用' : '采用'}
                    onClick={() => onToggleAdoptNode(singleSelected)}
                  />
                  <a
                    href={singleSelected.url}
                    download={`${singleSelected.asset_id}.png`}
                    title="下载原图"
                    className="w-7 h-7 rounded-full text-[#525252] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#2A2A30] hover:text-[#141414] dark:hover:text-white flex items-center justify-center transition"
                  >
                    <DownloadSimple size={15} weight="regular" />
                  </a>
                  <button
                    onClick={() => onDeleteNodes([singleSelected.id])}
                    title="从画布移除"
                    className="w-7 h-7 rounded-full text-[#8A8A8E] hover:bg-red-50 dark:hover:bg-red-500/15 hover:text-red-600 flex items-center justify-center transition"
                  >
                    <Trash size={14} weight="regular" />
                  </button>
                </motion.div>
              </div>
            );
          })()}
        </AnimatePresence>

        {/* Marquee Box */}
        {marquee && (
          <div
            style={{
              left: Math.min(marquee.x1, marquee.x2),
              top: Math.min(marquee.y1, marquee.y2),
              width: Math.abs(marquee.x2 - marquee.x1),
              height: Math.abs(marquee.y2 - marquee.y1),
            }}
            className="absolute border border-[#217EE8] bg-[#217EE8]/[0.07]"
          />
        )}
      </div>

      {/* Shift Axis Lock Subtle Pill */}
      <AnimatePresence>
        {axisLockHint && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-[#141414]/85 dark:bg-[#F4F4F5]/90 text-white dark:text-[#141414] text-[11px] font-medium pointer-events-none"
          >
            ⇧ {axisLockHint === 'x' ? '水平平移锁定' : '垂直平移锁定'}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Empty Canvas Gentle Hint */}
      {nodes.length === 0 && placeholders.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="text-center space-y-2 max-w-xs px-6">
            <div className="w-10 h-10 rounded-2xl bg-[#F6F6F7] dark:bg-[#1E1E22] mx-auto flex items-center justify-center text-[#71717A]">
              <ImageSquare size={20} weight="light" />
            </div>
            <div className="text-[13.5px] font-medium text-[#141414] dark:text-[#F4F4F5]">拖入白模或参考图开始</div>
            <p className="text-xs text-[#A1A1AA] dark:text-[#71717A] leading-relaxed">
              支持直接拖入图片、按 <span className="font-mono text-[#71717A] dark:text-[#A1A1AA]">⌘V</span> 粘贴截图，拖动自动对齐吸附，按住 <span className="font-mono text-[#71717A] dark:text-[#A1A1AA]">Shift</span> 横竖平移
            </p>
          </div>
        </div>
      )}

      {/* OS File Drag-Over Halo */}
      <AnimatePresence>
        {isDragOverFile && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-4 z-40 rounded-2xl border-2 border-dashed border-[#217EE8]/60 bg-[#EFF6FF]/65 dark:bg-[#217EE8]/15 backdrop-blur-[2px] flex items-center justify-center pointer-events-none"
          >
            <div className="px-5 py-2.5 rounded-full bg-white dark:bg-[#1C1C20] shadow-float text-[#175ED9] dark:text-[#60A5FA] font-medium text-xs flex items-center gap-2">
              <ImageSquare size={16} weight="regular" /> 松手放入画布
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top-Center Minimal Floating Toolbar */}
      <div className="absolute top-4 inset-x-0 flex justify-center pointer-events-none z-20">
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-auto flex items-center gap-0.5 px-2 py-1 rounded-full bg-white/95 dark:bg-[#1C1C20]/95 backdrop-blur-md shadow-pill"
        >
          <IconToolBtn active={tool === 'select' && !spacePressed} onClick={() => setTool('select')} title="选择与框选 (V)">
            <Cursor size={16} weight={tool === 'select' && !spacePressed ? 'fill' : 'regular'} />
          </IconToolBtn>
          <IconToolBtn active={tool === 'hand' || spacePressed} onClick={() => setTool('hand')} title="抓手平移 (H / 空格)">
            <Hand size={16} weight={tool === 'hand' || spacePressed ? 'fill' : 'regular'} />
          </IconToolBtn>
          <div className="w-px h-4 bg-black/[0.07] dark:bg-white/[0.1] mx-1" />
          <IconToolBtn onClick={onUploadClick} title="上传图片到画布">
            <ImageSquare size={16} weight="regular" />
          </IconToolBtn>
          <IconToolBtn onClick={onTidyUp} title="网格整理">
            <SquaresFour size={16} weight="regular" />
          </IconToolBtn>
          <div className="w-px h-4 bg-black/[0.07] dark:bg-white/[0.1] mx-1" />
          <IconToolBtn
            onClick={() => onChangeViewport({ ...viewport, zoom: Math.max(0.1, +(viewport.zoom - 0.15).toFixed(2)) }, true)}
            title="缩小"
          >
            <Minus size={13} weight="regular" />
          </IconToolBtn>
          <button
            onClick={handleFitAll}
            className="px-1.5 font-mono text-[11px] font-medium text-[#141414] dark:text-[#F4F4F5] hover:text-[#217EE8] transition"
            title="适应全部内容 (⌘0)"
          >
            {Math.round(viewport.zoom * 100)}%
          </button>
          <IconToolBtn
            onClick={() => onChangeViewport({ ...viewport, zoom: Math.min(3.0, +(viewport.zoom + 0.15).toFixed(2)) }, true)}
            title="放大"
          >
            <Plus size={13} weight="regular" />
          </IconToolBtn>
          <IconToolBtn onClick={handleFitAll} title="适应画布 (⌘0)">
            <CornersOut size={14} weight="regular" />
          </IconToolBtn>
          <div className="w-px h-4 bg-black/[0.07] dark:bg-white/[0.1] mx-1" />
          <IconToolBtn disabled={!canUndo} onClick={onUndo} title="撤销 (⌘Z)">
            <ArrowCounterClockwise size={15} weight="regular" />
          </IconToolBtn>
          <IconToolBtn disabled={!canRedo} onClick={onRedo} title="重做 (⇧⌘Z)">
            <ArrowClockwise size={15} weight="regular" />
          </IconToolBtn>
          <span
            className={`w-1.5 h-1.5 rounded-full ml-1.5 mr-1 ${saveStatus === 'saving' ? 'bg-[#217EE8] animate-pulse' : 'bg-emerald-500'}`}
            title={saveStatus === 'saving' ? '保存中...' : `已自动保存 (v${revision})`}
          />
        </div>
      </div>
    </div>
  );
};

const ActionPillBtn: React.FC<{ icon: React.ReactNode; label: string; accent?: boolean; onClick: () => void }> = ({
  icon,
  label,
  accent,
  onClick,
}) => (
  <button
    onClick={onClick}
    className={`px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1.5 transition ${
      accent
        ? 'bg-[#EFF6FF] dark:bg-[#217EE8]/18 text-[#175ED9] dark:text-[#60A5FA] hover:bg-[#DBEAFE]/70 dark:hover:bg-[#217EE8]/28'
        : 'text-[#141414] dark:text-[#F4F4F5] hover:bg-[#F4F4F5] dark:hover:bg-[#2A2A30]'
    }`}
  >
    {icon}
    <span>{label}</span>
  </button>
);

const IconToolBtn: React.FC<{ children: React.ReactNode; active?: boolean; disabled?: boolean; title: string; onClick: () => void }> = ({
  children,
  active,
  disabled,
  title,
  onClick,
}) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={title}
    className={`w-7 h-7 rounded-full flex items-center justify-center transition disabled:opacity-30 ${
      active
        ? 'bg-[#EFF6FF] dark:bg-[#217EE8]/20 text-[#175ED9] dark:text-[#60A5FA]'
        : 'text-[#525252] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#2A2A30] hover:text-[#141414] dark:hover:text-white'
    }`}
  >
    {children}
  </button>
);
