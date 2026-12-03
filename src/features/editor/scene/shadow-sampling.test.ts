import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  POINT_SHADOW_SAMPLES,
  SHADOW_BIAS_DISTANCE,
  SHADOW_RECEIVER_ONLY_DEFINES,
  patchPointShadowBias,
  patchPointShadowSampling,
} from "./shadow-sampling";

describe("patchPointShadowSampling", () => {
  const original = () => ({ shadowmap_pars_fragment: THREE.ShaderChunk.shadowmap_pars_fragment });

  it("replaces the noisy point-light kernel of the installed three.js with a fixed one", () => {
    const chunks = original();
    expect(patchPointShadowSampling(chunks)).toBe(true);
    const patched = chunks.shadowmap_pars_fragment;
    const point = patched.slice(patched.indexOf("float getPointShadow( samplerCubeShadow"));
    expect(point).toContain(`i < ${POINT_SHADOW_SAMPLES}; i ++`);
    expect(point).toContain(`vogelDiskSample( i, ${POINT_SHADOW_SAMPLES}, phi )`);
    expect(point.slice(0, point.indexOf("#elif"))).not.toContain("interleavedGradientNoise");
    // Directional / spot shadows are left as they are.
    const flat = patched.slice(0, patched.indexOf("float getPointShadow( samplerCubeShadow"));
    expect(flat).toBe(original().shadowmap_pars_fragment.slice(0, flat.length));
  });

  it("is idempotent and leaves unknown chunk layouts untouched", () => {
    const chunks = original();
    patchPointShadowSampling(chunks);
    const once = chunks.shadowmap_pars_fragment;
    expect(patchPointShadowSampling(chunks)).toBe(true);
    expect(chunks.shadowmap_pars_fragment).toBe(once);

    const unknown = { shadowmap_pars_fragment: "float getPointShadow( samplerCubeShadow shadowMap ) { return 1.0; }" };
    expect(patchPointShadowSampling(unknown)).toBe(false);
    expect(unknown.shadowmap_pars_fragment).toBe("float getPointShadow( samplerCubeShadow shadowMap ) { return 1.0; }");
  });
});

describe("patchPointShadowBias (SCALE-03)", () => {
  const original = () => ({
    shadowmap_vertex: THREE.ShaderChunk.shadowmap_vertex,
    shadowmap_pars_vertex: THREE.ShaderChunk.shadowmap_pars_vertex,
    shadowmap_pars_fragment: THREE.ShaderChunk.shadowmap_pars_fragment,
  });
  const signature =
    "float getPointShadow( samplerCubeShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord, float shadowCameraNear, float shadowCameraFar )";

  it("offsets far lookups inside the soft point-shadow lookup, so every caller gets it", () => {
    const chunks = original();
    expect(patchPointShadowBias(chunks)).toBe(true);
    // The vertex stage keeps three's constant offset and hands the world normal on.
    expect(chunks.shadowmap_vertex).toContain("shadowWorldNormal * pointLightShadows[ i ].shadowNormalBias, 0 )");
    expect(chunks.shadowmap_vertex).toContain("vArtikinPointShadowNormal = shadowWorldNormal;");
    expect(chunks.shadowmap_pars_vertex).toContain("varying vec3 vArtikinPointShadowNormal;");
    const fragment = chunks.shadowmap_pars_fragment;
    const start = fragment.indexOf(signature);
    const soft = fragment.slice(start, fragment.indexOf("#elif defined( SHADOWMAP_TYPE_BASIC )", start));
    // Same signature: three's lights, the shadow-only floor and MToon's own light loop all call it.
    expect(start).toBeGreaterThan(0);
    expect(soft).toContain("vec3 lightToPosition = artikinPointShadowPosition( shadowCoord.xyz, shadowRadius, shadowMapSize );");
    expect(soft.match(/shadowBias \* artikinShadowDepthScale\( lightDistance \);/g)).toHaveLength(2);
    expect(fragment).toContain(`float beyond = max( 0.0, length( lightToPosition ) - ${SHADOW_BIAS_DISTANCE.toFixed(1)} );`);
    expect(fragment).toContain("normal * beyond * ( 2.0 + shadowRadius ) / shadowMapSize.x;");
    expect(fragment).toContain(`min( 1.0, ${SHADOW_BIAS_DISTANCE.toFixed(1)} / max( lightDistance, 1e-4 ) )`);
    // Receivers that cast no shadow (the floor) skip both beyond the distance: no acne to prevent.
    const [receiverOnly] = Object.keys(SHADOW_RECEIVER_ONLY_DEFINES);
    expect(fragment.match(new RegExp(`#ifdef ${receiverOnly}`, "g"))).toHaveLength(2);
    expect(fragment).toContain(`#ifdef ${receiverOnly}\n\treturn lightToPosition;`);
    expect(fragment).toContain(`#ifdef ${receiverOnly}\n\treturn k * k * k * k;`);
    // The basic lookup and everything before the point-light code stay three's own.
    expect(fragment.slice(fragment.indexOf("#elif defined( SHADOWMAP_TYPE_BASIC )", start))).not.toContain("artikin");
    const helpersEnd = fragment.indexOf("\n#endif\n") + "\n#endif\n".length;
    const own = fragment.slice(helpersEnd, start);
    expect(own).toBe(original().shadowmap_pars_fragment.slice(0, own.length));
  });

  it("is idempotent, combines with the sampling patch in any order and leaves unknown layouts untouched", () => {
    const a = original();
    patchPointShadowBias(a);
    patchPointShadowSampling(a);
    const b = original();
    patchPointShadowSampling(b);
    patchPointShadowBias(b);
    expect(a).toEqual(b);
    expect(patchPointShadowBias(a)).toBe(true);
    expect(a).toEqual(b);

    const changed = original().shadowmap_pars_fragment.replace("vec3 lightToPosition = shadowCoord.xyz;", "vec3 lightToPosition = shadowCoord.xyz * 1.0;");
    const unknown = { ...original(), shadowmap_pars_fragment: changed };
    expect(patchPointShadowBias(unknown)).toBe(false);
    expect(unknown).toEqual({ ...original(), shadowmap_pars_fragment: changed });
  });
});