"use client";

import { Grid } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useSceneScale } from "../hooks/use-scene-scale";
import { GRID_LIFT, floorLayout, gridFade, gridLift } from "../lib/scene-scale";
import { useEditor } from "../store/context";
import { SHADOW_RECEIVER_ONLY_DEFINES } from "./shadow-sampling";
import { setSceneBackground } from "./three-helpers";

/** Map the normalized ambient fill (0..1) to hemisphere light intensity (tuned visually). */
export const AMBIENT_SCALE = 3.2;

export function SceneEnvironment() {
  const background = useEditor((s) => s.scene.environment.background);
  const ambient = useEditor((s) => s.scene.environment.ambient);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);

  useLayoutEffect(() => {
    setSceneBackground(scene, background);
    invalidate();
  }, [scene, background, invalidate]);

  return (
    <hemisphereLight
      args={["#f4f1ec", "#5d5a55", ambient * AMBIENT_SCALE]}
      position={[0, 10, 0]}
      userData={{ artikinRole: "ambient" }}
    />
  );
}

function floorColor(background: string): THREE.Color {
  const c = new THREE.Color(background);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return new THREE.Color().setHSL(hsl.h, hsl.s * 0.6, Math.min(0.9, hsl.l * 1.35 + 0.05));
}

/**
 * Floor material that fades into the background colour with distance from the world origin (the fade
 * range follows the scene's size: `floorLayout`). The mix happens after tone mapping and the sRGB
 * conversion, so the far floor matches the cleared background exactly.
 */
function createFloorMaterial(background: string): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: floorColor(background), roughness: 0.96, metalness: 0 });
  // The floor casts no shadow, so far bulbs need no anti-acne offset on it (§9.14).
  material.defines = { ...material.defines, ...SHADOW_RECEIVER_ONLY_DEFINES };
  const srgb = new THREE.Color(background).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
  const fadeRange = new THREE.Vector2(7, 22);
  const uniforms = {
    uFadeColor: { value: new THREE.Vector3(srgb.r, srgb.g, srgb.b) },
    uFadeRange: { value: fadeRange },
  };
  material.userData.fadeRange = fadeRange;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vFloorXZ;")
      .replace("#include <fog_vertex>", "#include <fog_vertex>\nvFloorXZ = (modelMatrix * vec4(transformed, 1.0)).xz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uFadeColor;\nuniform vec2 uFadeRange;\nvarying vec2 vFloorXZ;")
      .replace(
        "#include <colorspace_fragment>",
        "#include <colorspace_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, uFadeColor, smoothstep(uFadeRange.x, uFadeRange.y, length(vFloorXZ)));",
      );
  };
  material.customProgramCacheKey = () => "artikin-floor-fade-v1";
  return material;
}

function setFloorFade(material: THREE.Material, start: number, end: number) {
  const range = material.userData.fadeRange;
  if (range instanceof THREE.Vector2) range.set(start, end);
}

/** drei's grid material: fade from the camera (1) or the world origin (0), over `distance` meters. */
function setGridFade(grid: THREE.Mesh, fromCamera: boolean, distance: number) {
  const uniforms = (grid.material as THREE.ShaderMaterial).uniforms as Record<string, THREE.IUniform<number>> | undefined;
  if (!uniforms?.fadeFrom || !uniforms.fadeDistance) return;
  uniforms.fadeFrom.value = fromCamera ? 1 : 0;
  uniforms.fadeDistance.value = distance;
}

export function Floor() {
  const floor = useEditor((s) => s.scene.environment.floor);
  const background = useEditor((s) => s.scene.environment.background);
  const invalidate = useThree((s) => s.invalidate);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls);
  const grid = useRef<THREE.Mesh>(null);
  // Plane, fade and grid follow the size of the scene (ARCHITECTURE §9.14): 60 m figures stand on a floor.
  const scale = useSceneScale();
  const layout = floorLayout(scale);
  const material = useMemo(() => createFloorMaterial(background), [background]);
  useEffect(() => () => material.dispose(), [material]);
  useLayoutEffect(() => {
    setFloorFade(material, layout.fadeStart, layout.fadeEnd);
    invalidate();
  }, [material, layout.fadeStart, layout.fadeEnd, invalidate]);
  // The grid's lift above the floor and, in scaled scenes, its fade follow the camera's orbit distance
  // (depth precision, no crowded horizon next to a person in a scene of giants; §9.14).
  useFrame(() => {
    const g = grid.current;
    if (!g) return;
    const target = (controls as { target?: THREE.Vector3 } | null)?.target;
    const distance = target ? camera.position.distanceTo(target) : Number.NaN;
    const lift = gridLift(scale, distance);
    if (Math.abs(g.position.y - lift) > lift * 1e-3) g.position.setY(lift);
    const fade = gridFade(scale, distance);
    setGridFade(g, fade.fromCamera, fade.distance);
  });
  if (!floor.visible) return null;
  return (
    <group userData={{ artikinRole: "floor" }}>
      <mesh rotation-x={-Math.PI / 2} receiveShadow name="floor" userData={{ artikinRole: "floor" }}>
        <planeGeometry args={[layout.size, layout.size]} />
        {floor.shadowOnly ? (
          <shadowMaterial opacity={0.42} color="#000000" defines={SHADOW_RECEIVER_ONLY_DEFINES} />
        ) : (
          <primitive object={material} attach="material" />
        )}
      </mesh>
      {floor.grid && (
        // A finite, subdivided plane: drei's infinite grid is two ~1 km triangles whose
        // near-plane clipping breaks the line interpolation at some camera angles (grid vanishes).
        <Grid
          ref={grid}
          position={[0, GRID_LIFT, 0]}
          args={[layout.gridSize, layout.gridSize, layout.gridSegments, layout.gridSegments]}
          cellSize={layout.cellSize}
          cellThickness={0.6}
          cellColor="#6b6f78"
          sectionSize={layout.sectionSize}
          sectionThickness={1}
          sectionColor="#8a8f99"
          fadeDistance={layout.gridFadeDistance}
          fadeStrength={1.6}
          fadeFrom={0}
          followCamera={false}
          userData={{ artikinRole: "grid" }}
        />
      )}
    </group>
  );
}
