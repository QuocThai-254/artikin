"use client";

/**
 * Static models in the 3D scene (ADR-074). Each shows a clone of its file's template, grounded at
 * its transform, with shadows. While the file isn't loaded — still loading, downloading from the
 * account, or not on this device — a wireframe box of the stored size stands in, labelled with the
 * name. Like gizmos, the box isn't part of exports.
 *
 * Interaction mirrors figures:
 * - a click selects (in any tool);
 * - in Move mode, dragging moves the model on the floor (Shift lifts it) and the floor ring turns
 *   it; one drag is one undo step.
 * Picking is exact but only on press, release and clicks (`prop-picking.ts`).
 */

import { Html } from "@react-three/drei";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

import { setControlsEnabled, setCursor } from "../../scene/three-helpers";
import { useEditor, useEditorStore } from "../../store/context";
import { canEditProp } from "../../store/guards";
import { type ModelStatus, useModelStatus } from "../model-status";
import { armPickRaycast, installPropPickArming } from "./prop-picking";
import {
  loadedStaticModelIds,
  staticStatusKey,
  unregisterStaticModelAsset,
  useStaticModelAsset,
} from "./static-assets";

const DEG = Math.PI / 180;
const FLOOR = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
/** Files no static model uses any more are freed after this pause, so undoing a delete is instant. */
const UNUSED_FILE_GRACE_MS = 10_000;

const SELECTION_MATERIAL = new THREE.LineBasicMaterial({
  color: "#ffb02e",
  transparent: true,
  opacity: 0.95,
  toneMapped: false,
});
const PLACEHOLDER_MATERIAL = new THREE.LineBasicMaterial({
  color: "#9aa4b2",
  transparent: true,
  opacity: 0.85,
  toneMapped: false,
});
const PICK_MATERIAL = new THREE.MeshBasicMaterial({
  transparent: true,
  opacity: 0,
  depthWrite: false,
  colorWrite: false,
});

export const LOCKED_PROP_NOTICE = "This model is locked — unlock it to edit";

/** Gizmo rings, IK handles and the turn ring draw over the scene, so they win its pointer events. */
const overlayHit = (e: ThreeEvent<PointerEvent | MouseEvent>) =>
  e.intersections.some((i) => i.object.userData.overlay === true);

/** Every static model of the scene, its turn ring, and loading (and freeing) of their files. */
export function StaticModels() {
  const ids = useEditor((s) => s.scene.props.map((p) => p.id).join(","));
  const files = useEditor((s) =>
    [...new Set(s.scene.props.map((p) => p.model.id))].sort().join(","),
  );

  useEffect(() => installPropPickArming(), []);

  useEffect(() => {
    // Loading is ModelImportRoot's job (it also respects a cancelled download); here, only freeing.
    const referenced = new Set(files ? files.split(",") : []);
    const timer = setTimeout(() => {
      for (const id of loadedStaticModelIds())
        if (!referenced.has(id)) unregisterStaticModelAsset(id);
    }, UNUSED_FILE_GRACE_MS);
    return () => clearTimeout(timer);
  }, [files]);

  return (
    <>
      {ids ? ids.split(",").map((id) => <StaticModel key={id} propId={id} />) : null}
      <PropTurnRing />
    </>
  );
}

/** Box edges with its bottom centre at the origin (file units; the parent group scales them). */
function boxEdges(size: readonly number[], material: THREE.LineBasicMaterial): THREE.LineSegments {
  const [w = 0, h = 0, d = 0] = size;
  const box = new THREE.BoxGeometry(w, h, d);
  box.translate(0, h / 2, 0);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), material);
  box.dispose();
  edges.raycast = () => undefined;
  edges.userData.artikinRole = "helper";
  return edges;
}

function statusLabel(status: ModelStatus | undefined): string {
  switch (status?.state) {
    case "downloading":
      return status.progress != null
        ? `Downloading from your account… ${Math.round(status.progress * 100)}%`
        : "Downloading from your account…";
    case "missing":
      return "Not on this device";
    case "error":
      return "Couldn't load";
    default:
      return "Loading…";
  }
}

function StaticModel({ propId }: { propId: string }) {
  const store = useEditorStore();
  const prop = useEditor((s) => s.scene.props.find((p) => p.id === propId));
  const selected = useEditor((s) => s.selection.kind === "prop" && s.selection.propId === propId);
  const asset = useStaticModelAsset(prop?.model.id);
  const status = useModelStatus(prop ? staticStatusKey(prop.model.id) : undefined);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls);
  const gl = useThree((s) => s.gl);
  const eventsConnected = useThree((s) => Boolean(s.events.connected));
  const drag = useRef<{
    pointerId: number;
    plane: THREE.Plane;
    offset: THREE.Vector3;
    vertical: boolean;
  } | null>(null);

  const instance = useMemo(() => {
    if (!asset) return null;
    const clone = asset.template.clone(true);
    clone.traverse((object) => {
      if ((object as THREE.Mesh).isMesh) armPickRaycast(object as THREE.Mesh);
    });
    return clone;
  }, [asset]);

  const sizeKey = prop ? prop.size.join(",") : "";
  const placeholder = useMemo(() => {
    if (instance || !sizeKey) return null;
    const size = sizeKey.split(",").map(Number);
    const [w = 0, h = 0, d = 0] = size;
    const pick = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), PICK_MATERIAL);
    pick.position.y = h / 2;
    pick.userData.artikinRole = "helper";
    armPickRaycast(pick);
    return { edges: boxEdges(size, PLACEHOLDER_MATERIAL), pick };
  }, [instance, sizeKey]);
  useEffect(
    () => () => {
      placeholder?.edges.geometry.dispose();
      placeholder?.pick.geometry.dispose();
    },
    [placeholder],
  );

  const selection = useMemo(
    () =>
      selected && sizeKey ? boxEdges(sizeKey.split(",").map(Number), SELECTION_MATERIAL) : null,
    [selected, sizeKey],
  );
  useEffect(() => () => selection?.geometry.dispose(), [selection]);

  if (!prop) return null;
  const [pitch, yaw, roll] = prop.transform.rotation;

  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0 || overlayHit(e)) return;
    const state = store.getState();
    if (state.tool !== "move" || !canEditProp(state.scene, propId)) return;
    const current = state.scene.props.find((p) => p.id === propId);
    if (!current) return;
    e.stopPropagation();
    const origin = new THREE.Vector3(...current.transform.position);
    const vertical = e.nativeEvent.shiftKey;
    const plane = new THREE.Plane();
    if (vertical) {
      const n = camera.getWorldDirection(new THREE.Vector3()).setY(0);
      if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
      plane.setFromNormalAndCoplanarPoint(n.normalize().negate(), e.point);
    } else {
      plane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), e.point);
    }
    const hit = e.ray.intersectPlane(plane, new THREE.Vector3());
    if (!hit) return;
    state.select({ kind: "prop", propId });
    drag.current = { pointerId: e.pointerId, plane, offset: origin.sub(hit), vertical };
    (e.target as unknown as Element).setPointerCapture?.(e.pointerId);
    setControlsEnabled(controls, false);
    state.beginGesture();
    setCursor(gl.domElement, "grabbing");
  };

  const onPointerMove = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    const state = store.getState();
    const current = state.scene.props.find((p) => p.id === propId);
    const hit = e.ray.intersectPlane(d.plane, new THREE.Vector3());
    if (!hit || !current) return;
    const p = hit.add(d.offset);
    const [x, y, z] = current.transform.position;
    state.setPropTransform(propId, {
      position: d.vertical ? [x, Math.max(0, p.y), z] : [p.x, y, p.z],
    });
  };

  const endDrag = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    (e.target as unknown as Element).releasePointerCapture?.(d.pointerId);
    drag.current = null;
    setControlsEnabled(controls, true);
    store.getState().endGesture();
    setCursor(gl.domElement, "");
  };

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4 || overlayHit(e)) return; // an orbit drag, or a click on a gizmo or handle
    e.stopPropagation();
    const state = store.getState();
    if (!canEditProp(state.scene, propId)) {
      state.notify(
        state.scene.lock.pose ? "Pose locked — unlock to edit" : LOCKED_PROP_NOTICE,
        "warning",
        "lock",
      );
      return;
    }
    state.select({ kind: "prop", propId });
  };

  const interactive = prop.visible;
  const [, h = 0] = prop.size;
  return (
    <group
      name="static-model"
      userData={{ artikinPropId: prop.id }}
      position={prop.transform.position}
      rotation={[pitch * DEG, yaw * DEG, roll * DEG, "YXZ"]}
      scale={prop.transform.scale}
      visible={prop.visible}
      onPointerDown={interactive ? onPointerDown : undefined}
      onPointerMove={interactive ? onPointerMove : undefined}
      onPointerUp={interactive ? endDrag : undefined}
      onPointerCancel={interactive ? endDrag : undefined}
      onClick={interactive ? onClick : undefined}
    >
      {instance ? <primitive object={instance} /> : null}
      {placeholder ? (
        <>
          <primitive object={placeholder.edges} />
          <primitive object={placeholder.pick} />
          {/* Mounted once R3F has connected its event source: drei moves an earlier label there, and
              the label recreated on the way stays empty (seen with React 19.3). */}
          {eventsConnected && (
            <Html
              position={[0, h, 0]}
              center
              zIndexRange={[0, 0]}
              style={{ pointerEvents: "none" }}
            >
              <div
                data-testid="static-model-placeholder"
                data-prop-id={prop.id}
                data-state={status?.state ?? "loading"}
                className="-translate-y-4 rounded-md border border-border bg-card/90 px-2 py-1 text-center text-xs whitespace-nowrap text-foreground shadow-sm"
              >
                <div className="font-medium">{prop.name}</div>
                <div className="text-muted-foreground">{statusLabel(status)}</div>
              </div>
            </Html>
          )}
        </>
      ) : null}
      {selection ? <primitive object={selection} /> : null}
    </group>
  );
}

/** Turn ring around the selected static model in Move mode (Ctrl/Cmd snaps to 15°). */
function PropTurnRing() {
  const id = useEditor((s) => {
    if (s.tool !== "move" || s.selection.kind !== "prop") return null;
    return canEditProp(s.scene, s.selection.propId) ? s.selection.propId : null;
  });
  if (!id) return null;
  return <TurnRing key={id} propId={id} />;
}

interface TurnDrag {
  pointerId: number;
  center: THREE.Vector3;
  startAngle: number;
  startYaw: number;
}

function TurnRing({ propId }: { propId: string }) {
  const store = useEditorStore();
  const controls = useThree((s) => s.controls);
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const group = useRef<THREE.Group>(null);
  const drag = useRef<TurnDrag | null>(null);
  const [hot, setHot] = useState(false);

  const radius = useEditor((s) => {
    const p = s.scene.props.find((x) => x.id === propId);
    if (!p) return 0.5;
    return Math.max(0.3, Math.hypot(p.size[0], p.size[2]) * p.transform.scale * 0.55);
  });

  useFrame(() => {
    const p = store.getState().scene.props.find((x) => x.id === propId);
    const g = group.current;
    if (!p || !g) return;
    g.position.set(p.transform.position[0], 0.012, p.transform.position[2]);
  });

  const angleOf = (e: ThreeEvent<PointerEvent>, center: THREE.Vector3) => {
    const hit = e.ray.intersectPlane(FLOOR, new THREE.Vector3());
    if (!hit) return null;
    return Math.atan2(hit.x - center.x, hit.z - center.z);
  };

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const state = store.getState();
    const p = state.scene.props.find((x) => x.id === propId);
    if (!p || !canEditProp(state.scene, propId)) return;
    const center = new THREE.Vector3(p.transform.position[0], 0, p.transform.position[2]);
    const a = angleOf(e, center);
    if (a === null) return;
    drag.current = {
      pointerId: e.pointerId,
      center,
      startAngle: a,
      startYaw: p.transform.rotation[1],
    };
    (e.target as unknown as Element).setPointerCapture?.(e.pointerId);
    setControlsEnabled(controls, false);
    state.beginGesture();
    setCursor(gl.domElement, "grabbing");
  };

  const onMove = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    const a = angleOf(e, d.center);
    if (a === null) return;
    const state = store.getState();
    const p = state.scene.props.find((x) => x.id === propId);
    if (!p) return;
    let yaw = d.startYaw + ((a - d.startAngle) * 180) / Math.PI;
    if (e.nativeEvent.ctrlKey || e.nativeEvent.metaKey) yaw = Math.round(yaw / 15) * 15;
    state.setPropTransform(propId, {
      rotation: [p.transform.rotation[0], yaw, p.transform.rotation[2]],
    });
  };

  const onUp = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    (e.target as unknown as Element).releasePointerCapture?.(d.pointerId);
    drag.current = null;
    setControlsEnabled(controls, true);
    store.getState().endGesture();
    setCursor(gl.domElement, "");
    invalidate();
  };

  return (
    <group ref={group} userData={{ artikinRole: "helper" }}>
      <mesh
        rotation-x={-Math.PI / 2}
        renderOrder={1000}
        raycast={() => null}
        userData={{ artikinRole: "helper" }}
      >
        <ringGeometry args={[radius * 0.94, radius * (hot ? 1.1 : 1.05), 96]} />
        <meshBasicMaterial
          color="#ffb02e"
          transparent
          opacity={hot ? 0.95 : 0.75}
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh
        name="prop-turn-ring"
        rotation-x={-Math.PI / 2}
        userData={{ artikinRole: "helper", overlay: true }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHot(true);
          setCursor(gl.domElement, "grab");
          invalidate();
        }}
        onPointerOut={() => {
          if (drag.current) return;
          setHot(false);
          setCursor(gl.domElement, "");
          invalidate();
        }}
      >
        <ringGeometry args={[radius * 0.82, radius * 1.22, 64]} />
        <meshBasicMaterial
          transparent
          opacity={0}
          depthTest={false}
          depthWrite={false}
          colorWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
}
