import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Eye,
  FileCode2,
  FolderOpen,
  Gamepad2,
  Grid,
  Image as ImageIcon,
  Layers,
  Monitor,
  Plus,
  Redo2,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  ArtworkService,
  CacheService,
  SystemService,
  cacheMediaUrl,
  errorMessage,
} from "../lib/api";
import {
  collectResourceFiles,
  createSampleResources,
  loadImageUrl,
  loadResourceImage,
  renderOutputToCanvas,
  renderPresetThumbnailDataURL,
  type LayerBox,
  type ResourceMap,
} from "../lib/artworkCanvas";
import type {
  AppContextProps,
  ArtworkDocument,
  ArtworkValidationIssue,
  ChildItem,
  Effect,
  LayerNode,
  OutputNode,
  Preset,
  ROMEntry,
} from "../lib/types";
import { Badge, Button, EmptyState, Toggle } from "../components/ui";

type ViewMode = "visual" | "xml";
type LeftTab = "styles" | "layers";
type InspectorMode = "simple" | "pro";
type BackdropMode = "checker" | "dark" | "light";
type ZoomMode = 0.5 | 1 | 1.5 | "fit";
type CornerHandle = "nw" | "ne" | "sw" | "se";

type SelectedNode =
  | { kind: "output"; id: string; outputId: string }
  | { kind: "layer"; id: string; outputId: string }
  | { kind: "effect"; id: string; outputId: string };

const OUTPUT_TYPES = [
  "screenshot",
  "cover",
  "wheel",
  "marquee",
  "texture",
] as const;

const RESOURCE_TILES: Array<{ value: string; label: string }> = [
  { value: "screenshot", label: "Screenshot" },
  { value: "cover", label: "Cover" },
  { value: "wheel", label: "Logo" },
  { value: "marquee", label: "Marquee" },
  { value: "texture", label: "Texture" },
];

const CANVAS_SIZE_PRESETS: Array<{ label: string; width: number; height: number }> = [
  { label: "640×480", width: 640, height: 480 },
  { label: "800×450", width: 800, height: 450 },
  { label: "800×600", width: 800, height: 600 },
  { label: "480×480", width: 480, height: 480 },
  { label: "400×540", width: 400, height: 540 },
];

const ASPECT_OPTIONS = [
  { value: "", label: "Default (keep)" },
  { value: "keep", label: "keep" },
  { value: "keepexpand", label: "keepexpand" },
  { value: "ignore", label: "ignore" },
] as const;

const TRANSFORM_OPTIONS = [
  { value: "", label: "Default (smooth)" },
  { value: "smooth", label: "smooth" },
  { value: "fast", label: "fast" },
] as const;

const BLEND_MODES = [
  { value: "", label: "normal (source-over)" },
  { value: "multiply", label: "multiply" },
  { value: "screen", label: "screen" },
  { value: "overlay", label: "overlay" },
  { value: "darken", label: "darken" },
  { value: "lighten", label: "lighten" },
  { value: "colordoge", label: "colordoge" },
  { value: "colorburn", label: "colorburn" },
  { value: "hardlight", label: "hardlight" },
  { value: "softlight", label: "softlight" },
  { value: "difference", label: "difference" },
  { value: "exclusion", label: "exclusion" },
  { value: "sourcein", label: "sourcein" },
  { value: "sourceout", label: "sourceout" },
  { value: "sourceatop", label: "sourceatop" },
  { value: "destinationin", label: "destinationin" },
  { value: "destinationout", label: "destinationout" },
  { value: "destinationatop", label: "destinationatop" },
  { value: "xor", label: "xor" },
] as const;

interface EffectCatalogEntry {
  type: string;
  label: string;
  summary: string;
  defaultAttrs: (resources: string[]) => Record<string, string>;
}

const EFFECT_CATALOG: EffectCatalogEntry[] = [
  {
    type: "balance",
    label: "Balance",
    summary: "Shift RGB channels",
    defaultAttrs: () => ({ red: "0", green: "0", blue: "0" }),
  },
  {
    type: "blur",
    label: "Blur",
    summary: "Gaussian blur softness",
    defaultAttrs: () => ({ softness: "10" }),
  },
  {
    type: "brightness",
    label: "Brightness",
    summary: "Adjust luminance (-255..255)",
    defaultAttrs: () => ({ value: "25" }),
  },
  {
    type: "colorize",
    label: "Colorize",
    summary: "Tint monochrome hue/sat",
    defaultAttrs: () => ({ hue: "200", saturation: "64" }),
  },
  {
    type: "contrast",
    label: "Contrast",
    summary: "Adjust contrast (-255..255)",
    defaultAttrs: () => ({ value: "35" }),
  },
  {
    type: "frame",
    label: "Frame",
    summary: "Overlay PNG bezel/frame",
    defaultAttrs: (res) => ({ file: res[0] || "frame.png" }),
  },
  {
    type: "gamebox",
    label: "Gamebox",
    summary: "3D angled box with spine",
    defaultAttrs: () => ({ side: "wheel", rotate: "90", sidescaling: "both" }),
  },
  {
    type: "hue",
    label: "Hue",
    summary: "Rotate color hue (0..359)",
    defaultAttrs: () => ({ value: "180" }),
  },
  {
    type: "mask",
    label: "Mask",
    summary: "Alpha mask from PNG",
    defaultAttrs: (res) => ({ file: res[0] || "mask.png" }),
  },
  {
    type: "opacity",
    label: "Opacity",
    summary: "Scale alpha (0..100%)",
    defaultAttrs: () => ({ value: "80" }),
  },
  {
    type: "rotate",
    label: "Rotate",
    summary: "Rotate X / Y / Z axis",
    defaultAttrs: () => ({ degrees: "12", axis: "z" }),
  },
  {
    type: "rounded",
    label: "Rounded",
    summary: "Round layer corners",
    defaultAttrs: () => ({ radius: "12" }),
  },
  {
    type: "saturation",
    label: "Saturation",
    summary: "Adjust color intensity",
    defaultAttrs: () => ({ value: "40" }),
  },
  {
    type: "scanlines",
    label: "Scanlines",
    summary: "CRT scanline overlay",
    defaultAttrs: () => ({ scale: "1", opacity: "65", mode: "multiply" }),
  },
  {
    type: "shadow",
    label: "Shadow",
    summary: "Drop shadow silhouette",
    defaultAttrs: () => ({ distance: "6", softness: "8", opacity: "75" }),
  },
  {
    type: "stroke",
    label: "Stroke",
    summary: "Outline border around alpha",
    defaultAttrs: () => ({ width: "4", color: "#ffffff" }),
  },
];

const SIMPLE_EFFECT_CHIPS: Record<string, string> = {
  gamebox: "3D Box",
  shadow: "Shadow",
  rounded: "Rounded",
  scanlines: "Scanlines",
  stroke: "Stroke",
  blur: "Blur",
  rotate: "Rotate",
  brightness: "Brightness",
  contrast: "Contrast",
  frame: "Frame",
  mask: "Mask",
  opacity: "Opacity",
  colorize: "Colorize",
  saturation: "Saturation",
  hue: "Hue",
  balance: "Balance",
};

const MAX_HISTORY = 50;

let clientSeq = 1;
function nextClientId(prefix: string): string {
  clientSeq += 1;
  return `${prefix}-s${Date.now().toString(36)}-${clientSeq}`;
}

function cloneLayerWithNewIds(layer: LayerNode): LayerNode {
  return {
    ...layer,
    id: nextClientId("layer"),
    children: (layer.children ?? []).map((ch): ChildItem => {
      if (ch.kind === "layer" && ch.layer) {
        return { kind: "layer", layer: cloneLayerWithNewIds(ch.layer) };
      }
      if (ch.kind === "effect" && ch.effect) {
        return {
          kind: "effect",
          effect: {
            ...ch.effect,
            id: nextClientId("fx"),
            attrs: { ...(ch.effect.attrs ?? {}) },
          },
        };
      }
      return ch;
    }),
  };
}

function findLayerById(
  outputs: OutputNode[] | null | undefined,
  layerId: string
): { layer: LayerNode; outputId: string } | null {
  const walkLayer = (
    layer: LayerNode,
    outputId: string
  ): { layer: LayerNode; outputId: string } | null => {
    if (layer.id === layerId) return { layer, outputId };
    for (const ch of layer.children ?? []) {
      if (ch.kind === "layer" && ch.layer) {
        const found = walkLayer(ch.layer, outputId);
        if (found) return found;
      }
    }
    return null;
  };
  for (const out of outputs ?? []) {
    for (const layer of out.layers ?? []) {
      const found = walkLayer(layer, out.id);
      if (found) return found;
    }
  }
  return null;
}

function findEffectById(
  outputs: OutputNode[] | null | undefined,
  effectId: string
): { effect: Effect; parentLayerId: string; outputId: string } | null {
  const walkLayer = (
    layer: LayerNode,
    outputId: string
  ): { effect: Effect; parentLayerId: string; outputId: string } | null => {
    for (const ch of layer.children ?? []) {
      if (ch.kind === "effect" && ch.effect && ch.effect.id === effectId) {
        return { effect: ch.effect, parentLayerId: layer.id, outputId };
      }
      if (ch.kind === "layer" && ch.layer) {
        const found = walkLayer(ch.layer, outputId);
        if (found) return found;
      }
    }
    return null;
  };
  for (const out of outputs ?? []) {
    for (const layer of out.layers ?? []) {
      const found = walkLayer(layer, out.id);
      if (found) return found;
    }
  }
  return null;
}

function removeLayerRecursive(
  layers: LayerNode[] | null | undefined,
  targetId: string
): LayerNode[] {
  const result: LayerNode[] = [];
  for (const layer of layers ?? []) {
    if (layer.id === targetId) continue;
    const nextChildren: ChildItem[] = [];
    for (const ch of layer.children ?? []) {
      if (ch.kind === "layer" && ch.layer) {
        if (ch.layer.id === targetId) continue;
        nextChildren.push({
          kind: "layer",
          layer: removeLayerRecursive([ch.layer], targetId)[0],
        });
      } else {
        nextChildren.push(ch);
      }
    }
    result.push({ ...layer, children: nextChildren });
  }
  return result;
}

function updateOutputInDoc(
  doc: ArtworkDocument,
  outputId: string,
  updater: (out: OutputNode) => OutputNode
): ArtworkDocument {
  return {
    ...doc,
    outputs: (doc.outputs ?? []).map((o) => (o.id === outputId ? updater(o) : o)),
  };
}

function mapLayersRecursive(
  layers: LayerNode[] | null | undefined,
  layerId: string,
  updater: (l: LayerNode) => LayerNode
): LayerNode[] {
  return (layers ?? []).map((layer) => {
    const updatedChildren = (layer.children ?? []).map((ch): ChildItem => {
      if (ch.kind === "layer" && ch.layer) {
        return {
          kind: "layer",
          layer: mapLayersRecursive([ch.layer], layerId, updater)[0],
        };
      }
      return ch;
    });
    const nextLayer: LayerNode = { ...layer, children: updatedChildren };
    return nextLayer.id === layerId ? updater(nextLayer) : nextLayer;
  });
}

function updateLayerInDoc(
  doc: ArtworkDocument,
  layerId: string,
  updater: (layer: LayerNode) => LayerNode
): ArtworkDocument {
  return {
    ...doc,
    outputs: (doc.outputs ?? []).map((out) => ({
      ...out,
      layers: mapLayersRecursive(out.layers, layerId, updater),
    })),
  };
}

function mapEffectsRecursive(
  layers: LayerNode[] | null | undefined,
  effectId: string,
  updater: (fx: Effect) => Effect
): LayerNode[] {
  return (layers ?? []).map((layer) => ({
    ...layer,
    children: (layer.children ?? []).map((ch): ChildItem => {
      if (ch.kind === "effect" && ch.effect && ch.effect.id === effectId) {
        return { kind: "effect", effect: updater(ch.effect) };
      }
      if (ch.kind === "layer" && ch.layer) {
        return {
          kind: "layer",
          layer: mapEffectsRecursive([ch.layer], effectId, updater)[0],
        };
      }
      return ch;
    }),
  }));
}

function updateEffectInDoc(
  doc: ArtworkDocument,
  effectId: string,
  updater: (fx: Effect) => Effect
): ArtworkDocument {
  return {
    ...doc,
    outputs: (doc.outputs ?? []).map((out) => ({
      ...out,
      layers: mapEffectsRecursive(out.layers, effectId, updater),
    })),
  };
}

function moveInArray<T>(arr: T[], idx: number, dir: -1 | 1): T[] {
  const nextIdx = idx + dir;
  if (nextIdx < 0 || nextIdx >= arr.length) return arr;
  const copy = [...arr];
  const [item] = copy.splice(idx, 1);
  copy.splice(nextIdx, 0, item);
  return copy;
}

function parseOptionalIntUndef(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  const n = parseInt(trimmed, 10);
  return Number.isFinite(n) ? n : undefined;
}

function parseOptionalFloatUndef(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  const n = parseFloat(trimmed);
  return Number.isFinite(n) ? n : undefined;
}

function countLayersInOutput(output: OutputNode | null): number {
  if (!output) return 0;
  let total = 0;
  const walk = (layer: LayerNode) => {
    total += 1;
    for (const ch of layer.children ?? []) {
      if (ch.kind === "layer" && ch.layer) {
        walk(ch.layer);
      }
    }
  };
  for (const layer of output.layers ?? []) {
    walk(layer);
  }
  return total;
}

function friendlyLayerTitle(layer: LayerNode): string {
  const effects = (layer.children ?? [])
    .filter((ch) => ch.kind === "effect" && ch.effect)
    .map((ch) => ch.effect!.type);
  const res = (layer.resource ?? "").trim();

  if (effects.includes("gamebox")) {
    const resLabel =
      res === "cover" || res === ""
        ? "Cover"
        : res.charAt(0).toUpperCase() + res.slice(1);
    return `3D Box (${resLabel})`;
  }
  if (
    effects.includes("blur") &&
    layer.aspect === "keepexpand" &&
    (layer.width ?? 0) >= 300
  ) {
    return "Blurred Backdrop";
  }

  switch (res) {
    case "screenshot":
      return "Screenshot";
    case "cover":
      return "Cover Art";
    case "wheel":
      return "Game Logo (Wheel)";
    case "marquee":
      return "Marquee";
    case "texture":
      return "Texture";
    case "":
      return "Container Layer";
    default:
      return res;
  }
}

function friendlyOutputLabel(out: OutputNode): string {
  const typeTitle = out.type
    ? out.type.charAt(0).toUpperCase() + out.type.slice(1)
    : "Output";
  if (out.width && out.height) {
    return `${typeTitle} · ${out.width}×${out.height}`;
  }
  if (out.width) {
    return `${typeTitle} · ${out.width}w`;
  }
  if (out.height) {
    return `${typeTitle} · ${out.height}h`;
  }
  return typeTitle;
}

function getLayerEffects(layer: LayerNode): Effect[] {
  return (layer.children ?? [])
    .filter((ch): ch is ChildItem & { effect: Effect } => ch.kind === "effect" && !!ch.effect)
    .map((ch) => ch.effect);
}

function findLayerEffect(layer: LayerNode, type: string): Effect | undefined {
  return getLayerEffects(layer).find((fx) => fx.type === type);
}

function toggleLayerEffect(
  layer: LayerNode,
  type: string,
  enabled: boolean,
  defaultAttrs: Record<string, string>
): LayerNode {
  const children = layer.children ?? [];
  if (!enabled) {
    return {
      ...layer,
      children: children.filter(
        (ch) => !(ch.kind === "effect" && ch.effect?.type === type)
      ),
    };
  }
  if (findLayerEffect(layer, type)) {
    return layer;
  }
  const fx: Effect = {
    id: nextClientId("fx"),
    type,
    attrs: { ...defaultAttrs },
  };
  return {
    ...layer,
    children: [...children, { kind: "effect", effect: fx }],
  };
}

function updateLayerEffectAttr(
  layer: LayerNode,
  type: string,
  updates: Record<string, string | undefined>
): LayerNode {
  let updated = false;
  const children = (layer.children ?? []).map((ch): ChildItem => {
    if (!updated && ch.kind === "effect" && ch.effect?.type === type) {
      updated = true;
      const nextAttrs: Record<string, string | undefined> = {
        ...(ch.effect.attrs ?? {}),
      };
      for (const [k, v] of Object.entries(updates)) {
        if (v === undefined || v === "") {
          delete nextAttrs[k];
        } else {
          nextAttrs[k] = v;
        }
      }
      return {
        kind: "effect",
        effect: { ...ch.effect, attrs: nextAttrs },
      };
    }
    return ch;
  });
  return { ...layer, children };
}

function computeAlignBase(
  parentW: number,
  parentH: number,
  logicalW: number,
  logicalH: number,
  align?: string,
  valign?: string
): { baseX: number; baseY: number } {
  let baseX = 0;
  if (align === "center") {
    baseX = Math.round((parentW - logicalW) / 2);
  } else if (align === "right") {
    baseX = parentW - logicalW;
  }

  let baseY = 0;
  if (valign === "middle") {
    baseY = Math.round((parentH - logicalH) / 2);
  } else if (valign === "bottom") {
    baseY = parentH - logicalH;
  }
  return { baseX, baseY };
}

const INPUT_CLS =
  "h-8 w-full rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none";

const CHECKER_STYLE: React.CSSProperties = {
  backgroundColor: "#141822",
  backgroundImage:
    "linear-gradient(45deg, #1c2230 25%, transparent 25%), linear-gradient(-45deg, #1c2230 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1c2230 75%), linear-gradient(-45deg, transparent 75%, #1c2230 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
};

export function ArtworkView(props: AppContextProps) {
  const { platforms, selectedPlatform, notify } = props;

  const [doc, setDoc] = useState<ArtworkDocument | null>(null);
  const [undoStack, setUndoStack] = useState<ArtworkDocument[]>([]);
  const [redoStack, setRedoStack] = useState<ArtworkDocument[]>([]);

  const [pathOverride, setPathOverride] = useState("");
  const [rawXml, setRawXml] = useState("");
  const [xmlParseError, setXmlParseError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("visual");
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [leftTab, setLeftTab] = useState<LeftTab>("styles");
  const [inspectorMode, setInspectorMode] = useState<InspectorMode>("simple");
  const [officialExpanded, setOfficialExpanded] = useState(false);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);

  const [presets, setPresets] = useState<Preset[]>([]);
  const [parsedPresets, setParsedPresets] = useState<Record<string, ArtworkDocument>>({});
  const [availableResources, setAvailableResources] = useState<string[]>([]);
  const [issues, setIssues] = useState<ArtworkValidationIssue[]>([]);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [reloadConfirmOpen, setReloadConfirmOpen] = useState(false);

  const [selectedOutputId, setSelectedOutputId] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<SelectedNode | null>(null);

  // Center stage state
  const [zoomMode, setZoomMode] = useState<ZoomMode>("fit");
  const [backdropMode, setBackdropMode] = useState<BackdropMode>("checker");
  const [showGuides, setShowGuides] = useState(true);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({
    w: 640,
    h: 480,
  });
  const [canvasDims, setCanvasDims] = useState<{ width: number; height: number }>({
    width: 640,
    height: 480,
  });
  const [layerBoxes, setLayerBoxes] = useState<LayerBox[]>([]);
  const [snapGuides, setSnapGuides] = useState<{ x?: number; y?: number }>({});

  // Output add dropdown & FX add menu
  const [addOutputMenuOpen, setAddOutputMenuOpen] = useState(false);
  const [fxMenuOpen, setFxMenuOpen] = useState(false);

  // Preview Game popover state
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewPlatform, setPreviewPlatform] = useState<string>(selectedPlatform || "");
  const [scrapedRoms, setScrapedRoms] = useState<ROMEntry[]>([]);
  const [loadingRoms, setLoadingRoms] = useState(false);
  const [selectedRomId, setSelectedRomId] = useState<string>("__sample__");
  const [romResources, setRomResources] = useState<ResourceMap>({});
  const [customResources, setCustomResources] = useState<ResourceMap>({});

  const sampleResources = useMemo(() => createSampleResources(), []);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const loadSeqRef = useRef(0);
  const docRef = useRef<ArtworkDocument | null>(null);
  docRef.current = doc;

  const interactionRef = useRef<
    | {
        mode: "move";
        layerId: string;
        startClientX: number;
        startClientY: number;
        origLayerX: number;
        origLayerY: number;
        boxX: number;
        boxY: number;
        boxW: number;
        boxH: number;
        preDoc: ArtworkDocument;
        pushedUndo: boolean;
      }
    | {
        mode: "resize";
        handle: CornerHandle;
        layerId: string;
        startClientX: number;
        startClientY: number;
        boxX: number;
        boxY: number;
        boxW: number;
        boxH: number;
        align: string;
        valign: string;
        preDoc: ArtworkDocument;
        pushedUndo: boolean;
      }
    | null
  >(null);

  // Sync default preview platform when app selectedPlatform changes (if user hasn't picked another or empty)
  useEffect(() => {
    if (selectedPlatform) {
      setPreviewPlatform((prev) => prev || selectedPlatform);
    } else if (platforms.length > 0) {
      setPreviewPlatform((prev) => prev || platforms[0].id);
    }
  }, [selectedPlatform, platforms]);

  const ensureValidSelection = useCallback((loaded: ArtworkDocument) => {
    const outputs = loaded.outputs ?? [];
    if (outputs.length === 0) {
      setSelectedOutputId(null);
      setSelectedNode(null);
      return;
    }
    const first = outputs[0];
    setSelectedOutputId(first.id);
    if (first.layers && first.layers.length > 0) {
      setSelectedNode({
        kind: "layer",
        id: first.layers[0].id,
        outputId: first.id,
      });
    } else {
      setSelectedNode({ kind: "output", id: first.id, outputId: first.id });
    }
  }, []);

  const reconcileSelectionAfterHistory = useCallback(
    (nextDoc: ArtworkDocument) => {
      const outputs = nextDoc.outputs ?? [];
      if (outputs.length === 0) {
        setSelectedOutputId(null);
        setSelectedNode(null);
        return;
      }
      const targetOut =
        outputs.find((o) => o.id === selectedOutputId) ?? outputs[0];
      setSelectedOutputId(targetOut.id);

      if (selectedNode) {
        if (selectedNode.kind === "layer") {
          const found = findLayerById(outputs, selectedNode.id);
          if (found) {
            setSelectedNode({
              kind: "layer",
              id: found.layer.id,
              outputId: found.outputId,
            });
            setSelectedOutputId(found.outputId);
            return;
          }
        } else if (selectedNode.kind === "effect") {
          const found = findEffectById(outputs, selectedNode.id);
          if (found) {
            setSelectedNode({
              kind: "effect",
              id: found.effect.id,
              outputId: found.outputId,
            });
            setSelectedOutputId(found.outputId);
            return;
          }
        }
      }
      setSelectedNode({
        kind: "output",
        id: targetOut.id,
        outputId: targetOut.id,
      });
    },
    [selectedNode, selectedOutputId]
  );

  const pushUndoSnapshot = useCallback((snapshot: ArtworkDocument) => {
    setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY - 1)), snapshot]);
    setRedoStack([]);
  }, []);

  const mutateDoc = useCallback(
    (
      updater: (prev: ArtworkDocument) => ArtworkDocument,
      options?: { recordUndo?: boolean }
    ) => {
      const recordUndo = options?.recordUndo ?? true;
      setDoc((prev) => {
        if (!prev) return prev;
        if (recordUndo) {
          setUndoStack((stack) => [...stack.slice(-(MAX_HISTORY - 1)), prev]);
          setRedoStack([]);
        }
        return updater(prev);
      });
      setDirty(true);
    },
    []
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0 || !docRef.current) return;
    const prevDoc = undoStack[undoStack.length - 1];
    const currentDoc = docRef.current;
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), currentDoc]);
    setDoc(prevDoc);
    setDirty(true);
    reconcileSelectionAfterHistory(prevDoc);
  }, [undoStack, reconcileSelectionAfterHistory]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0 || !docRef.current) return;
    const nextDoc = redoStack[redoStack.length - 1];
    const currentDoc = docRef.current;
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-(MAX_HISTORY - 1)), currentDoc]);
    setDoc(nextDoc);
    setDirty(true);
    reconcileSelectionAfterHistory(nextDoc);
  }, [redoStack, reconcileSelectionAfterHistory]);

  const loadDocument = useCallback(
    async (override: string) => {
      const seq = ++loadSeqRef.current;
      setLoading(true);
      try {
        const loaded = await ArtworkService.Load(override);
        if (seq !== loadSeqRef.current) return;
        const serialized =
          loaded.raw && loaded.raw.trim() !== ""
            ? loaded.raw
            : await ArtworkService.Serialize(loaded);
        if (seq !== loadSeqRef.current) return;
        setDoc(loaded);
        setUndoStack([]);
        setRedoStack([]);
        setActivePresetId(null);
        setRawXml(serialized);
        setXmlParseError(null);
        setDirty(false);
        setReloadConfirmOpen(false);
        ensureValidSelection(loaded);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        notify("error", "Failed to load artwork.xml", errorMessage(err));
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [ensureValidSelection, notify]
  );

  // Initial load of document, presets, and resources
  useEffect(() => {
    void loadDocument(pathOverride);
  }, [loadDocument, pathOverride]);

  useEffect(() => {
    let active = true;
    Promise.all([
      ArtworkService.ListPresets().catch(() => []),
      ArtworkService.ListResources().catch(() => []),
    ]).then(async ([presetList, resList]) => {
      if (!active) return;
      const list = presetList ?? [];
      setPresets(list);
      setAvailableResources(resList ?? []);

      // Parse all presets for live visual thumbnails
      const entries = await Promise.all(
        list.map(async (p) => {
          try {
            const parsed = await ArtworkService.Parse(p.xml);
            return [p.id, parsed] as const;
          } catch {
            return null;
          }
        })
      );
      if (!active) return;
      const map: Record<string, ArtworkDocument> = {};
      for (const entry of entries) {
        if (entry) {
          map[entry[0]] = entry[1];
        }
      }
      setParsedPresets(map);
    });
    return () => {
      active = false;
    };
  }, []);

  // Live validation (debounced 200ms)
  useEffect(() => {
    if (!doc) {
      setIssues([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      ArtworkService.Validate(doc)
        .then((res) => {
          if (!cancelled) {
            setIssues(res ?? []);
          }
        })
        .catch(() => {
          // Ignore transient validation errors
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [doc]);

  // Scan previewPlatform ROMs for Preview Game popover
  useEffect(() => {
    if (!previewPlatform) {
      setScrapedRoms([]);
      setSelectedRomId("__sample__");
      setRomResources({});
      return;
    }
    let cancelled = false;
    setLoadingRoms(true);
    CacheService.ScanPlatform(previewPlatform, "", "")
      .then((lib) => {
        if (cancelled) return;
        const withMedia = (lib.entries ?? []).filter((entry) => {
          const media = entry.media ?? {};
          return Object.values(media).some((asset) => asset?.exists);
        });
        setScrapedRoms(withMedia);
        setSelectedRomId("__sample__");
        setRomResources({});
      })
      .catch(() => {
        if (!cancelled) {
          setScrapedRoms([]);
          setSelectedRomId("__sample__");
          setRomResources({});
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRoms(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewPlatform]);

  // Load selected ROM's actual cached media images
  useEffect(() => {
    if (selectedRomId === "__sample__" || !previewPlatform) {
      setRomResources({});
      return;
    }
    const rom = scrapedRoms.find(
      (r) => r.cacheId === selectedRomId || r.fileName === selectedRomId
    );
    if (!rom || !rom.media) {
      setRomResources({});
      return;
    }

    let cancelled = false;
    const entries = Object.entries(rom.media).filter(
      ([, asset]) => asset && asset.exists && asset.relPath
    );
    Promise.all(
      entries.map(async ([mediaType, asset]) => {
        if (!asset) return null;
        const img = await loadImageUrl(
          cacheMediaUrl(previewPlatform, asset.relPath)
        );
        return img ? ([mediaType, img] as const) : null;
      })
    ).then((loaded) => {
      if (cancelled) return;
      const map: ResourceMap = {};
      for (const item of loaded) {
        if (item) {
          map[item[0]] = item[1];
        }
      }
      setRomResources(map);
    });

    return () => {
      cancelled = true;
    };
  }, [selectedRomId, scrapedRoms, previewPlatform]);

  const activeOutput: OutputNode | null = useMemo(() => {
    const outputs = doc?.outputs ?? [];
    if (outputs.length === 0) return null;
    return outputs.find((o) => o.id === selectedOutputId) ?? outputs[0];
  }, [doc, selectedOutputId]);

  // Preload custom resource files from active output AND parsed presets
  useEffect(() => {
    const fileSet = new Set<string>(collectResourceFiles(activeOutput));
    for (const pDoc of Object.values(parsedPresets)) {
      for (const out of pDoc.outputs ?? []) {
        for (const f of collectResourceFiles(out)) {
          fileSet.add(f);
        }
      }
    }
    const files = Array.from(fileSet);
    if (files.length === 0) return;

    let cancelled = false;
    Promise.all(
      files.map(async (file) => {
        const img = await loadResourceImage(file);
        return img ? ([file, img] as const) : null;
      })
    ).then((loaded) => {
      if (cancelled) return;
      setCustomResources((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const item of loaded) {
          if (item && next[item[0]] !== item[1]) {
            next[item[0]] = item[1];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeOutput, parsedPresets]);

  const effectiveResources: ResourceMap = useMemo(() => {
    if (selectedRomId === "__sample__") {
      return { ...sampleResources, ...customResources };
    }
    return { ...sampleResources, ...romResources, ...customResources };
  }, [selectedRomId, sampleResources, romResources, customResources]);

  // Render live preset thumbnails whenever parsed presets or effectiveResources change
  const presetThumbnails = useMemo(() => {
    const map: Record<string, string> = {};
    for (const preset of presets) {
      const parsed = parsedPresets[preset.id];
      const firstOutput = parsed?.outputs?.[0];
      if (firstOutput) {
        map[preset.id] = renderPresetThumbnailDataURL(
          firstOutput,
          effectiveResources,
          240,
          150
        );
      }
    }
    return map;
  }, [presets, parsedPresets, effectiveResources]);

  const hasDoc = doc !== null;

  // Observe stage container size for Fit zoom
  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setStageSize({
          w: Math.max(120, entry.contentRect.width),
          h: Math.max(120, entry.contentRect.height),
        });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode, hasDoc]);

  // Render active output onto canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeOutput) return;
    const result = renderOutputToCanvas(canvas, activeOutput, effectiveResources);
    setCanvasDims({ width: result.width, height: result.height });
    setLayerBoxes(result.boxes);
  }, [activeOutput, effectiveResources, viewMode]);

  const effectiveZoom = useMemo(() => {
    if (zoomMode !== "fit") return zoomMode;
    const pad = 64;
    const availW = Math.max(80, stageSize.w - pad);
    const availH = Math.max(80, stageSize.h - pad);
    const ratio = Math.min(
      availW / Math.max(1, canvasDims.width),
      availH / Math.max(1, canvasDims.height),
      1.5
    );
    return Math.max(0.15, Number(ratio.toFixed(3)));
  }, [zoomMode, stageSize.w, stageSize.h, canvasDims.width, canvasDims.height]);

  // Close popovers on outside click
  useEffect(() => {
    if (!addOutputMenuOpen && !fxMenuOpen && !previewOpen && !issuesOpen && !reloadConfirmOpen) {
      return;
    }
    const onWinClick = () => {
      setAddOutputMenuOpen(false);
      setFxMenuOpen(false);
      setPreviewOpen(false);
      setIssuesOpen(false);
      setReloadConfirmOpen(false);
    };
    window.addEventListener("click", onWinClick);
    return () => window.removeEventListener("click", onWinClick);
  }, [addOutputMenuOpen, fxMenuOpen, previewOpen, issuesOpen, reloadConfirmOpen]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }

      if (viewMode !== "visual" || !selectedNode || selectedNode.kind !== "layer") {
        return;
      }

      const layerId = selectedNode.id;
      const step = e.shiftKey ? 10 : 1;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        mutateDoc((prev) =>
          updateLayerInDoc(prev, layerId, (l) => ({ ...l, x: (l.x ?? 0) - step }))
        );
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        mutateDoc((prev) =>
          updateLayerInDoc(prev, layerId, (l) => ({ ...l, x: (l.x ?? 0) + step }))
        );
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        mutateDoc((prev) =>
          updateLayerInDoc(prev, layerId, (l) => ({ ...l, y: (l.y ?? 0) - step }))
        );
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        mutateDoc((prev) =>
          updateLayerInDoc(prev, layerId, (l) => ({ ...l, y: (l.y ?? 0) + step }))
        );
      } else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        const outId = selectedNode.outputId;
        mutateDoc((prev) =>
          updateOutputInDoc(prev, outId, (out) => ({
            ...out,
            layers: removeLayerRecursive(out.layers, layerId),
          }))
        );
        setSelectedNode({ kind: "output", id: outId, outputId: outId });
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleUndo, handleRedo, mutateDoc, selectedNode, viewMode]);

  const handleSwitchMode = async (nextMode: ViewMode) => {
    if (nextMode === viewMode) return;
    if (nextMode === "xml") {
      // ONLY serialize if dirty || !rawXml.trim(), preserving XML comments when unmodified
      if (doc && (dirty || !rawXml.trim())) {
        try {
          const xml = await ArtworkService.Serialize(doc);
          setRawXml(xml);
          setXmlParseError(null);
        } catch (err) {
          notify("error", "Failed to serialize XML", errorMessage(err));
          return;
        }
      } else {
        setXmlParseError(null);
      }
      setViewMode("xml");
    } else {
      try {
        const parsed = await ArtworkService.Parse(rawXml);
        parsed.path = doc?.path ?? pathOverride;
        if (doc) {
          pushUndoSnapshot(doc);
        }
        setDoc(parsed);
        setXmlParseError(null);
        ensureValidSelection(parsed);
        setViewMode("visual");
      } catch (err) {
        const msg = errorMessage(err);
        setXmlParseError(msg);
        notify("error", "Cannot switch to Visual mode — XML parse error", msg);
      }
    }
  };

  // Live preview while typing in Raw XML mode
  useEffect(() => {
    if (viewMode !== "xml") return;
    const timer = window.setTimeout(() => {
      ArtworkService.Parse(rawXml)
        .then((parsed) => {
          parsed.path = doc?.path ?? pathOverride;
          setDoc(parsed);
          setXmlParseError(null);
          if (
            parsed.outputs &&
            parsed.outputs.length > 0 &&
            !parsed.outputs.some((o) => o.id === selectedOutputId)
          ) {
            setSelectedOutputId(parsed.outputs[0].id);
          }
        })
        .catch((err) => {
          setXmlParseError(errorMessage(err));
        });
    }, 260);
    return () => window.clearTimeout(timer);
  }, [rawXml, viewMode, pathOverride, doc?.path, selectedOutputId]);

  const handleApplyXml = async () => {
    try {
      const parsed = await ArtworkService.Parse(rawXml);
      parsed.path = doc?.path ?? pathOverride;
      if (doc) pushUndoSnapshot(doc);
      setDoc(parsed);
      setActivePresetId(null);
      setXmlParseError(null);
      setDirty(true);
      ensureValidSelection(parsed);
      notify("success", "XML applied to studio");
    } catch (err) {
      const msg = errorMessage(err);
      setXmlParseError(msg);
      notify("error", "Invalid XML", msg);
    }
  };

  const handleApplyPreset = async (preset: Preset) => {
    try {
      const parsed = await ArtworkService.Parse(preset.xml);
      parsed.path = doc?.path ?? pathOverride;
      if (doc) {
        pushUndoSnapshot(doc);
      }
      setDoc(parsed);
      setActivePresetId(preset.id);
      setRawXml(preset.xml);
      setXmlParseError(null);
      setDirty(true);
      ensureValidSelection(parsed);
      notify("info", `Applied ${preset.name}`);
    } catch (err) {
      notify("error", "Failed to apply style", errorMessage(err));
    }
  };

  const handlePickFile = async () => {
    try {
      const picked = await SystemService.PickFile(
        "Select artwork.xml",
        doc?.path ?? pathOverride
      );
      if (picked && picked.trim() !== "") {
        if (picked === pathOverride) {
          await loadDocument(picked);
        } else {
          setPathOverride(picked);
        }
      }
    } catch {
      // Cancelled
    }
  };

  const handleSave = async () => {
    if (!doc) return;
    setSaving(true);
    try {
      const targetPath = pathOverride || doc.path;
      const saved =
        viewMode === "xml"
          ? await ArtworkService.SaveRaw(targetPath, rawXml)
          : await ArtworkService.Save(targetPath, doc);
      const serialized =
        saved.raw && saved.raw.trim() !== ""
          ? saved.raw
          : await ArtworkService.Serialize(saved);
      setDoc(saved);
      setRawXml(serialized);
      setXmlParseError(null);
      setDirty(false);
      if (saved.outputs && saved.outputs.length > 0) {
        const outIdx = Math.max(
          0,
          (doc.outputs ?? []).findIndex((o) => o.id === selectedOutputId)
        );
        const nextOut = saved.outputs[Math.min(outIdx, saved.outputs.length - 1)];
        setSelectedOutputId(nextOut.id);
        setSelectedNode({ kind: "output", id: nextOut.id, outputId: nextOut.id });
      }
      notify("success", "Saved artwork.xml", saved.path || targetPath);
    } catch (err) {
      notify("error", "Failed to save artwork.xml", errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  /* ------------------------------------------------------------------------ */
  /* Output & Layer Actions                                                   */
  /* ------------------------------------------------------------------------ */

  const handleAddOutput = (type: string) => {
    const dims =
      type === "marquee"
        ? { width: 640, height: 200 }
        : type === "wheel"
          ? { width: 480, height: 240 }
          : { width: 640, height: 480 };
    const newOut: OutputNode = {
      id: nextClientId("out"),
      type,
      width: dims.width,
      height: dims.height,
      layers: [],
    };
    mutateDoc((prev) => ({
      ...prev,
      outputs: [...(prev.outputs ?? []), newOut],
    }));
    setAddOutputMenuOpen(false);
    setSelectedOutputId(newOut.id);
    setSelectedNode({ kind: "output", id: newOut.id, outputId: newOut.id });
  };

  const handleDeleteOutput = (outputId: string) => {
    if (!doc?.outputs || doc.outputs.length <= 1) return;
    const idx = doc.outputs.findIndex((o) => o.id === outputId);
    const remaining = doc.outputs.filter((o) => o.id !== outputId);
    mutateDoc((prev) => ({
      ...prev,
      outputs: (prev.outputs ?? []).filter((o) => o.id !== outputId),
    }));
    if (selectedOutputId === outputId && remaining.length > 0) {
      const nextOut = remaining[Math.min(Math.max(0, idx), remaining.length - 1)];
      setSelectedOutputId(nextOut.id);
      setSelectedNode({ kind: "output", id: nextOut.id, outputId: nextOut.id });
    }
  };

  const handleQuickAddElement = (
    kind: "screenshot" | "box3d" | "cover" | "wheel" | "marquee" | "blurredbg"
  ) => {
    if (!activeOutput) return;
    const cw = canvasDims.width || activeOutput.width || 640;
    const ch = canvasDims.height || activeOutput.height || 480;

    let layer: LayerNode;
    let prepend = false;

    switch (kind) {
      case "screenshot":
        layer = {
          id: nextClientId("layer"),
          resource: "screenshot",
          width: 520,
          height: 390,
          align: "center",
          valign: "middle",
          children: [
            {
              kind: "effect",
              effect: {
                id: nextClientId("fx"),
                type: "rounded",
                attrs: { radius: "12" },
              },
            },
            {
              kind: "effect",
              effect: {
                id: nextClientId("fx"),
                type: "shadow",
                attrs: { distance: "6", softness: "8", opacity: "70" },
              },
            },
          ],
        };
        break;
      case "box3d":
        layer = {
          id: nextClientId("layer"),
          resource: "cover",
          height: 240,
          x: 18,
          y: -16,
          align: "left",
          valign: "bottom",
          children: [
            {
              kind: "effect",
              effect: {
                id: nextClientId("fx"),
                type: "gamebox",
                attrs: { side: "wheel", rotate: "90", sidescaling: "both" },
              },
            },
            {
              kind: "effect",
              effect: {
                id: nextClientId("fx"),
                type: "shadow",
                attrs: { distance: "6", softness: "8", opacity: "75" },
              },
            },
          ],
        };
        break;
      case "cover":
        layer = {
          id: nextClientId("layer"),
          resource: "cover",
          height: 240,
          x: 18,
          y: -16,
          align: "left",
          valign: "bottom",
          children: [
            {
              kind: "effect",
              effect: {
                id: nextClientId("fx"),
                type: "rounded",
                attrs: { radius: "10" },
              },
            },
            {
              kind: "effect",
              effect: {
                id: nextClientId("fx"),
                type: "shadow",
                attrs: { distance: "5", softness: "8", opacity: "70" },
              },
            },
          ],
        };
        break;
      case "wheel":
        layer = {
          id: nextClientId("layer"),
          resource: "wheel",
          width: 260,
          x: -18,
          y: 16,
          align: "right",
          valign: "top",
          children: [
            {
              kind: "effect",
              effect: {
                id: nextClientId("fx"),
                type: "shadow",
                attrs: { distance: "5", softness: "6", opacity: "80" },
              },
            },
          ],
        };
        break;
      case "marquee":
        layer = {
          id: nextClientId("layer"),
          resource: "marquee",
          width: 520,
          height: 100,
          aspect: "keep",
          align: "center",
          valign: "top",
          y: 10,
          children: [
            {
              kind: "effect",
              effect: {
                id: nextClientId("fx"),
                type: "rounded",
                attrs: { radius: "8" },
              },
            },
            {
              kind: "effect",
              effect: {
                id: nextClientId("fx"),
                type: "shadow",
                attrs: { distance: "4", softness: "6", opacity: "75" },
              },
            },
          ],
        };
        break;
      case "blurredbg":
        prepend = true;
        layer = {
          id: nextClientId("layer"),
          resource: "cover",
          width: cw,
          height: ch,
          aspect: "keepexpand",
          align: "center",
          valign: "middle",
          children: [
            {
              kind: "effect",
              effect: {
                id: nextClientId("fx"),
                type: "blur",
                attrs: { softness: "14" },
              },
            },
            {
              kind: "effect",
              effect: {
                id: nextClientId("fx"),
                type: "brightness",
                attrs: { value: "-55" },
              },
            },
          ],
        };
        break;
    }

    mutateDoc((prev) =>
      updateOutputInDoc(prev, activeOutput.id, (out) => ({
        ...out,
        layers: prepend
          ? [layer, ...(out.layers ?? [])]
          : [...(out.layers ?? []), layer],
      }))
    );
    setSelectedNode({ kind: "layer", id: layer.id, outputId: activeOutput.id });
  };

  const handleMoveLayerInOutput = (index: number, dir: -1 | 1) => {
    if (!activeOutput) return;
    mutateDoc((prev) =>
      updateOutputInDoc(prev, activeOutput.id, (out) => ({
        ...out,
        layers: moveInArray(out.layers ?? [], index, dir),
      }))
    );
  };

  const handleDuplicateLayerInOutput = (index: number) => {
    if (!activeOutput) return;
    const target = activeOutput.layers?.[index];
    if (!target) return;
    const copy = cloneLayerWithNewIds(target);
    mutateDoc((prev) =>
      updateOutputInDoc(prev, activeOutput.id, (o) => {
        const next = [...(o.layers ?? [])];
        next.splice(index + 1, 0, copy);
        return { ...o, layers: next };
      })
    );
    setSelectedNode({ kind: "layer", id: copy.id, outputId: activeOutput.id });
  };

  const handleDeleteLayerInOutput = (index: number) => {
    if (!activeOutput) return;
    const target = activeOutput.layers?.[index];
    mutateDoc((prev) =>
      updateOutputInDoc(prev, activeOutput.id, (o) => ({
        ...o,
        layers: (o.layers ?? []).filter((_, i) => i !== index),
      }))
    );
    if (target && selectedNode?.id === target.id) {
      setSelectedNode({
        kind: "output",
        id: activeOutput.id,
        outputId: activeOutput.id,
      });
    }
  };

  /* ------------------------------------------------------------------------ */
  /* Direct Canvas Interaction (Select, Drag-Move, Smart Snap, 4-Corner Resize)*/
  /* ------------------------------------------------------------------------ */

  const toCanvasCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { cx: 0, cy: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      cx: (clientX - rect.left) * scaleX,
      cy: (clientY - rect.top) * scaleY,
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeOutput || !doc || e.button !== 0) return;
    const { cx, cy } = toCanvasCoords(e.clientX, e.clientY);

    let hit: LayerBox | undefined;
    for (let i = layerBoxes.length - 1; i >= 0; i--) {
      const b = layerBoxes[i];
      if (cx >= b.x && cx <= b.x + b.width && cy >= b.y && cy <= b.y + b.height) {
        hit = b;
        break;
      }
    }

    if (!hit) {
      setSelectedNode({
        kind: "output",
        id: activeOutput.id,
        outputId: activeOutput.id,
      });
      return;
    }

    setSelectedNode({
      kind: "layer",
      id: hit.layerId,
      outputId: activeOutput.id,
    });
    const found = findLayerById(doc.outputs, hit.layerId);
    if (!found) return;

    interactionRef.current = {
      mode: "move",
      layerId: hit.layerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origLayerX: found.layer.x ?? 0,
      origLayerY: found.layer.y ?? 0,
      boxX: hit.x,
      boxY: hit.y,
      boxW: hit.width,
      boxH: hit.height,
      preDoc: doc,
      pushedUndo: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleResizeHandlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    handle: CornerHandle,
    box: LayerBox
  ) => {
    e.stopPropagation();
    if (!doc || !activeOutput || e.button !== 0) return;
    const found = findLayerById(doc.outputs, box.layerId);
    if (!found) return;

    interactionRef.current = {
      mode: "resize",
      handle,
      layerId: box.layerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      boxX: box.x,
      boxY: box.y,
      boxW: box.width,
      boxH: box.height,
      align: found.layer.align || "left",
      valign: found.layer.valign || "top",
      preDoc: doc,
      pushedUndo: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const act = interactionRef.current;
    if (!act) return;

    const dx = Math.round((e.clientX - act.startClientX) / effectiveZoom);
    const dy = Math.round((e.clientY - act.startClientY) / effectiveZoom);
    if (!act.pushedUndo && Math.abs(dx) < 1 && Math.abs(dy) < 1) {
      return;
    }

    if (!act.pushedUndo) {
      pushUndoSnapshot(act.preDoc);
      act.pushedUndo = true;
    }

    if (act.mode === "move") {
      let nextX = act.origLayerX + dx;
      let nextY = act.origLayerY + dy;
      const guides: { x?: number; y?: number } = {};

      if (!e.shiftKey) {
        const snapThresh = 6;
        const baseX = act.boxX - act.origLayerX;
        const baseY = act.boxY - act.origLayerY;
        const candBoxX = act.boxX + dx;
        const candBoxY = act.boxY + dy;
        const cw = canvasDims.width;
        const ch = canvasDims.height;

        // Horizontal snap targets (left edge, center, right edge)
        const xTargets = [
          { targetBoxX: 0, guide: 0 },
          { targetBoxX: (cw - act.boxW) / 2, guide: Math.round(cw / 2) },
          { targetBoxX: cw - act.boxW, guide: cw },
        ];
        for (const t of xTargets) {
          if (Math.abs(candBoxX - t.targetBoxX) <= snapThresh) {
            nextX = Math.round(t.targetBoxX - baseX);
            guides.x = t.guide;
            break;
          }
        }

        // Vertical snap targets (top edge, middle, bottom edge)
        const yTargets = [
          { targetBoxY: 0, guide: 0 },
          { targetBoxY: (ch - act.boxH) / 2, guide: Math.round(ch / 2) },
          { targetBoxY: ch - act.boxH, guide: ch },
        ];
        for (const t of yTargets) {
          if (Math.abs(candBoxY - t.targetBoxY) <= snapThresh) {
            nextY = Math.round(t.targetBoxY - baseY);
            guides.y = t.guide;
            break;
          }
        }
      }

      setSnapGuides(guides);
      mutateDoc(
        (prev) =>
          updateLayerInDoc(prev, act.layerId, (layer) => ({
            ...layer,
            x: nextX,
            y: nextY,
          })),
        { recordUndo: false }
      );
      return;
    }

    // Resize mode
    const minSize = 24;
    let newW = act.boxW;
    let newH = act.boxH;

    if (act.handle === "se" || act.handle === "ne") {
      newW = Math.max(minSize, act.boxW + dx);
    } else {
      newW = Math.max(minSize, act.boxW - dx);
    }

    if (act.handle === "se" || act.handle === "sw") {
      newH = Math.max(minSize, act.boxH + dy);
    } else {
      newH = Math.max(minSize, act.boxH - dy);
    }

    if (e.shiftKey && act.boxH > 0 && act.boxW > 0) {
      const ratio = act.boxW / act.boxH;
      if (Math.abs(dx) >= Math.abs(dy)) {
        newH = Math.max(minSize, Math.round(newW / ratio));
      } else {
        newW = Math.max(minSize, Math.round(newH * ratio));
      }
    }

    const targetLeft =
      act.handle === "nw" || act.handle === "sw"
        ? act.boxX + act.boxW - newW
        : act.boxX;
    const targetTop =
      act.handle === "nw" || act.handle === "ne"
        ? act.boxY + act.boxH - newH
        : act.boxY;

    const { baseX, baseY } = computeAlignBase(
      canvasDims.width,
      canvasDims.height,
      newW,
      newH,
      act.align,
      act.valign
    );
    const nextLayerX = Math.round(targetLeft - baseX);
    const nextLayerY = Math.round(targetTop - baseY);

    setSnapGuides({});
    mutateDoc(
      (prev) =>
        updateLayerInDoc(prev, act.layerId, (layer) => ({
          ...layer,
          width: Math.round(newW),
          height: Math.round(newH),
          x: nextLayerX,
          y: nextLayerY,
        })),
      { recordUndo: false }
    );
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (interactionRef.current) {
      interactionRef.current = null;
      setSnapGuides({});
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured
      }
    }
  };

  /* ------------------------------------------------------------------------ */
  /* Derived Inspector & Preset Groupings                                     */
  /* ------------------------------------------------------------------------ */

  const selectedLayerInfo = useMemo(() => {
    if (!doc || selectedNode?.kind !== "layer") return null;
    return findLayerById(doc.outputs, selectedNode.id);
  }, [doc, selectedNode]);

  const selectedEffectInfo = useMemo(() => {
    if (!doc || selectedNode?.kind !== "effect") return null;
    return findEffectById(doc.outputs, selectedNode.id);
  }, [doc, selectedNode]);

  const selectedBox = useMemo(() => {
    if (selectedNode?.kind !== "layer") return null;
    return layerBoxes.find((b) => b.layerId === selectedNode.id) ?? null;
  }, [layerBoxes, selectedNode]);

  const miximagePresets = useMemo(
    () => presets.filter((p) => p.category === "miximage"),
    [presets]
  );
  const minimalPresets = useMemo(
    () => presets.filter((p) => p.category === "minimal"),
    [presets]
  );
  const officialPresets = useMemo(
    () =>
      presets.filter(
        (p) => p.category !== "miximage" && p.category !== "minimal"
      ),
    [presets]
  );

  const activeRomTitle = useMemo(() => {
    if (selectedRomId === "__sample__") return "Sample Art";
    const rom = scrapedRoms.find(
      (r) => r.cacheId === selectedRomId || r.fileName === selectedRomId
    );
    return rom?.metadata?.title || rom?.fileName || "Sample Art";
  }, [selectedRomId, scrapedRoms]);

  const errorCount = useMemo(
    () => issues.filter((i) => i.severity === "error").length,
    [issues]
  );

  const activeLayerCount = useMemo(
    () => countLayersInOutput(activeOutput),
    [activeOutput]
  );

  const stageBackdropStyle = useMemo((): React.CSSProperties => {
    if (backdropMode === "dark") return { backgroundColor: "#11151f" };
    if (backdropMode === "light") return { backgroundColor: "#e2e8f0" };
    return CHECKER_STYLE;
  }, [backdropMode]);

  if (loading && !doc) {
    return (
      <div className="flex h-full items-center justify-center bg-[#0e1015] text-[#9aa4bd]">
        <div className="flex items-center gap-2.5 text-[13px]">
          <RefreshCw className="h-4 w-4 animate-spin text-[#f59e0b]" />
          <span>Loading Artwork Studio…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0e1015] text-[#eef1f8]">
      {/* ==================================================================== */}
      {/* 1. Top Studio Toolbar                                                */}
      {/* ==================================================================== */}
      <header className="px-4 py-2.5 border-b border-[#282e3f] bg-[#141720] flex items-center justify-between gap-3 shrink-0">
        {/* Left: File chip + Browse + Visual/Raw XML segmented toggle */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-1.5 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 h-8 max-w-[300px]">
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#f59e0b]" />
            <span
              className="truncate font-mono-code text-[11.5px] text-[#cfd6e8]"
              title={doc?.path || "artwork.xml"}
            >
              {doc?.path || "artwork.xml"}
            </span>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={handlePickFile}
            title="Open another artwork.xml file"
          >
            <FolderOpen className="h-3.5 w-3.5 text-[#f59e0b]" />
            <span>Browse</span>
          </Button>

          <div className="flex items-center rounded-md border border-[#282e3f] bg-[#0e1015] p-0.5">
            <button
              type="button"
              onClick={() => void handleSwitchMode("visual")}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 h-6 text-[11.5px] font-medium transition-colors cursor-pointer ${
                viewMode === "visual"
                  ? "bg-[#1b1f2b] text-[#eef1f8] shadow-sm"
                  : "text-[#8b95b0] hover:text-[#eef1f8]"
              }`}
            >
              <Eye className="h-3 w-3 text-[#f59e0b]" />
              Visual
            </button>
            <button
              type="button"
              onClick={() => void handleSwitchMode("xml")}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 h-6 text-[11.5px] font-medium transition-colors cursor-pointer ${
                viewMode === "xml"
                  ? "bg-[#1b1f2b] text-[#eef1f8] shadow-sm"
                  : "text-[#8b95b0] hover:text-[#eef1f8]"
              }`}
            >
              <Code2 className="h-3 w-3 text-[#38bdf8]" />
              Raw XML
            </button>
          </div>
        </div>

        {/* Right: Undo/Redo, Preview Game, Validation Badge, Reload, Save */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Undo / Redo */}
          <div className="flex items-center rounded-md border border-[#282e3f] bg-[#0e1015] p-0.5">
            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              title="Undo (Cmd/Ctrl+Z)"
              className="inline-flex h-6 w-7 items-center justify-center rounded text-[#cfd6e8] hover:bg-[#1b1f2b] disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              title="Redo (Cmd/Ctrl+Shift+Z)"
              className="inline-flex h-6 w-7 items-center justify-center rounded text-[#cfd6e8] hover:bg-[#1b1f2b] disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Preview Game Popover */}
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setPreviewOpen((v) => !v);
                setIssuesOpen(false);
                setReloadConfirmOpen(false);
              }}
              title="Switch preview artwork between Sample Art and real scraped games"
            >
              {selectedRomId === "__sample__" ? (
                <Sparkles className="h-3.5 w-3.5 text-[#f59e0b]" />
              ) : (
                <ImageIcon className="h-3.5 w-3.5 text-[#38bdf8]" />
              )}
              <span className="max-w-[140px] truncate">{activeRomTitle}</span>
              <ChevronDown className="h-3 w-3 text-[#8b95b0]" />
            </Button>

            {previewOpen && (
              <div className="absolute right-0 top-9 z-40 w-[300px] rounded-lg border border-[#282e3f] bg-[#141720] p-3 shadow-2xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-semibold text-[#eef1f8]">
                    Preview Artwork Source
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreviewOpen(false)}
                    className="text-[#8b95b0] hover:text-[#eef1f8] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedRomId("__sample__");
                    setPreviewOpen(false);
                  }}
                  className={`w-full flex items-center gap-2 rounded-md border px-2.5 py-2 text-left text-[12px] transition-colors cursor-pointer ${
                    selectedRomId === "__sample__"
                      ? "border-[#f59e0b]/60 bg-[#f59e0b]/12 text-[#fbbf24]"
                      : "border-[#282e3f] bg-[#0e1015] text-[#eef1f8] hover:border-[#3b435c]"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#f59e0b]" />
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      Built-in Retro Sample (Star Vanguard)
                    </div>
                    <div className="text-[10.5px] text-[#8b95b0]">
                      Works offline with all media types
                    </div>
                  </div>
                </button>

                <div className="pt-1 border-t border-[#282e3f] space-y-1.5">
                  <label className="block text-[10.5px] font-medium uppercase tracking-wider text-[#8b95b0]">
                    Scraped Platform Games
                  </label>
                  <select
                    value={previewPlatform}
                    onChange={(e) => setPreviewPlatform(e.target.value)}
                    className={INPUT_CLS}
                  >
                    {platforms.length === 0 && (
                      <option value="">No platforms configured</option>
                    )}
                    {platforms.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.id}
                      </option>
                    ))}
                  </select>

                  <div className="max-h-48 overflow-y-auto rounded-md border border-[#282e3f] bg-[#0e1015] divide-y divide-[#1b1f2b]">
                    {loadingRoms ? (
                      <div className="px-3 py-4 text-center text-[11.5px] text-[#8b95b0]">
                        Scanning cached games…
                      </div>
                    ) : scrapedRoms.length === 0 ? (
                      <div className="px-3 py-4 text-center text-[11.5px] text-[#6d7794]">
                        No scraped media found for this platform.
                      </div>
                    ) : (
                      scrapedRoms.map((rom) => {
                        const id = rom.cacheId || rom.fileName;
                        const active = selectedRomId === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => {
                              setSelectedRomId(id);
                              setPreviewOpen(false);
                            }}
                            className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] transition-colors cursor-pointer ${
                              active
                                ? "bg-[#38bdf8]/15 text-[#7dd3fc] font-medium"
                                : "text-[#cfd6e8] hover:bg-[#1b1f2b]"
                            }`}
                          >
                            <Gamepad2 className="h-3.5 w-3.5 shrink-0 text-[#8b95b0]" />
                            <span className="truncate">
                              {rom.metadata?.title || rom.fileName}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Validation Status Badge (clickable) */}
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setIssuesOpen((v) => !v);
                setPreviewOpen(false);
                setReloadConfirmOpen(false);
              }}
              className="cursor-pointer focus:outline-none"
              title="Click to inspect validation details"
            >
              {issues.length === 0 ? (
                <Badge variant="emerald">
                  <CheckCircle2 className="h-3 w-3" />
                  Valid
                </Badge>
              ) : (
                <Badge variant={errorCount > 0 ? "rose" : "amber"}>
                  <AlertTriangle className="h-3 w-3" />
                  {issues.length} {issues.length === 1 ? "issue" : "issues"}
                </Badge>
              )}
            </button>

            {issuesOpen && (
              <div className="absolute right-0 top-8 z-40 w-[330px] rounded-lg border border-[#282e3f] bg-[#141720] p-3 shadow-2xl space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[#eef1f8]">
                    XML Validation
                  </span>
                  <button
                    type="button"
                    onClick={() => setIssuesOpen(false)}
                    className="text-[#8b95b0] hover:text-[#eef1f8] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {issues.length === 0 ? (
                  <p className="text-[11.5px] text-[#34d399]">
                    No schema or attribute issues detected.
                  </p>
                ) : (
                  <div className="max-h-56 overflow-y-auto space-y-1.5">
                    {issues.map((issue, idx) => (
                      <div
                        key={`${issue.path}-${idx}`}
                        className="rounded-md border border-[#282e3f] bg-[#0e1015] p-2 text-[11px]"
                      >
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <Badge
                            variant={
                              issue.severity === "error" ? "rose" : "amber"
                            }
                          >
                            {issue.severity}
                          </Badge>
                          <span className="font-mono-code text-[#8b95b0] truncate">
                            {issue.path}
                          </span>
                        </div>
                        <p className="text-[#cfd6e8]">{issue.message}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Reload button (inline confirmation when dirty) */}
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (dirty) {
                  setReloadConfirmOpen((v) => !v);
                  setPreviewOpen(false);
                  setIssuesOpen(false);
                } else {
                  void loadDocument(pathOverride);
                }
              }}
              title="Reload artwork.xml from disk"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Reload</span>
            </Button>

            {reloadConfirmOpen && (
              <div className="absolute right-0 top-9 z-40 w-[250px] rounded-lg border border-[#282e3f] bg-[#141720] p-3 shadow-2xl space-y-2.5">
                <p className="text-[11.5px] text-[#eef1f8]">
                  Discard unsaved changes and reload from disk?
                </p>
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setReloadConfirmOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => void loadDocument(pathOverride)}
                  >
                    Discard &amp; Reload
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Primary Save button */}
          <Button
            variant="primary"
            size="sm"
            disabled={saving || !doc}
            onClick={() => void handleSave()}
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "Saving…" : "Save artwork.xml"}</span>
            {dirty && (
              <span
                className="ml-0.5 h-1.5 w-1.5 rounded-full bg-[#0e1015]"
                title="Unsaved changes"
              />
            )}
          </Button>
        </div>
      </header>

      {/* ==================================================================== */}
      {/* Main Studio Body                                                     */}
      {/* ==================================================================== */}
      {!doc ? (
        <div className="flex-1 flex items-center justify-center p-8">
          <EmptyState
            icon={<Layers className="h-5 w-5" />}
            title="No artwork.xml loaded"
            description="Browse for an artwork.xml file or reload the default Skyscraper configuration."
            action={
              <Button
                variant="primary"
                onClick={() => void loadDocument(pathOverride)}
              >
                Reload Default
              </Button>
            }
          />
        </div>
      ) : viewMode === "xml" ? (
        /* ================================================================== */
        /* 5. Raw XML Mode (Split-Screen Editor + Live Preview)               */
        /* ================================================================== */
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#282e3f]">
          <div className="flex flex-col min-h-0 bg-[#0e1015]">
            <div className="flex items-center justify-between px-4 py-2 border-b border-[#282e3f] bg-[#141720]/80">
              <div className="flex items-center gap-2">
                <Code2 className="h-3.5 w-3.5 text-[#38bdf8]" />
                <span className="text-[12px] font-semibold text-[#eef1f8]">
                  artwork.xml Source
                </span>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleApplyXml()}
              >
                Apply XML
              </Button>
            </div>

            {xmlParseError && (
              <div className="px-4 py-2 bg-[#f43f5e]/12 border-b border-[#f43f5e]/30 text-[11.5px] text-[#fb7185] flex items-start gap-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span className="font-mono-code break-all">{xmlParseError}</span>
              </div>
            )}

            <textarea
              value={rawXml}
              onChange={(e) => {
                setRawXml(e.target.value);
                setDirty(true);
              }}
              spellCheck={false}
              className="flex-1 w-full resize-none bg-[#0e1015] p-4 font-mono-code text-[12px] leading-relaxed text-[#dbe3f5] focus:outline-none"
            />
          </div>

          <div className="flex flex-col min-h-0 bg-[#0b0d12]">
            <div className="flex items-center justify-between px-4 py-2 border-b border-[#282e3f] bg-[#141720]/80">
              <span className="text-[12px] font-semibold text-[#eef1f8]">
                Live Canvas Preview
              </span>
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {(doc.outputs ?? []).map((out) => (
                  <button
                    key={out.id}
                    type="button"
                    onClick={() => setSelectedOutputId(out.id)}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
                      activeOutput?.id === out.id
                        ? "bg-[#f59e0b]/20 text-[#fbbf24] border border-[#f59e0b]/40"
                        : "bg-[#1b1f2b] text-[#9aa4bd] border border-[#282e3f] hover:text-[#eef1f8]"
                    }`}
                  >
                    {friendlyOutputLabel(out)}
                  </button>
                ))}
              </div>
            </div>

            <div
              ref={stageContainerRef}
              className="flex-1 min-h-0 overflow-auto flex items-center justify-center p-6"
            >
              {activeOutput ? (
                <div
                  className="rounded-md border border-[#282e3f] shadow-2xl overflow-hidden"
                  style={stageBackdropStyle}
                >
                  <canvas
                    ref={canvasRef}
                    style={{
                      width: `${Math.round(canvasDims.width * effectiveZoom)}px`,
                      height: `${Math.round(canvasDims.height * effectiveZoom)}px`,
                      display: "block",
                    }}
                  />
                </div>
              ) : (
                <p className="text-[12px] text-[#8b95b0]">
                  Add an &lt;output&gt; element to preview artwork.
                </p>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* ================================================================== */
        /* Visual Studio Mode (3-Pane Layout)                                 */
        /* ================================================================== */
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* ---------------------------------------------------------------- */}
          {/* 2. Left Studio Pane (Styles | Layers)                            */}
          {/* ---------------------------------------------------------------- */}
          <aside className="w-[296px] shrink-0 border-r border-[#282e3f] bg-[#141720] flex flex-col overflow-hidden">
            {/* Top segmented tabs */}
            <div className="p-2.5 border-b border-[#282e3f]">
              <div className="grid grid-cols-2 rounded-lg border border-[#282e3f] bg-[#0e1015] p-0.5">
                <button
                  type="button"
                  onClick={() => setLeftTab("styles")}
                  className={`flex items-center justify-center gap-1.5 rounded-md h-7 text-[12px] font-medium transition-colors cursor-pointer ${
                    leftTab === "styles"
                      ? "bg-[#1b1f2b] text-[#eef1f8] shadow-sm"
                      : "text-[#8b95b0] hover:text-[#eef1f8]"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#f59e0b]" />
                  <span>Styles</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab("layers")}
                  className={`flex items-center justify-center gap-1.5 rounded-md h-7 text-[12px] font-medium transition-colors cursor-pointer ${
                    leftTab === "layers"
                      ? "bg-[#1b1f2b] text-[#eef1f8] shadow-sm"
                      : "text-[#8b95b0] hover:text-[#eef1f8]"
                  }`}
                >
                  <Layers className="h-3.5 w-3.5 text-[#38bdf8]" />
                  <span>Layers</span>
                  <span className="rounded-full bg-[#252b3b] px-1.5 py-0 text-[10px] font-semibold text-[#cfd6e8]">
                    {activeLayerCount}
                  </span>
                </button>
              </div>
            </div>

            {leftTab === "styles" ? (
              /* -------------------- Styles Tab (Visual Preset Gallery) ---- */
              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                {miximagePresets.length > 0 && (
                  <PresetSection
                    title="Recommended Miximages"
                    presets={miximagePresets}
                    thumbnails={presetThumbnails}
                    activePresetId={activePresetId}
                    onSelect={(p) => void handleApplyPreset(p)}
                  />
                )}

                {minimalPresets.length > 0 && (
                  <PresetSection
                    title="Clean & Minimal"
                    presets={minimalPresets}
                    thumbnails={presetThumbnails}
                    activePresetId={activePresetId}
                    onSelect={(p) => void handleApplyPreset(p)}
                  />
                )}

                {officialPresets.length > 0 && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setOfficialExpanded((v) => !v)}
                      className="w-full flex items-center justify-between rounded-md border border-[#282e3f] bg-[#1b1f2b]/70 px-2.5 py-1.5 text-left hover:bg-[#1b1f2b] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5">
                        {officialExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 text-[#8b95b0]" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 text-[#8b95b0]" />
                        )}
                        <span className="text-[11.5px] font-semibold text-[#eef1f8]">
                          Official Skyscraper Templates
                        </span>
                      </div>
                      <Badge variant="default">
                        {officialPresets.length} templates
                      </Badge>
                    </button>

                    {officialExpanded && (
                      <div className="space-y-2">
                        {officialPresets.map((preset) => (
                          <PresetCard
                            key={preset.id}
                            preset={preset}
                            thumbUrl={presetThumbnails[preset.id]}
                            active={activePresetId === preset.id}
                            onClick={() => void handleApplyPreset(preset)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {presets.length === 0 && (
                  <p className="text-center text-[12px] text-[#8b95b0] py-8">
                    Loading preset styles…
                  </p>
                )}
              </div>
            ) : (
              /* -------------------- Layers Tab (Friendly Element Stack) --- */
              <div className="flex-1 min-h-0 flex flex-col">
                {/* Quick Add Element Grid */}
                <div className="p-3 border-b border-[#282e3f] space-y-1.5">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#8b95b0]">
                    Quick Add Element
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <QuickAddButton
                      label="+ Screenshot"
                      disabled={!activeOutput}
                      onClick={() => handleQuickAddElement("screenshot")}
                    />
                    <QuickAddButton
                      label="+ 3D Box"
                      disabled={!activeOutput}
                      onClick={() => handleQuickAddElement("box3d")}
                    />
                    <QuickAddButton
                      label="+ Flat Cover"
                      disabled={!activeOutput}
                      onClick={() => handleQuickAddElement("cover")}
                    />
                    <QuickAddButton
                      label="+ Game Logo"
                      disabled={!activeOutput}
                      onClick={() => handleQuickAddElement("wheel")}
                    />
                    <QuickAddButton
                      label="+ Marquee"
                      disabled={!activeOutput}
                      onClick={() => handleQuickAddElement("marquee")}
                    />
                    <QuickAddButton
                      label="+ Blurred BG"
                      disabled={!activeOutput}
                      onClick={() => handleQuickAddElement("blurredbg")}
                    />
                  </div>
                </div>

                {/* Layer Stack */}
                <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
                  {!activeOutput || (activeOutput.layers ?? []).length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[#282e3f] bg-[#0e1015]/60 p-4 text-center text-[11.5px] text-[#8b95b0]">
                      No layers in this output yet. Use the quick add buttons above to build your composition.
                    </div>
                  ) : (
                    (activeOutput.layers ?? []).map((layer, index, arr) => (
                      <LayerStackItem
                        key={layer.id}
                        layer={layer}
                        index={index}
                        total={arr.length}
                        selectedId={selectedNode?.id ?? null}
                        outputId={activeOutput.id}
                        onSelect={(id) =>
                          setSelectedNode({
                            kind: "layer",
                            id,
                            outputId: activeOutput.id,
                          })
                        }
                        onMoveUp={() => handleMoveLayerInOutput(index, -1)}
                        onMoveDown={() => handleMoveLayerInOutput(index, 1)}
                        onDuplicate={() => handleDuplicateLayerInOutput(index)}
                        onDelete={() => handleDeleteLayerInOutput(index)}
                      />
                    ))
                  )}
                </div>
              </div>
            )}
          </aside>

          {/* ---------------------------------------------------------------- */}
          {/* 3. Center Live Canvas Stage                                      */}
          {/* ---------------------------------------------------------------- */}
          <main className="flex-1 min-w-0 flex flex-col bg-[#0b0d12] overflow-hidden">
            {/* Output Tabs Strip */}
            <div className="px-4 py-2 border-b border-[#282e3f] bg-[#141720]/70 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto">
                {(doc.outputs ?? []).map((out) => {
                  const isActiveOutput = activeOutput?.id === out.id;
                  const isOutputSelected =
                    selectedNode?.kind === "output" && selectedNode.id === out.id;
                  return (
                    <div key={out.id} className="flex items-center">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedOutputId(out.id);
                          setSelectedNode({
                            kind: "output",
                            id: out.id,
                            outputId: out.id,
                          });
                        }}
                        title="Click to switch output and inspect output canvas properties"
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium whitespace-nowrap transition-colors cursor-pointer border ${
                          isOutputSelected
                            ? "bg-[#f59e0b]/20 text-[#fbbf24] border-[#f59e0b]/50"
                            : isActiveOutput
                              ? "bg-[#1b1f2b] text-[#eef1f8] border-[#f59e0b]/35"
                              : "bg-[#0e1015] text-[#8b95b0] border-[#282e3f] hover:text-[#eef1f8]"
                        }`}
                      >
                        <Monitor className="h-3 w-3 text-[#f59e0b]" />
                        <span>{friendlyOutputLabel(out)}</span>
                      </button>
                      {(doc.outputs?.length ?? 0) > 1 && isActiveOutput && (
                        <button
                          type="button"
                          onClick={() => handleDeleteOutput(out.id)}
                          title="Delete this output"
                          className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded text-[#8b95b0] hover:bg-[#f43f5e]/15 hover:text-[#fb7185] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}

                {/* + Output dropdown */}
                <div className="relative" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => setAddOutputMenuOpen((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md border border-dashed border-[#353d52] bg-[#0e1015]/70 px-2 py-1 text-[11px] font-medium text-[#9aa4bd] hover:border-[#f59e0b]/50 hover:text-[#eef1f8] cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Output</span>
                  </button>
                  {addOutputMenuOpen && (
                    <div className="absolute left-0 top-8 z-30 w-40 rounded-md border border-[#282e3f] bg-[#141720] p-1 shadow-xl">
                      {OUTPUT_TYPES.map((type) => (
                        <button
                          key={type}
                          type="button"
                          onClick={() => handleAddOutput(type)}
                          className="w-full rounded px-2.5 py-1.5 text-left text-[11.5px] capitalize text-[#eef1f8] hover:bg-[#1b1f2b] cursor-pointer"
                        >
                          {type}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Quick Canvas Size pill selector */}
              {activeOutput && (
                <div className="flex items-center gap-1 shrink-0">
                  <span className="text-[10.5px] text-[#6d7794] mr-1 hidden xl:inline">
                    Canvas:
                  </span>
                  {CANVAS_SIZE_PRESETS.map((sz) => {
                    const active =
                      activeOutput.width === sz.width &&
                      activeOutput.height === sz.height;
                    return (
                      <button
                        key={sz.label}
                        type="button"
                        onClick={() => {
                          mutateDoc((prev) =>
                            updateOutputInDoc(prev, activeOutput.id, (o) => ({
                              ...o,
                              width: sz.width,
                              height: sz.height,
                            }))
                          );
                        }}
                        className={`rounded px-1.5 py-0.5 font-mono-code text-[10.5px] transition-colors cursor-pointer border ${
                          active
                            ? "border-[#f59e0b]/50 bg-[#f59e0b]/15 text-[#fbbf24]"
                            : "border-[#282e3f] bg-[#0e1015] text-[#8b95b0] hover:text-[#eef1f8]"
                        }`}
                      >
                        {sz.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Stage Viewport */}
            <div
              ref={stageContainerRef}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              onPointerCancel={handleStagePointerUp}
              className="flex-1 min-h-0 relative overflow-auto flex items-center justify-center p-6 select-none"
            >
              {activeOutput ? (
                <div
                  className="relative rounded-sm border border-[#282e3f] shadow-2xl"
                  style={{
                    ...stageBackdropStyle,
                    width: `${Math.round(canvasDims.width * effectiveZoom)}px`,
                    height: `${Math.round(canvasDims.height * effectiveZoom)}px`,
                  }}
                >
                  <canvas
                    ref={canvasRef}
                    onPointerDown={handleCanvasPointerDown}
                    style={{
                      width: "100%",
                      height: "100%",
                      display: "block",
                      cursor: "default",
                    }}
                  />

                  {/* Selection Box, 4-Corner Resize Handles, and Smart Snap Guides */}
                  {showGuides && (
                    <div className="pointer-events-none absolute inset-0 overflow-visible">
                      {/* Smart snap guide lines */}
                      {snapGuides.x !== undefined && (
                        <div
                          className="absolute top-0 bottom-0 border-l border-dashed border-[#f59e0b]"
                          style={{ left: `${snapGuides.x * effectiveZoom}px` }}
                        />
                      )}
                      {snapGuides.y !== undefined && (
                        <div
                          className="absolute left-0 right-0 border-t border-dashed border-[#f59e0b]"
                          style={{ top: `${snapGuides.y * effectiveZoom}px` }}
                        />
                      )}

                      {/* Selected layer bounding box + 4-corner handles */}
                      {selectedBox && (
                        <div
                          className="absolute border border-[#f59e0b] shadow-[0_0_0_1px_rgba(14,16,21,0.7)]"
                          style={{
                            left: `${selectedBox.x * effectiveZoom}px`,
                            top: `${selectedBox.y * effectiveZoom}px`,
                            width: `${Math.max(2, selectedBox.width * effectiveZoom)}px`,
                            height: `${Math.max(2, selectedBox.height * effectiveZoom)}px`,
                          }}
                        >
                          {(
                            [
                              {
                                id: "nw" as const,
                                pos: "-top-1.5 -left-1.5",
                                cursor: "nwse-resize",
                              },
                              {
                                id: "ne" as const,
                                pos: "-top-1.5 -right-1.5",
                                cursor: "nesw-resize",
                              },
                              {
                                id: "sw" as const,
                                pos: "-bottom-1.5 -left-1.5",
                                cursor: "nesw-resize",
                              },
                              {
                                id: "se" as const,
                                pos: "-bottom-1.5 -right-1.5",
                                cursor: "nwse-resize",
                              },
                            ] as const
                          ).map((h) => (
                            <div
                              key={h.id}
                              onPointerDown={(e) =>
                                handleResizeHandlePointerDown(
                                  e,
                                  h.id,
                                  selectedBox
                                )
                              }
                              style={{ cursor: h.cursor }}
                              className={`pointer-events-auto absolute ${h.pos} h-3 w-3 rounded-[2px] border border-[#f59e0b] bg-[#ffffff] shadow-sm hover:scale-110 transition-transform`}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <EmptyState
                  icon={<Monitor className="h-5 w-5" />}
                  title="No outputs in artwork.xml"
                  description="Add an output canvas to begin composing your artwork."
                  action={
                    <Button
                      variant="primary"
                      onClick={() => handleAddOutput("screenshot")}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Screenshot Output
                    </Button>
                  }
                />
              )}
            </div>

            {/* Bottom Stage Footer Bar */}
            <footer className="px-4 py-2 border-t border-[#282e3f] bg-[#141720]/70 flex items-center justify-between gap-2 text-[11px] shrink-0">
              {/* Left: Backdrop switcher + Guides toggle */}
              <div className="flex items-center gap-2">
                <div className="flex items-center rounded border border-[#282e3f] bg-[#0e1015] p-0.5">
                  {(
                    [
                      { value: "checker", label: "Checker" },
                      { value: "dark", label: "Dark" },
                      { value: "light", label: "Light" },
                    ] as const
                  ).map((b) => (
                    <button
                      key={b.value}
                      type="button"
                      onClick={() => setBackdropMode(b.value)}
                      className={`rounded px-2 py-0.5 text-[10.5px] font-medium cursor-pointer transition-colors ${
                        backdropMode === b.value
                          ? "bg-[#1b1f2b] text-[#eef1f8]"
                          : "text-[#8b95b0] hover:text-[#eef1f8]"
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setShowGuides((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10.5px] font-medium cursor-pointer transition-colors ${
                    showGuides
                      ? "border-[#f59e0b]/45 bg-[#f59e0b]/12 text-[#fbbf24]"
                      : "border-[#282e3f] bg-[#0e1015] text-[#8b95b0] hover:text-[#eef1f8]"
                  }`}
                >
                  <Grid className="h-3 w-3" />
                  Guides
                </button>
              </div>

              {/* Center: Helpful Tip */}
              <div className="hidden lg:block text-[#7e87a1] truncate">
                Drag to move · Drag corners to resize · Arrow keys to nudge · Shift disables snap
              </div>

              {/* Right: Zoom Controls */}
              <div className="flex items-center rounded border border-[#282e3f] bg-[#0e1015] p-0.5">
                {(
                  [
                    { value: "fit" as const, label: "Fit" },
                    { value: 0.5 as const, label: "50%" },
                    { value: 1 as const, label: "100%" },
                    { value: 1.5 as const, label: "150%" },
                  ] as const
                ).map((z) => (
                  <button
                    key={String(z.value)}
                    type="button"
                    onClick={() => setZoomMode(z.value)}
                    className={`rounded px-2 py-0.5 font-mono-code text-[10.5px] font-medium cursor-pointer transition-colors ${
                      zoomMode === z.value
                        ? "bg-[#1b1f2b] text-[#fbbf24]"
                        : "text-[#8b95b0] hover:text-[#eef1f8]"
                    }`}
                  >
                    {z.label}
                  </button>
                ))}
              </div>
            </footer>
          </main>

          {/* ---------------------------------------------------------------- */}
          {/* 4. Right Property Inspector                                      */}
          {/* ---------------------------------------------------------------- */}
          <aside className="w-[312px] shrink-0 border-l border-[#282e3f] bg-[#141720] flex flex-col overflow-hidden">
            {/* Header segmented switch: Simple | Pro (All 16 FX) */}
            <div className="p-2.5 border-b border-[#282e3f]">
              <div className="grid grid-cols-2 rounded-lg border border-[#282e3f] bg-[#0e1015] p-0.5">
                <button
                  type="button"
                  onClick={() => setInspectorMode("simple")}
                  className={`h-7 rounded-md text-[12px] font-medium transition-colors cursor-pointer ${
                    inspectorMode === "simple"
                      ? "bg-[#1b1f2b] text-[#eef1f8] shadow-sm"
                      : "text-[#8b95b0] hover:text-[#eef1f8]"
                  }`}
                >
                  Simple
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorMode("pro")}
                  className={`h-7 rounded-md text-[12px] font-medium transition-colors cursor-pointer ${
                    inspectorMode === "pro"
                      ? "bg-[#1b1f2b] text-[#fbbf24] shadow-sm"
                      : "text-[#8b95b0] hover:text-[#eef1f8]"
                  }`}
                >
                  Pro (All 16 FX)
                </button>
              </div>
            </div>

            {/* Scrollable inspector body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {selectedEffectInfo ? (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedNode({
                        kind: "layer",
                        id: selectedEffectInfo.parentLayerId,
                        outputId: selectedEffectInfo.outputId,
                      })
                    }
                    className="text-[11px] font-medium text-[#38bdf8] hover:underline cursor-pointer"
                  >
                    ← Back to parent layer
                  </button>
                  <EffectInspector
                    effect={selectedEffectInfo.effect}
                    resources={availableResources}
                    onChange={(nextFx) =>
                      mutateDoc((prev) =>
                        updateEffectInDoc(
                          prev,
                          selectedEffectInfo.effect.id,
                          () => nextFx
                        )
                      )
                    }
                  />
                </div>
              ) : selectedLayerInfo ? (
                inspectorMode === "simple" ? (
                  <SimpleLayerInspector
                    layer={selectedLayerInfo.layer}
                    resources={availableResources}
                    onChange={(nextLayer) =>
                      mutateDoc((prev) =>
                        updateLayerInDoc(
                          prev,
                          selectedLayerInfo.layer.id,
                          () => nextLayer
                        )
                      )
                    }
                  />
                ) : (
                  <ProLayerInspector
                    layer={selectedLayerInfo.layer}
                    outputId={selectedLayerInfo.outputId}
                    resources={availableResources}
                    fxMenuOpen={fxMenuOpen}
                    setFxMenuOpen={setFxMenuOpen}
                    onSelectNode={(node) => setSelectedNode(node)}
                    onChange={(nextLayer) =>
                      mutateDoc((prev) =>
                        updateLayerInDoc(
                          prev,
                          selectedLayerInfo.layer.id,
                          () => nextLayer
                        )
                      )
                    }
                  />
                )
              ) : activeOutput ? (
                <OutputInspector
                  output={activeOutput}
                  resources={availableResources}
                  onChange={(nextOut) =>
                    mutateDoc((prev) =>
                      updateOutputInDoc(prev, activeOutput.id, () => nextOut)
                    )
                  }
                />
              ) : (
                <p className="text-[12px] text-[#8b95b0]">
                  Select an output or layer to edit its properties.
                </p>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

/* ========================================================================== */
/* Subcomponents                                                              */
/* ========================================================================== */

function PresetSection({
  title,
  presets,
  thumbnails,
  activePresetId,
  onSelect,
}: {
  title: string;
  presets: Preset[];
  thumbnails: Record<string, string>;
  activePresetId: string | null;
  onSelect: (preset: Preset) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#8b95b0]">
        {title}
      </div>
      <div className="space-y-2">
        {presets.map((preset) => (
          <PresetCard
            key={preset.id}
            preset={preset}
            thumbUrl={thumbnails[preset.id]}
            active={activePresetId === preset.id}
            onClick={() => onSelect(preset)}
          />
        ))}
      </div>
    </div>
  );
}

function PresetCard({
  preset,
  thumbUrl,
  active,
  onClick,
}: {
  preset: Preset;
  thumbUrl?: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full text-left rounded-lg border overflow-hidden transition-all cursor-pointer ${
        active
          ? "border-[#f59e0b] bg-[#f59e0b]/10 ring-1 ring-[#f59e0b]/40"
          : "border-[#282e3f] bg-[#1b1f2b]/70 hover:border-[#3d465f] hover:bg-[#1b1f2b]"
      }`}
    >
      <div
        className="w-full h-[112px] flex items-center justify-center p-2 border-b border-[#282e3f]/70"
        style={CHECKER_STYLE}
      >
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={preset.name}
            className="max-h-full max-w-full object-contain drop-shadow"
          />
        ) : (
          <div className="text-[11px] text-[#6d7794]">Rendering preview…</div>
        )}
      </div>
      <div className="p-2.5 space-y-1">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[12px] font-semibold text-[#eef1f8] truncate">
            {preset.name}
          </span>
          {preset.badge && (
            <Badge variant={active ? "amber" : "default"}>{preset.badge}</Badge>
          )}
        </div>
        {preset.description && (
          <p className="text-[11px] text-[#8b95b0] truncate">
            {preset.description}
          </p>
        )}
      </div>
    </button>
  );
}

function QuickAddButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="h-7 rounded-md border border-[#282e3f] bg-[#1b1f2b] px-2 text-[11.5px] font-medium text-[#eef1f8] hover:border-[#f59e0b]/50 hover:bg-[#232838] disabled:opacity-40 cursor-pointer transition-colors text-left truncate"
    >
      {label}
    </button>
  );
}

function LayerStackItem({
  layer,
  index,
  total,
  selectedId,
  outputId,
  onSelect,
  onMoveUp,
  onMoveDown,
  onDuplicate,
  onDelete,
}: {
  layer: LayerNode;
  index: number;
  total: number;
  selectedId: string | null;
  outputId: string;
  onSelect: (id: string) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const selected = selectedId === layer.id;
  const effects = getLayerEffects(layer);
  const nestedLayers = (layer.children ?? [])
    .filter((ch): ch is ChildItem & { layer: LayerNode } => ch.kind === "layer" && !!ch.layer)
    .map((ch) => ch.layer);

  return (
    <div className="space-y-1">
      <div
        onClick={() => onSelect(layer.id)}
        className={`group rounded-md border px-2.5 py-2 transition-colors cursor-pointer ${
          selected
            ? "border-[#f59e0b]/60 bg-[#f59e0b]/12"
            : "border-[#282e3f] bg-[#0e1015]/80 hover:border-[#3b435c] hover:bg-[#1b1f2b]/70"
        }`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="min-w-0 flex items-center gap-1.5">
            <Layers
              className={`h-3.5 w-3.5 shrink-0 ${
                selected ? "text-[#f59e0b]" : "text-[#38bdf8]"
              }`}
            />
            <span className="text-[12px] font-medium text-[#eef1f8] truncate">
              {friendlyLayerTitle(layer)}
            </span>
          </div>

          <div
            className={`flex items-center gap-0.5 shrink-0 ${
              selected ? "opacity-100" : "opacity-0 group-hover:opacity-100"
            } transition-opacity`}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={index === 0}
              onClick={onMoveUp}
              title="Move Up (earlier in render order)"
              className="h-5 w-5 inline-flex items-center justify-center rounded text-[#9aa4bd] hover:bg-[#252b3b] hover:text-[#eef1f8] disabled:opacity-30 cursor-pointer"
            >
              <ArrowUp className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={index >= total - 1}
              onClick={onMoveDown}
              title="Move Down (later in render order)"
              className="h-5 w-5 inline-flex items-center justify-center rounded text-[#9aa4bd] hover:bg-[#252b3b] hover:text-[#eef1f8] disabled:opacity-30 cursor-pointer"
            >
              <ArrowDown className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={onDuplicate}
              title="Duplicate layer"
              className="h-5 w-5 inline-flex items-center justify-center rounded text-[#9aa4bd] hover:bg-[#252b3b] hover:text-[#eef1f8] cursor-pointer"
            >
              <Copy className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={onDelete}
              title="Delete layer"
              className="h-5 w-5 inline-flex items-center justify-center rounded text-[#9aa4bd] hover:bg-[#f43f5e]/20 hover:text-[#fb7185] cursor-pointer"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>

        {effects.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {effects.map((fx) => (
              <span
                key={fx.id}
                className="rounded bg-[#1b1f2b] border border-[#282e3f] px-1.5 py-0 text-[10px] text-[#9aa4bd]"
              >
                {SIMPLE_EFFECT_CHIPS[fx.type] ?? fx.type}
              </span>
            ))}
          </div>
        )}
      </div>

      {nestedLayers.length > 0 && (
        <div className="pl-3 space-y-1 border-l border-[#282e3f] ml-2">
          {nestedLayers.map((child) => (
            <button
              key={child.id}
              type="button"
              onClick={() => onSelect(child.id)}
              data-output={outputId}
              className={`w-full flex items-center gap-1.5 rounded border px-2 py-1 text-left text-[11px] cursor-pointer ${
                selectedId === child.id
                  ? "border-[#f59e0b]/60 bg-[#f59e0b]/12 text-[#eef1f8]"
                  : "border-[#282e3f] bg-[#0e1015]/50 text-[#9aa4bd] hover:text-[#eef1f8]"
              }`}
            >
              <Layers className="h-3 w-3 shrink-0 text-[#38bdf8]" />
              <span className="truncate">{friendlyLayerTitle(child)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ========================================================================== */
/* Inspector Panels                                                           */
/* ========================================================================== */

function FieldLabel({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[11px] font-medium text-[#9aa4bd]">
          {label}
        </label>
        {hint && (
          <span className="font-mono-code text-[10px] text-[#6d7794]">
            {hint}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

function SimpleLayerInspector({
  layer,
  resources,
  onChange,
}: {
  layer: LayerNode;
  resources: string[];
  onChange: (next: LayerNode) => void;
}) {
  const opacity = layer.opacity ?? 100;
  const currentRes = (layer.resource ?? "").trim();
  const isStandardRes = RESOURCE_TILES.some((t) => t.value === currentRes);

  const gameboxFx = findLayerEffect(layer, "gamebox");
  const shadowFx = findLayerEffect(layer, "shadow");
  const roundedFx = findLayerEffect(layer, "rounded");
  const strokeFx = findLayerEffect(layer, "stroke");
  const scanlinesFx = findLayerEffect(layer, "scanlines");
  const blurFx = findLayerEffect(layer, "blur");
  const rotateFx = findLayerEffect(layer, "rotate");

  const snapRows = ["top", "middle", "bottom"] as const;
  const snapCols = ["left", "center", "right"] as const;
  const effAlign = layer.align || "left";
  const effValign = layer.valign || "top";

  return (
    <div className="space-y-5">
      {/* 1. Asset Source */}
      <div className="space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8b95b0]">
          Asset Source
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {RESOURCE_TILES.map((tile) => {
            const active = currentRes === tile.value;
            return (
              <button
                key={tile.value}
                type="button"
                onClick={() => onChange({ ...layer, resource: tile.value })}
                className={`h-8 rounded-md border text-[11.5px] font-medium transition-colors cursor-pointer ${
                  active
                    ? "border-[#f59e0b] bg-[#f59e0b]/15 text-[#fbbf24]"
                    : "border-[#282e3f] bg-[#0e1015] text-[#cfd6e8] hover:border-[#3d465f]"
                }`}
              >
                {tile.label}
              </button>
            );
          })}
        </div>

        {resources.length > 0 && (
          <FieldLabel label="Custom Resource File">
            <select
              value={isStandardRes ? "" : currentRes}
              onChange={(e) => {
                if (e.target.value) {
                  onChange({ ...layer, resource: e.target.value });
                }
              }}
              className={INPUT_CLS}
            >
              <option value="">Choose custom resource…</option>
              {resources.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </FieldLabel>
        )}
      </div>

      {/* 2. Position & Size */}
      <div className="space-y-3 pt-3 border-t border-[#282e3f]">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8b95b0]">
          Position &amp; Size
        </div>

        <div className="flex items-start gap-3">
          {/* 3x3 Visual Snap Grid */}
          <div className="space-y-1 shrink-0">
            <span className="block text-[10.5px] text-[#8b95b0]">Snap</span>
            <div className="grid grid-cols-3 gap-1 rounded-md border border-[#282e3f] bg-[#0e1015] p-1.5">
              {snapRows.map((valign) =>
                snapCols.map((align) => {
                  const active = effAlign === align && effValign === valign;
                  return (
                    <button
                      key={`${align}-${valign}`}
                      type="button"
                      title={`Snap ${align} / ${valign}`}
                      onClick={() =>
                        onChange({
                          ...layer,
                          align,
                          valign,
                          x: 0,
                          y: 0,
                        })
                      }
                      className={`h-5 w-5 rounded-[3px] border transition-colors cursor-pointer flex items-center justify-center ${
                        active
                          ? "border-[#f59e0b] bg-[#f59e0b]"
                          : "border-[#282e3f] bg-[#1b1f2b] hover:border-[#4b5572]"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          active ? "bg-[#0e1015]" : "bg-[#6d7794]"
                        }`}
                      />
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* 2x2 numeric grid */}
          <div className="grid grid-cols-2 gap-1.5 flex-1 min-w-0">
            <FieldLabel label="X">
              <input
                type="number"
                value={layer.x ?? ""}
                placeholder="0"
                onChange={(e) =>
                  onChange({ ...layer, x: parseOptionalIntUndef(e.target.value) })
                }
                className={`${INPUT_CLS} font-mono-code`}
              />
            </FieldLabel>
            <FieldLabel label="Y">
              <input
                type="number"
                value={layer.y ?? ""}
                placeholder="0"
                onChange={(e) =>
                  onChange({ ...layer, y: parseOptionalIntUndef(e.target.value) })
                }
                className={`${INPUT_CLS} font-mono-code`}
              />
            </FieldLabel>
            <FieldLabel label="Width">
              <input
                type="number"
                min={1}
                value={layer.width ?? ""}
                placeholder="auto"
                onChange={(e) =>
                  onChange({
                    ...layer,
                    width: parseOptionalIntUndef(e.target.value),
                  })
                }
                className={`${INPUT_CLS} font-mono-code`}
              />
            </FieldLabel>
            <FieldLabel label="Height">
              <input
                type="number"
                min={1}
                value={layer.height ?? ""}
                placeholder="auto"
                onChange={(e) =>
                  onChange({
                    ...layer,
                    height: parseOptionalIntUndef(e.target.value),
                  })
                }
                className={`${INPUT_CLS} font-mono-code`}
              />
            </FieldLabel>
          </div>
        </div>

        <FieldLabel label="Opacity" hint={`${opacity}%`}>
          <input
            type="range"
            min={0}
            max={100}
            value={opacity}
            onChange={(e) =>
              onChange({ ...layer, opacity: parseInt(e.target.value, 10) })
            }
            className="w-full accent-[#f59e0b]"
          />
        </FieldLabel>
      </div>

      {/* 3. Quick Style Effects */}
      <div className="space-y-2 pt-3 border-t border-[#282e3f]">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8b95b0]">
          Quick Style Effects
        </div>

        {/* 3D Game Box */}
        <QuickEffectCard
          title="3D Game Box"
          checked={!!gameboxFx}
          onToggle={(on) =>
            onChange(
              toggleLayerEffect(layer, "gamebox", on, {
                side: "wheel",
                rotate: "90",
                sidescaling: "both",
              })
            )
          }
        >
          {gameboxFx && (
            <div className="grid grid-cols-2 gap-2 pt-2">
              <FieldLabel label="Spine Source">
                <select
                  value={gameboxFx.attrs?.side ?? "wheel"}
                  onChange={(e) =>
                    onChange(
                      updateLayerEffectAttr(layer, "gamebox", {
                        side: e.target.value,
                      })
                    )
                  }
                  className={INPUT_CLS}
                >
                  <option value="wheel">wheel</option>
                  <option value="cover">cover</option>
                  <option value="screenshot">screenshot</option>
                  <option value="marquee">marquee</option>
                </select>
              </FieldLabel>
              <FieldLabel label="Spine Rotate">
                <select
                  value={gameboxFx.attrs?.rotate ?? "90"}
                  onChange={(e) =>
                    onChange(
                      updateLayerEffectAttr(layer, "gamebox", {
                        rotate: e.target.value,
                      })
                    )
                  }
                  className={INPUT_CLS}
                >
                  <option value="0">0°</option>
                  <option value="90">90°</option>
                  <option value="270">270°</option>
                </select>
              </FieldLabel>
            </div>
          )}
        </QuickEffectCard>

        {/* Drop Shadow */}
        <QuickEffectCard
          title="Drop Shadow"
          checked={!!shadowFx}
          onToggle={(on) =>
            onChange(
              toggleLayerEffect(layer, "shadow", on, {
                distance: "6",
                softness: "8",
                opacity: "75",
              })
            )
          }
        >
          {shadowFx && (
            <div className="space-y-2.5 pt-2">
              <div className="grid grid-cols-3 gap-1">
                {[
                  { label: "Soft", d: "4", s: "6", o: "55" },
                  { label: "Medium", d: "6", s: "8", o: "75" },
                  { label: "Deep", d: "10", s: "14", o: "85" },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      onChange(
                        updateLayerEffectAttr(layer, "shadow", {
                          distance: preset.d,
                          softness: preset.s,
                          opacity: preset.o,
                        })
                      )
                    }
                    className="h-6 rounded border border-[#282e3f] bg-[#0e1015] text-[10.5px] text-[#cfd6e8] hover:border-[#f59e0b]/50 cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <SimpleSliderRow
                label="Distance"
                value={Number(shadowFx.attrs?.distance ?? 6)}
                min={0}
                max={40}
                suffix="px"
                onChange={(v) =>
                  onChange(
                    updateLayerEffectAttr(layer, "shadow", {
                      distance: String(v),
                    })
                  )
                }
              />
              <SimpleSliderRow
                label="Softness"
                value={Number(shadowFx.attrs?.softness ?? 8)}
                min={0}
                max={40}
                suffix="px"
                onChange={(v) =>
                  onChange(
                    updateLayerEffectAttr(layer, "shadow", {
                      softness: String(v),
                    })
                  )
                }
              />
              <SimpleSliderRow
                label="Opacity"
                value={Number(shadowFx.attrs?.opacity ?? 75)}
                min={0}
                max={100}
                suffix="%"
                onChange={(v) =>
                  onChange(
                    updateLayerEffectAttr(layer, "shadow", {
                      opacity: String(v),
                    })
                  )
                }
              />
            </div>
          )}
        </QuickEffectCard>

        {/* Rounded Corners */}
        <QuickEffectCard
          title="Rounded Corners"
          checked={!!roundedFx}
          onToggle={(on) =>
            onChange(
              toggleLayerEffect(layer, "rounded", on, { radius: "12" })
            )
          }
        >
          {roundedFx && (
            <div className="pt-2">
              <SimpleSliderRow
                label="Radius"
                value={Number(roundedFx.attrs?.radius ?? 12)}
                min={0}
                max={48}
                suffix="px"
                onChange={(v) =>
                  onChange(
                    updateLayerEffectAttr(layer, "rounded", {
                      radius: String(v),
                    })
                  )
                }
              />
            </div>
          )}
        </QuickEffectCard>

        {/* Border / Stroke */}
        <QuickEffectCard
          title="Border / Stroke"
          checked={!!strokeFx}
          onToggle={(on) =>
            onChange(
              toggleLayerEffect(layer, "stroke", on, {
                width: "4",
                color: "#ffffff",
              })
            )
          }
        >
          {strokeFx && (
            <div className="space-y-2 pt-2">
              <SimpleSliderRow
                label="Width"
                value={Number(strokeFx.attrs?.width ?? 4)}
                min={1}
                max={16}
                suffix="px"
                onChange={(v) =>
                  onChange(
                    updateLayerEffectAttr(layer, "stroke", { width: String(v) })
                  )
                }
              />
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={
                    /^#[0-9a-fA-F]{6}$/.test(strokeFx.attrs?.color ?? "")
                      ? (strokeFx.attrs?.color as string)
                      : "#ffffff"
                  }
                  onChange={(e) =>
                    onChange(
                      updateLayerEffectAttr(layer, "stroke", {
                        color: e.target.value,
                      })
                    )
                  }
                  className="h-7 w-9 cursor-pointer rounded border border-[#282e3f] bg-[#0e1015] p-0.5"
                />
                <input
                  type="text"
                  value={strokeFx.attrs?.color ?? ""}
                  placeholder="#ffffff"
                  onChange={(e) =>
                    onChange(
                      updateLayerEffectAttr(layer, "stroke", {
                        color: e.target.value,
                      })
                    )
                  }
                  spellCheck={false}
                  className={`${INPUT_CLS} h-7 font-mono-code`}
                />
              </div>
            </div>
          )}
        </QuickEffectCard>

        {/* CRT Scanlines */}
        <QuickEffectCard
          title="CRT Scanlines"
          checked={!!scanlinesFx}
          onToggle={(on) =>
            onChange(
              toggleLayerEffect(layer, "scanlines", on, {
                opacity: "65",
                scale: "1",
                mode: "multiply",
              })
            )
          }
        >
          {scanlinesFx && (
            <div className="space-y-2 pt-2">
              <SimpleSliderRow
                label="Opacity"
                value={Number(scanlinesFx.attrs?.opacity ?? 65)}
                min={10}
                max={100}
                suffix="%"
                onChange={(v) =>
                  onChange(
                    updateLayerEffectAttr(layer, "scanlines", {
                      opacity: String(v),
                    })
                  )
                }
              />
              <SimpleSliderRow
                label="Scale"
                value={Number(scanlinesFx.attrs?.scale ?? 1)}
                min={0.5}
                max={2.0}
                step={0.1}
                suffix="×"
                onChange={(v) =>
                  onChange(
                    updateLayerEffectAttr(layer, "scanlines", {
                      scale: String(v),
                    })
                  )
                }
              />
            </div>
          )}
        </QuickEffectCard>

        {/* Blur */}
        <QuickEffectCard
          title="Blur"
          checked={!!blurFx}
          onToggle={(on) =>
            onChange(toggleLayerEffect(layer, "blur", on, { softness: "10" }))
          }
        >
          {blurFx && (
            <div className="pt-2">
              <SimpleSliderRow
                label="Softness"
                value={Number(blurFx.attrs?.softness ?? 10)}
                min={1}
                max={30}
                suffix="px"
                onChange={(v) =>
                  onChange(
                    updateLayerEffectAttr(layer, "blur", {
                      softness: String(v),
                    })
                  )
                }
              />
            </div>
          )}
        </QuickEffectCard>

        {/* Tilt / Rotate */}
        <QuickEffectCard
          title="Tilt / Rotate"
          checked={!!rotateFx}
          onToggle={(on) =>
            onChange(
              toggleLayerEffect(layer, "rotate", on, {
                degrees: "8",
                axis: "z",
              })
            )
          }
        >
          {rotateFx && (
            <div className="space-y-2 pt-2">
              <SimpleSliderRow
                label="Degrees"
                value={Number(rotateFx.attrs?.degrees ?? 8)}
                min={-45}
                max={45}
                suffix="°"
                onChange={(v) =>
                  onChange(
                    updateLayerEffectAttr(layer, "rotate", {
                      degrees: String(v),
                    })
                  )
                }
              />
              <div className="grid grid-cols-3 gap-1">
                {(["z", "x", "y"] as const).map((axis) => {
                  const active = (rotateFx.attrs?.axis || "z") === axis;
                  return (
                    <button
                      key={axis}
                      type="button"
                      onClick={() =>
                        onChange(
                          updateLayerEffectAttr(layer, "rotate", { axis })
                        )
                      }
                      className={`h-6 rounded border text-[11px] uppercase font-mono-code cursor-pointer ${
                        active
                          ? "border-[#f59e0b]/60 bg-[#f59e0b]/15 text-[#fbbf24]"
                          : "border-[#282e3f] bg-[#0e1015] text-[#8b95b0]"
                      }`}
                    >
                      Axis {axis}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </QuickEffectCard>
      </div>
    </div>
  );
}

function QuickEffectCard({
  title,
  checked,
  onToggle,
  children,
}: {
  title: string;
  checked: boolean;
  onToggle: (next: boolean) => void;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-lg border px-3 py-2 transition-colors ${
        checked
          ? "border-[#f59e0b]/40 bg-[#1b1f2b]/90"
          : "border-[#282e3f] bg-[#0e1015]/60"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-[#eef1f8]">{title}</span>
        <Toggle checked={checked} onChange={onToggle} />
      </div>
      {children}
    </div>
  );
}

function SimpleSliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  suffix = "",
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (next: number) => void;
}) {
  const safeVal = Number.isFinite(value) ? value : min;
  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between text-[10.5px]">
        <span className="text-[#8b95b0]">{label}</span>
        <span className="font-mono-code text-[#cfd6e8]">
          {safeVal}
          {suffix}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={safeVal}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[#f59e0b]"
      />
    </div>
  );
}

function ProLayerInspector({
  layer,
  outputId,
  resources,
  fxMenuOpen,
  setFxMenuOpen,
  onSelectNode,
  onChange,
}: {
  layer: LayerNode;
  outputId: string;
  resources: string[];
  fxMenuOpen: boolean;
  setFxMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onSelectNode: (node: SelectedNode) => void;
  onChange: (next: LayerNode) => void;
}) {
  const opacity = layer.opacity ?? 100;
  const children = layer.children ?? [];

  const handleAddEffect = (entry: EffectCatalogEntry) => {
    const newFx: Effect = {
      id: nextClientId("fx"),
      type: entry.type,
      attrs: entry.defaultAttrs(resources),
    };
    onChange({
      ...layer,
      children: [...children, { kind: "effect", effect: newFx }],
    });
    setFxMenuOpen(false);
  };

  const handleAddNestedLayer = () => {
    const nested: LayerNode = {
      id: nextClientId("layer"),
      resource: "screenshot",
      align: "center",
      valign: "middle",
      children: [],
    };
    onChange({
      ...layer,
      children: [...children, { kind: "layer", layer: nested }],
    });
    onSelectNode({ kind: "layer", id: nested.id, outputId });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between pb-2 border-b border-[#282e3f]">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#38bdf8]" />
          <h3 className="text-[13px] font-semibold text-[#eef1f8]">
            Layer Attributes
          </h3>
        </div>
        <Badge variant="sky">&lt;layer&gt;</Badge>
      </div>

      <ResourceFileSelect
        label="Resource"
        value={layer.resource ?? ""}
        resources={resources}
        allowPresets
        allowEmpty
        onChange={(resource) => onChange({ ...layer, resource })}
      />

      <div className="grid grid-cols-2 gap-2">
        <FieldLabel label="X">
          <input
            type="number"
            value={layer.x ?? ""}
            placeholder="0"
            onChange={(e) =>
              onChange({ ...layer, x: parseOptionalIntUndef(e.target.value) })
            }
            className={`${INPUT_CLS} font-mono-code`}
          />
        </FieldLabel>
        <FieldLabel label="Y">
          <input
            type="number"
            value={layer.y ?? ""}
            placeholder="0"
            onChange={(e) =>
              onChange({ ...layer, y: parseOptionalIntUndef(e.target.value) })
            }
            className={`${INPUT_CLS} font-mono-code`}
          />
        </FieldLabel>
        <FieldLabel label="Width">
          <input
            type="number"
            min={1}
            value={layer.width ?? ""}
            placeholder="auto"
            onChange={(e) =>
              onChange({
                ...layer,
                width: parseOptionalIntUndef(e.target.value),
              })
            }
            className={`${INPUT_CLS} font-mono-code`}
          />
        </FieldLabel>
        <FieldLabel label="Height">
          <input
            type="number"
            min={1}
            value={layer.height ?? ""}
            placeholder="auto"
            onChange={(e) =>
              onChange({
                ...layer,
                height: parseOptionalIntUndef(e.target.value),
              })
            }
            className={`${INPUT_CLS} font-mono-code`}
          />
        </FieldLabel>
      </div>

      <FieldLabel label="MPixels" hint="0 < mp < 256">
        <input
          type="number"
          step="0.05"
          min={0.01}
          max={255.99}
          value={layer.mpixels ?? ""}
          placeholder="auto"
          onChange={(e) =>
            onChange({
              ...layer,
              mpixels: parseOptionalFloatUndef(e.target.value),
            })
          }
          className={`${INPUT_CLS} font-mono-code`}
        />
      </FieldLabel>

      <div className="grid grid-cols-2 gap-2">
        <FieldLabel label="Align">
          <select
            value={layer.align ?? ""}
            onChange={(e) => onChange({ ...layer, align: e.target.value })}
            className={INPUT_CLS}
          >
            <option value="">Default (left)</option>
            <option value="left">left</option>
            <option value="center">center</option>
            <option value="right">right</option>
          </select>
        </FieldLabel>
        <FieldLabel label="VAlign">
          <select
            value={layer.valign ?? ""}
            onChange={(e) => onChange({ ...layer, valign: e.target.value })}
            className={INPUT_CLS}
          >
            <option value="">Default (top)</option>
            <option value="top">top</option>
            <option value="middle">middle</option>
            <option value="bottom">bottom</option>
          </select>
        </FieldLabel>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <FieldLabel label="Aspect">
          <select
            value={layer.aspect ?? ""}
            onChange={(e) => onChange({ ...layer, aspect: e.target.value })}
            className={INPUT_CLS}
          >
            {ASPECT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </FieldLabel>
        <FieldLabel label="Transform">
          <select
            value={layer.transform ?? ""}
            onChange={(e) => onChange({ ...layer, transform: e.target.value })}
            className={INPUT_CLS}
          >
            {TRANSFORM_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </FieldLabel>
      </div>

      <FieldLabel label="Blend Mode">
        <select
          value={layer.mode ?? ""}
          onChange={(e) => onChange({ ...layer, mode: e.target.value })}
          className={INPUT_CLS}
        >
          {BLEND_MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
      </FieldLabel>

      <FieldLabel label="Opacity" hint={`${opacity}%`}>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={0}
            max={100}
            value={opacity}
            onChange={(e) =>
              onChange({ ...layer, opacity: parseInt(e.target.value, 10) })
            }
            className="flex-1 accent-[#f59e0b]"
          />
          <input
            type="number"
            min={0}
            max={100}
            value={layer.opacity ?? ""}
            placeholder="100"
            onChange={(e) =>
              onChange({
                ...layer,
                opacity: parseOptionalIntUndef(e.target.value),
              })
            }
            className="h-7 w-14 rounded border border-[#282e3f] bg-[#0e1015] px-1.5 text-center font-mono-code text-[11.5px] text-[#eef1f8]"
          />
        </div>
      </FieldLabel>

      {/* Ordered Effects & Nested Layers */}
      <div className="pt-3 border-t border-[#282e3f] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8b95b0]">
            Effects &amp; Nested Layers
          </span>
          <div className="flex items-center gap-1">
            <div className="relative" onClick={(e) => e.stopPropagation()}>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setFxMenuOpen((v) => !v)}
              >
                <Plus className="h-3 w-3 text-[#f59e0b]" />
                <span>Add Effect</span>
              </Button>
              {fxMenuOpen && (
                <div className="absolute right-0 top-8 z-40 w-56 max-h-72 overflow-y-auto rounded-lg border border-[#282e3f] bg-[#141720] p-1 shadow-2xl">
                  {EFFECT_CATALOG.map((entry) => (
                    <button
                      key={entry.type}
                      type="button"
                      onClick={() => handleAddEffect(entry)}
                      className="w-full rounded px-2.5 py-1.5 text-left hover:bg-[#1b1f2b] cursor-pointer"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11.5px] font-medium text-[#eef1f8]">
                          {entry.label}
                        </span>
                        <span className="font-mono-code text-[10px] text-[#f59e0b]">
                          &lt;{entry.type}/&gt;
                        </span>
                      </div>
                      <div className="text-[10.5px] text-[#8b95b0]">
                        {entry.summary}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <Button
              variant="ghost"
              size="sm"
              onClick={handleAddNestedLayer}
              title="Add Nested Layer"
            >
              <Plus className="h-3 w-3 text-[#38bdf8]" />
              <span>Layer</span>
            </Button>
          </div>
        </div>

        {children.length === 0 ? (
          <p className="text-[11.5px] text-[#6d7794] rounded border border-dashed border-[#282e3f] p-3 text-center">
            No effects or nested layers.
          </p>
        ) : (
          <div className="space-y-2">
            {children.map((ch, idx) => {
              if (ch.kind === "layer" && ch.layer) {
                const nested = ch.layer;
                return (
                  <div
                    key={nested.id}
                    className="rounded-md border border-[#282e3f] bg-[#0e1015] p-2 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onSelectNode({
                          kind: "layer",
                          id: nested.id,
                          outputId,
                        })
                      }
                      className="flex items-center gap-1.5 min-w-0 text-left text-[11.5px] text-[#7dd3fc] hover:underline cursor-pointer"
                    >
                      <Layers className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        Nested: {friendlyLayerTitle(nested)}
                      </span>
                    </button>
                    <ChildControls
                      index={idx}
                      total={children.length}
                      onMoveUp={() =>
                        onChange({
                          ...layer,
                          children: moveInArray(children, idx, -1),
                        })
                      }
                      onMoveDown={() =>
                        onChange({
                          ...layer,
                          children: moveInArray(children, idx, 1),
                        })
                      }
                      onDelete={() =>
                        onChange({
                          ...layer,
                          children: children.filter((_, i) => i !== idx),
                        })
                      }
                    />
                  </div>
                );
              }

              if (ch.kind === "effect" && ch.effect) {
                const fx = ch.effect;
                return (
                  <div
                    key={fx.id}
                    className="rounded-md border border-[#282e3f] bg-[#0e1015] p-2.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant="amber">&lt;{fx.type}/&gt;</Badge>
                      <ChildControls
                        index={idx}
                        total={children.length}
                        onMoveUp={() =>
                          onChange({
                            ...layer,
                            children: moveInArray(children, idx, -1),
                          })
                        }
                        onMoveDown={() =>
                          onChange({
                            ...layer,
                            children: moveInArray(children, idx, 1),
                          })
                        }
                        onDelete={() =>
                          onChange({
                            ...layer,
                            children: children.filter((_, i) => i !== idx),
                          })
                        }
                      />
                    </div>
                    <EffectAttributeFields
                      effect={fx}
                      resources={resources}
                      onChange={(nextFx) =>
                        onChange({
                          ...layer,
                          children: children.map((item, i) =>
                            i === idx ? { kind: "effect", effect: nextFx } : item
                          ),
                        })
                      }
                    />
                  </div>
                );
              }

              return null;
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function ChildControls({
  index,
  total,
  onMoveUp,
  onMoveDown,
  onDelete,
}: {
  index: number;
  total: number;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex items-center gap-0.5 shrink-0">
      <button
        type="button"
        disabled={index === 0}
        onClick={onMoveUp}
        className="h-5 w-5 inline-flex items-center justify-center rounded text-[#8b95b0] hover:bg-[#1b1f2b] hover:text-[#eef1f8] disabled:opacity-30 cursor-pointer"
        title="Move up"
      >
        <ArrowUp className="h-3 w-3" />
      </button>
      <button
        type="button"
        disabled={index >= total - 1}
        onClick={onMoveDown}
        className="h-5 w-5 inline-flex items-center justify-center rounded text-[#8b95b0] hover:bg-[#1b1f2b] hover:text-[#eef1f8] disabled:opacity-30 cursor-pointer"
        title="Move down"
      >
        <ArrowDown className="h-3 w-3" />
      </button>
      <button
        type="button"
        onClick={onDelete}
        className="h-5 w-5 inline-flex items-center justify-center rounded text-[#8b95b0] hover:bg-[#f43f5e]/20 hover:text-[#fb7185] cursor-pointer"
        title="Delete"
      >
        <Trash2 className="h-3 w-3" />
      </button>
    </div>
  );
}

function OutputInspector({
  output,
  resources,
  onChange,
}: {
  output: OutputNode;
  resources: string[];
  onChange: (next: OutputNode) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between pb-2 border-b border-[#282e3f]">
        <div className="flex items-center gap-2">
          <Monitor className="h-4 w-4 text-[#f59e0b]" />
          <h3 className="text-[13px] font-semibold text-[#eef1f8]">
            Output Canvas
          </h3>
        </div>
        <Badge variant="amber">&lt;output&gt;</Badge>
      </div>

      <FieldLabel label="Output Type">
        <select
          value={output.type}
          onChange={(e) => onChange({ ...output, type: e.target.value })}
          className={INPUT_CLS}
        >
          {OUTPUT_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </FieldLabel>

      <ResourceFileSelect
        label="Fallback Resource (optional)"
        value={output.resource ?? ""}
        resources={resources}
        allowPresets
        allowEmpty
        onChange={(resource) => onChange({ ...output, resource })}
      />

      <div className="space-y-1.5">
        <span className="block text-[11px] font-medium text-[#9aa4bd]">
          Canvas Size Presets
        </span>
        <div className="flex flex-wrap gap-1.5">
          {CANVAS_SIZE_PRESETS.map((sz) => {
            const active =
              output.width === sz.width && output.height === sz.height;
            return (
              <button
                key={sz.label}
                type="button"
                onClick={() =>
                  onChange({ ...output, width: sz.width, height: sz.height })
                }
                className={`rounded-md border px-2 py-1 font-mono-code text-[11px] cursor-pointer transition-colors ${
                  active
                    ? "border-[#f59e0b] bg-[#f59e0b]/15 text-[#fbbf24]"
                    : "border-[#282e3f] bg-[#0e1015] text-[#cfd6e8] hover:border-[#3d465f]"
                }`}
              >
                {sz.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <FieldLabel label="Width">
          <input
            type="number"
            min={1}
            value={output.width ?? ""}
            placeholder="auto"
            onChange={(e) =>
              onChange({
                ...output,
                width: parseOptionalIntUndef(e.target.value),
              })
            }
            className={`${INPUT_CLS} font-mono-code`}
          />
        </FieldLabel>
        <FieldLabel label="Height">
          <input
            type="number"
            min={1}
            value={output.height ?? ""}
            placeholder="auto"
            onChange={(e) =>
              onChange({
                ...output,
                height: parseOptionalIntUndef(e.target.value),
              })
            }
            className={`${INPUT_CLS} font-mono-code`}
          />
        </FieldLabel>
      </div>

      <FieldLabel label="MPixels" hint="0 < mp < 256">
        <input
          type="number"
          step="0.05"
          min={0.01}
          max={255.99}
          value={output.mpixels ?? ""}
          placeholder="auto"
          onChange={(e) =>
            onChange({
              ...output,
              mpixels: parseOptionalFloatUndef(e.target.value),
            })
          }
          className={`${INPUT_CLS} font-mono-code`}
        />
      </FieldLabel>

      <div className="grid grid-cols-2 gap-2">
        <FieldLabel label="Aspect">
          <select
            value={output.aspect ?? ""}
            onChange={(e) => onChange({ ...output, aspect: e.target.value })}
            className={INPUT_CLS}
          >
            {ASPECT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </FieldLabel>
        <FieldLabel label="Transform">
          <select
            value={output.transform ?? ""}
            onChange={(e) => onChange({ ...output, transform: e.target.value })}
            className={INPUT_CLS}
          >
            {TRANSFORM_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </FieldLabel>
      </div>
    </div>
  );
}

function SliderNumberField({
  label,
  value,
  min,
  max,
  step = 1,
  defaultNum = 0,
  onChange,
}: {
  label: string;
  value: string;
  min: number;
  max: number;
  step?: number;
  defaultNum?: number;
  onChange: (next: string) => void;
}) {
  const numVal = value === "" ? defaultNum : Number(value);
  const safeNum = Number.isFinite(numVal) ? numVal : defaultNum;
  return (
    <FieldLabel label={label} hint={`${min}..${max}`}>
      <div className="flex items-center gap-2">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={safeNum}
          onChange={(e) => onChange(e.target.value)}
          className="flex-1 accent-[#f59e0b]"
        />
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          placeholder={String(defaultNum)}
          onChange={(e) => onChange(e.target.value)}
          className="h-7 w-16 rounded border border-[#282e3f] bg-[#141720] px-1.5 text-center font-mono-code text-[11.5px] text-[#eef1f8]"
        />
      </div>
    </FieldLabel>
  );
}

function ResourceFileSelect({
  label,
  value,
  resources,
  allowPresets = false,
  allowEmpty = false,
  onChange,
}: {
  label: string;
  value: string;
  resources: string[];
  allowPresets?: boolean;
  allowEmpty?: boolean;
  onChange: (next: string) => void;
}) {
  const presetVals = RESOURCE_TILES.map((t) => t.value);
  const options = allowPresets ? [...presetVals, ...resources] : resources;
  const isKnown = options.includes(value) || (allowEmpty && value === "");

  return (
    <FieldLabel label={label}>
      <div className="space-y-1.5">
        <select
          value={isKnown ? value : "__custom__"}
          onChange={(e) => {
            if (e.target.value !== "__custom__") {
              onChange(e.target.value);
            }
          }}
          className={INPUT_CLS}
        >
          {allowEmpty && <option value="">None (procedural / auto)</option>}
          {allowPresets && (
            <optgroup label="Scraped Media">
              {presetVals.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </optgroup>
          )}
          {resources.length > 0 && (
            <optgroup label="Resources Folder">
              {resources.map((file) => (
                <option key={file} value={file}>
                  {file}
                </option>
              ))}
            </optgroup>
          )}
          {!isKnown && (
            <option value="__custom__">
              {value ? `Custom (${value})` : "Custom…"}
            </option>
          )}
        </select>
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="resource or filename.png"
          spellCheck={false}
          className={`${INPUT_CLS} font-mono-code`}
        />
      </div>
    </FieldLabel>
  );
}

function EffectInspector({
  effect,
  resources,
  onChange,
}: {
  effect: Effect;
  resources: string[];
  onChange: (next: Effect) => void;
}) {
  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between pb-2 border-b border-[#282e3f]">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#f59e0b]" />
          <h3 className="text-[13px] font-semibold text-[#eef1f8]">
            Effect Properties
          </h3>
        </div>
        <Badge variant="amber">&lt;{effect.type}/&gt;</Badge>
      </div>
      <EffectAttributeFields
        effect={effect}
        resources={resources}
        onChange={onChange}
      />
    </div>
  );
}

function EffectAttributeFields({
  effect,
  resources,
  onChange,
}: {
  effect: Effect;
  resources: string[];
  onChange: (next: Effect) => void;
}) {
  const attrs = effect.attrs ?? {};
  const setAttr = (key: string, val: string) => {
    const nextAttrs: Record<string, string | undefined> = { ...attrs };
    if (val === "") {
      delete nextAttrs[key];
    } else {
      nextAttrs[key] = val;
    }
    onChange({ ...effect, attrs: nextAttrs });
  };

  return (
    <div className="space-y-2.5">
      {effect.type === "rounded" && (
        <SliderNumberField
          label="Radius"
          value={attrs.radius ?? ""}
          min={0}
          max={200}
          defaultNum={10}
          onChange={(v) => setAttr("radius", v)}
        />
      )}

      {effect.type === "shadow" && (
        <>
          <SliderNumberField
            label="Distance"
            value={attrs.distance ?? ""}
            min={0}
            max={255}
            defaultNum={5}
            onChange={(v) => setAttr("distance", v)}
          />
          <SliderNumberField
            label="Softness"
            value={attrs.softness ?? ""}
            min={0}
            max={100}
            defaultNum={5}
            onChange={(v) => setAttr("softness", v)}
          />
          <SliderNumberField
            label="Opacity"
            value={attrs.opacity ?? ""}
            min={0}
            max={100}
            defaultNum={70}
            onChange={(v) => setAttr("opacity", v)}
          />
        </>
      )}

      {effect.type === "stroke" && (
        <>
          <SliderNumberField
            label="Width"
            value={attrs.width ?? ""}
            min={0}
            max={100}
            defaultNum={5}
            onChange={(v) => setAttr("width", v)}
          />
          <FieldLabel label="Hex Color" hint="#RRGGBB">
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={
                  /^#[0-9a-fA-F]{6}$/.test(attrs.color ?? "")
                    ? (attrs.color as string)
                    : "#000000"
                }
                onChange={(e) => setAttr("color", e.target.value)}
                className="h-8 w-10 cursor-pointer rounded border border-[#282e3f] bg-[#0e1015] p-0.5"
              />
              <input
                type="text"
                value={attrs.color ?? ""}
                placeholder="#000000"
                onChange={(e) => setAttr("color", e.target.value)}
                spellCheck={false}
                className={`${INPUT_CLS} font-mono-code`}
              />
            </div>
          </FieldLabel>
          <div className="grid grid-cols-3 gap-1.5">
            <FieldLabel label="Red">
              <input
                type="number"
                min={0}
                max={255}
                value={attrs.red ?? ""}
                placeholder="0"
                onChange={(e) => setAttr("red", e.target.value)}
                className={`${INPUT_CLS} font-mono-code`}
              />
            </FieldLabel>
            <FieldLabel label="Green">
              <input
                type="number"
                min={0}
                max={255}
                value={attrs.green ?? ""}
                placeholder="0"
                onChange={(e) => setAttr("green", e.target.value)}
                className={`${INPUT_CLS} font-mono-code`}
              />
            </FieldLabel>
            <FieldLabel label="Blue">
              <input
                type="number"
                min={0}
                max={255}
                value={attrs.blue ?? ""}
                placeholder="0"
                onChange={(e) => setAttr("blue", e.target.value)}
                className={`${INPUT_CLS} font-mono-code`}
              />
            </FieldLabel>
          </div>
        </>
      )}

      {effect.type === "blur" && (
        <SliderNumberField
          label="Softness"
          value={attrs.softness ?? ""}
          min={0}
          max={100}
          defaultNum={5}
          onChange={(v) => setAttr("softness", v)}
        />
      )}

      {(effect.type === "brightness" ||
        effect.type === "contrast" ||
        effect.type === "saturation") && (
        <SliderNumberField
          label="Value"
          value={attrs.value ?? ""}
          min={-255}
          max={255}
          defaultNum={0}
          onChange={(v) => setAttr("value", v)}
        />
      )}

      {effect.type === "balance" && (
        <>
          <SliderNumberField
            label="Red"
            value={attrs.red ?? ""}
            min={-255}
            max={255}
            defaultNum={0}
            onChange={(v) => setAttr("red", v)}
          />
          <SliderNumberField
            label="Green"
            value={attrs.green ?? ""}
            min={-255}
            max={255}
            defaultNum={0}
            onChange={(v) => setAttr("green", v)}
          />
          <SliderNumberField
            label="Blue"
            value={attrs.blue ?? ""}
            min={-255}
            max={255}
            defaultNum={0}
            onChange={(v) => setAttr("blue", v)}
          />
        </>
      )}

      {effect.type === "hue" && (
        <SliderNumberField
          label="Hue"
          value={attrs.value ?? ""}
          min={0}
          max={359}
          defaultNum={0}
          onChange={(v) => setAttr("value", v)}
        />
      )}

      {effect.type === "colorize" && (
        <>
          <SliderNumberField
            label="Hue"
            value={attrs.hue ?? ""}
            min={0}
            max={359}
            defaultNum={200}
            onChange={(v) => setAttr("hue", v)}
          />
          <SliderNumberField
            label="Saturation"
            value={attrs.saturation ?? ""}
            min={-127}
            max={127}
            defaultNum={64}
            onChange={(v) => setAttr("saturation", v)}
          />
        </>
      )}

      {effect.type === "opacity" && (
        <SliderNumberField
          label="Opacity"
          value={attrs.value ?? ""}
          min={0}
          max={100}
          defaultNum={100}
          onChange={(v) => setAttr("value", v)}
        />
      )}

      {effect.type === "rotate" && (
        <>
          <SliderNumberField
            label="Degrees"
            value={attrs.degrees ?? ""}
            min={-360}
            max={360}
            step={1}
            defaultNum={0}
            onChange={(v) => setAttr("degrees", v)}
          />
          <FieldLabel label="Axis">
            <select
              value={attrs.axis ?? "z"}
              onChange={(e) => setAttr("axis", e.target.value)}
              className={INPUT_CLS}
            >
              <option value="z">z (2D rotation)</option>
              <option value="x">x (3D tilt horizontal)</option>
              <option value="y">y (3D tilt vertical)</option>
            </select>
          </FieldLabel>
        </>
      )}

      {effect.type === "scanlines" && (
        <>
          <ResourceFileSelect
            label="Resource File (optional)"
            value={attrs.file ?? ""}
            resources={resources}
            allowEmpty
            onChange={(v) => setAttr("file", v)}
          />
          <SliderNumberField
            label="Scale"
            value={attrs.scale ?? ""}
            min={0.1}
            max={2.0}
            step={0.05}
            defaultNum={1}
            onChange={(v) => setAttr("scale", v)}
          />
          <SliderNumberField
            label="Opacity"
            value={attrs.opacity ?? ""}
            min={0}
            max={100}
            defaultNum={100}
            onChange={(v) => setAttr("opacity", v)}
          />
          <FieldLabel label="Blend Mode">
            <select
              value={attrs.mode ?? "multiply"}
              onChange={(e) => setAttr("mode", e.target.value)}
              className={INPUT_CLS}
            >
              {BLEND_MODES.filter((m) => m.value !== "").map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </FieldLabel>
        </>
      )}

      {(effect.type === "frame" || effect.type === "mask") && (
        <>
          <ResourceFileSelect
            label="Resource File"
            value={attrs.file ?? ""}
            resources={resources}
            onChange={(v) => setAttr("file", v)}
          />
          <div className="grid grid-cols-2 gap-1.5">
            <FieldLabel label="X">
              <input
                type="number"
                value={attrs.x ?? ""}
                placeholder="0"
                onChange={(e) => setAttr("x", e.target.value)}
                className={`${INPUT_CLS} font-mono-code`}
              />
            </FieldLabel>
            <FieldLabel label="Y">
              <input
                type="number"
                value={attrs.y ?? ""}
                placeholder="0"
                onChange={(e) => setAttr("y", e.target.value)}
                className={`${INPUT_CLS} font-mono-code`}
              />
            </FieldLabel>
            <FieldLabel label="Width">
              <input
                type="number"
                min={1}
                value={attrs.width ?? ""}
                placeholder="auto"
                onChange={(e) => setAttr("width", e.target.value)}
                className={`${INPUT_CLS} font-mono-code`}
              />
            </FieldLabel>
            <FieldLabel label="Height">
              <input
                type="number"
                min={1}
                value={attrs.height ?? ""}
                placeholder="auto"
                onChange={(e) => setAttr("height", e.target.value)}
                className={`${INPUT_CLS} font-mono-code`}
              />
            </FieldLabel>
          </div>
          <FieldLabel label="Aspect">
            <select
              value={attrs.aspect ?? ""}
              onChange={(e) => setAttr("aspect", e.target.value)}
              className={INPUT_CLS}
            >
              {ASPECT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </FieldLabel>
        </>
      )}

      {effect.type === "gamebox" && (
        <>
          <ResourceFileSelect
            label="Side Spine Resource"
            value={attrs.side ?? ""}
            resources={resources}
            allowPresets
            allowEmpty
            onChange={(v) => setAttr("side", v)}
          />
          <SliderNumberField
            label="Side Rotate"
            value={attrs.rotate ?? ""}
            min={0}
            max={359}
            defaultNum={90}
            onChange={(v) => setAttr("rotate", v)}
          />
          <FieldLabel label="Side Scaling">
            <select
              value={attrs.sidescaling ?? "both"}
              onChange={(e) => setAttr("sidescaling", e.target.value)}
              className={INPUT_CLS}
            >
              <option value="both">both</option>
              <option value="width">width</option>
              <option value="height">height</option>
            </select>
          </FieldLabel>
        </>
      )}
    </div>
  );
}
