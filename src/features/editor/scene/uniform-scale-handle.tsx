"use client";

import { Html } from "@react-three/drei";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { forwardKinematics, rootTransformOf } from "@/lib/mannequin/kinematics";
import { figureHeight, resolveFigureModel } from "@/lib/model-import/figure-model";
import { SCENE_BOUNDS, type SceneMannequin, type Vec3 } from "@/lib/scene";
import { type ScaleDrag, type ScreenPoint, formatMeters, scaleDragSize, startScaleDrag } from "../lib/uniform-scale";
import { useEditor, useEditorStore } from "../store/context";
import type { EditorStore } from "../store/editor-store";
import { canEditPose } from "../store/guards";
import { setControlsEnabled, setCursor, setText } from "./three-helpers";

/** Screen sizes (CSS px): the handle looks the same around a 0.3 m or a 60 m object, at any zoom. */
const HANDLE_PX = 9;
const HIT_PX = 17;
/** Gap between the object's top and the handle. */
const LIFT_PX = 26;
const COLOR = "#ffb02e";
const LOCKED_COLOR = "#8a8f99";
const BACKING_COLOR = "#111318";

/** Name of the handle's group: the test hook projects it (`project({ kind: "scaleHandle" })`). */
export const SCALE_HANDLE_NAME = "scale-handle";

/**
 * What a uniform scale handle edits (ARCHITECTURE §9.5): a figure's model height here; S8 wires
 * static models the same way. Every method is read when needed, so the handle follows live state.
 */
export interface UniformScaleTarget {
  /**
   * World points: `top`, which the handle is drawn above (the object's top), and `pivot`, the point
   * the object scales about (its floor point). Null hides the handle.
   */
  frame(): { top: Vec3; pivot: Vec3 } | null;
  /** The size the handle edits, in meters. */
  size(): number;
  min: number;
  max: number;
  /** False while a lock holds the object: pressing the handle shows `lockedNotice()` instead. */
  editable(): boolean;
  lockedNotice(): string;
  /** Applies a size during a drag, inside the store gesture (one undo step per drag). */
  apply(size: number): void;
}

interface HandleDrag {
  drag: ScaleDrag;
  pointerId: number;
  element: Element | null;
}

/**
 * Viewport handle for uniform scaling (Move tool). Drag it away from the object (up) to enlarge, back
 * to shrink; Shift for fine steps, Ctrl/⌘ for round sizes. The size previews live and is committed on
 * release as one undo step; Escape cancels (the store's gesture is cancelled and the handle lets go).
 */
export function UniformScaleHandle({ target, locked }: { target: UniformScaleTarget; locked: boolean }) {
  const store = useEditorStore();
  const camera = useThree((s) => s.camera);
  const canvas = useThree((s) => s.size);
  const controls = useThree((s) => s.controls);
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const group = useRef<THREE.Group>(null);
  const drag = useRef<HandleDrag | null>(null);
  const label = useRef<HTMLDivElement>(null);
  /** Last pointer position on the canvas: the size readout follows it (the handle may leave the view). */
  const pointer = useRef<ScreenPoint>([0, 0]);
  const [hot, setHot] = useState(false);
  const [readout, setReadout] = useState<string | null>(null);
  const tmp = useMemo(() => ({ top: new THREE.Vector3(), up: new THREE.Vector3(), pivot: new THREE.Vector3() }), []);
  const guide = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
    const line = new THREE.Line(geometry, new THREE.LineDashedMaterial({ color: COLOR, dashSize: 1, gapSize: 1, depthTest: false, transparent: true, opacity: 0.8, toneMapped: false }));
    line.renderOrder = 1003;
    line.frustumCulled = false;
    line.raycast = () => undefined;
    line.userData.artikinRole = "helper";
    return line;
  }, []);
  useEffect(
    () => () => {
      guide.geometry.dispose();
      (guide.material as THREE.Material).dispose();
    },
    [guide],
  );

  const toScreen = (p: THREE.Vector3): ScreenPoint => {
    const v = p.clone().project(camera);
    return [((v.x + 1) / 2) * canvas.width, ((1 - v.y) / 2) * canvas.height];
  };
  const pointerPx = (e: ThreeEvent<PointerEvent>): ScreenPoint => [
    ((e.pointer.x + 1) / 2) * canvas.width,
    ((1 - e.pointer.y) / 2) * canvas.height,
  ];

  useFrame(() => {
    const g = group.current;
    const f = target.frame();
    if (!g) return;
    setGroupVisible(g, guide, !!f, hot || !!drag.current);
    if (!f) return;
    tmp.top.set(f.top[0], f.top[1], f.top[2]);
    const fov = camera instanceof THREE.PerspectiveCamera ? (camera.fov * Math.PI) / 180 : 0.5;
    const worldPerPx = (2 * camera.position.distanceTo(tmp.top) * Math.tan(fov / 2)) / Math.max(1, canvas.height);
    tmp.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    g.position.copy(tmp.top).addScaledVector(tmp.up, LIFT_PX * worldPerPx);
    g.quaternion.copy(camera.quaternion);
    g.scale.setScalar(worldPerPx);
    tmp.pivot.set(f.pivot[0], f.pivot[1], f.pivot[2]);
    placeGuide(guide, tmp.pivot, g.position, 6 * worldPerPx);
  });

  /** Lets go of the pointer; `commit` ends the store gesture (one undo step), else cancels it. */
  const finish = useCallback(
    (commit: boolean) => {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      d.element?.releasePointerCapture?.(d.pointerId);
      setControlsEnabled(controls, true);
      const state = store.getState();
      if (state.gestureActive) {
        if (commit) state.endGesture();
        else state.cancelGesture();
      }
      setCursor(gl.domElement, "");
      setReadout(null);
      invalidate();
    },
    [controls, gl, invalidate, store],
  );

  // Escape cancels the store's gesture (editor shortcuts): let go at once, without committing.
  useEffect(
    () =>
      store.subscribe((state) => {
        if (drag.current && !state.gestureActive) finish(false);
      }),
    [store, finish],
  );
  // Unmounted mid-drag (tool or selection change): keep what was dragged so far, as one step.
  useEffect(() => () => finish(true), [finish]);

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const state = store.getState();
    if (!target.editable()) {
      state.notify(target.lockedNotice(), "warning", "lock");
      return;
    }
    const f = target.frame();
    const g = group.current;
    if (!f || !g || state.gestureActive) return;
    const element = e.target as unknown as Element | null;
    pointer.current = pointerPx(e);
    drag.current = {
      drag: startScaleDrag(target.size(), toScreen(tmp.pivot.set(f.pivot[0], f.pivot[1], f.pivot[2])), toScreen(g.position), pointer.current),
      pointerId: e.pointerId,
      element,
    };
    element?.setPointerCapture?.(e.pointerId);
    setControlsEnabled(controls, false);
    state.beginGesture();
    setCursor(gl.domElement, "grabbing");
    setReadout(formatMeters(target.size()));
    invalidate();
  };

  const onMove = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    if (!store.getState().gestureActive) {
      finish(false);
      return;
    }
    const native = e.nativeEvent;
    pointer.current = pointerPx(e);
    const size = scaleDragSize(d.drag, pointer.current, {
      fine: native.shiftKey,
      snap: native.ctrlKey || native.metaKey,
      min: target.min,
      max: target.max,
    });
    target.apply(size);
    setText(label.current, formatMeters(target.size()));
  };

  const onUp = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    e.stopPropagation();
    finish(true);
  };

  const color = locked ? LOCKED_COLOR : COLOR;
  const emphasized = hot || readout !== null;
  // A diamond: a square turned 45° whose corners lie HANDLE_PX from the centre.
  const side = HANDLE_PX * Math.SQRT2;
  return (
    <>
      <primitive object={guide} />
      <group ref={group} name={SCALE_HANDLE_NAME} userData={{ artikinRole: "helper" }}>
        <mesh rotation-z={Math.PI / 4} renderOrder={1003} raycast={() => null} userData={{ artikinRole: "helper" }}>
          <planeGeometry args={[side + 5, side + 5]} />
          <meshBasicMaterial color={BACKING_COLOR} transparent opacity={0.6} depthTest={false} depthWrite={false} toneMapped={false} />
        </mesh>
        <mesh rotation-z={Math.PI / 4} renderOrder={1004} raycast={() => null} userData={{ artikinRole: "helper" }}>
          <planeGeometry args={emphasized ? [side * 1.2, side * 1.2] : [side, side]} />
          <meshBasicMaterial color={color} depthTest={false} depthWrite={false} transparent opacity={locked ? 0.75 : 0.95} toneMapped={false} />
        </mesh>
        {/* Up and down arrowheads: drag up to enlarge, down to shrink. */}
        {[1, -1].map((dir) => (
          <mesh
            key={dir}
            position={[0, dir * (HANDLE_PX + 7), 0]}
            rotation-z={(dir * Math.PI) / 2}
            renderOrder={1004}
            raycast={() => null}
            userData={{ artikinRole: "helper" }}
          >
            <circleGeometry args={[4.5, 3]} />
            <meshBasicMaterial color={color} depthTest={false} depthWrite={false} transparent opacity={locked ? 0.6 : 0.9} toneMapped={false} />
          </mesh>
        ))}
        <mesh
          name="scale-handle-hit"
          userData={{ artikinRole: "helper", overlay: true }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onPointerOver={(e) => {
            e.stopPropagation();
            setHot(true);
            setCursor(gl.domElement, target.editable() ? "ns-resize" : "not-allowed");
            invalidate();
          }}
          onPointerOut={() => {
            if (drag.current) return;
            setHot(false);
            setCursor(gl.domElement, "");
            invalidate();
          }}
        >
          <circleGeometry args={[HIT_PX, 24]} />
          <meshBasicMaterial transparent opacity={0} depthTest={false} depthWrite={false} colorWrite={false} />
        </mesh>
        {readout !== null && (
          <Html
            // Next to the pointer, kept inside the canvas: the handle itself may leave the view.
            calculatePosition={(_el, _camera, area) => [
              Math.min(area.width - 96, Math.max(4, pointer.current[0] + 18)),
              Math.min(area.height - 14, Math.max(14, pointer.current[1])),
            ]}
            style={{ pointerEvents: "none", transform: "translateY(-50%)" }}
            zIndexRange={[30, 0]}
          >
            <div
              ref={label}
              data-testid="scale-handle-readout"
              className="rounded bg-black/75 px-2 py-0.5 font-mono text-xs whitespace-nowrap text-white"
            >
              {readout}
            </div>
          </Html>
        )}
      </group>
    </>
  );
}

function setGroupVisible(group: THREE.Object3D, guide: THREE.Object3D, visible: boolean, guideVisible: boolean) {
  group.visible = visible;
  guide.visible = visible && guideVisible;
}

/** The dashed guide from the pivot to the handle (dash length `dash`, world units). */
function placeGuide(guide: THREE.Line, from: THREE.Vector3, to: THREE.Vector3, dash: number) {
  const position = guide.geometry.getAttribute("position") as THREE.BufferAttribute;
  position.setXYZ(0, from.x, from.y, from.z);
  position.setXYZ(1, to.x, to.y, to.z);
  position.needsUpdate = true;
  const material = guide.material as THREE.LineDashedMaterial;
  material.dashSize = dash;
  material.gapSize = dash;
  guide.computeLineDistances();
}

// ── Figures ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Where a figure's scale handle sits: above its highest joint (plus most of a head, so above the
 * crown when standing), straight over its hips; it scales about the floor point under the hips.
 */
export function figureScaleFrame(m: SceneMannequin): { top: Vec3; pivot: Vec3 } {
  const model = resolveFigureModel(m);
  const fk = forwardKinematics(model.layout, m.pose, rootTransformOf(m.transform));
  let top = Number.NEGATIVE_INFINITY;
  for (const p of Object.values(fk.positions)) top = Math.max(top, p[1]);
  const [x, , z] = m.transform.position;
  return { top: [x, top + 0.8 * model.layout.dims.headHeight, z], pivot: [x, 0, z] };
}

function figureScaleTarget(store: EditorStore, mannequinId: string): UniformScaleTarget {
  const figure = () => store.getState().scene.mannequins.find((m) => m.id === mannequinId);
  return {
    frame: () => {
      const m = figure();
      return m ? figureScaleFrame(m) : null;
    },
    size: () => {
      const m = figure();
      return m ? figureHeight(m) : 1;
    },
    min: SCENE_BOUNDS.figureModelHeight.min,
    max: SCENE_BOUNDS.figureModelHeight.max,
    editable: () => canEditPose(store.getState().scene, mannequinId),
    lockedNotice: () => "Pose locked — unlock to edit",
    apply: (height) => store.getState().setFigureModelHeight(mannequinId, height),
  };
}

/** The scale handle of a figure that shows an imported model (ADR-075): it edits the model height. */
export function FigureScaleHandle({ mannequinId }: { mannequinId: string }) {
  const store = useEditorStore();
  const locked = useEditor((s) => !canEditPose(s.scene, mannequinId));
  const target = useMemo(() => figureScaleTarget(store, mannequinId), [store, mannequinId]);
  return <UniformScaleHandle target={target} locked={locked} />;
}
