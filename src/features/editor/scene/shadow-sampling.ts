import * as THREE from "three";

/** Fixed samples per point-light shadow lookup (each one is a hardware 2×2 PCF tap). */
export const POINT_SHADOW_SAMPLES = 12;
const MARKER = "ARTIKIN_POINT_SHADOW_SAMPLES";

type ShaderChunks = Record<string, string>;

/**
 * three r187 filters point-light shadows with 5 Vogel-disk taps rotated by per-pixel noise, which
 * is meant to be resolved by temporal anti-aliasing. Without TAA the penumbra shows as stippled
 * grain on the body, so use a fixed rotation with more taps instead: smooth, stable soft shadows
 * (ARCHITECTURE §9.6). Idempotent; returns false (leaving three untouched) if the chunk changed.
 */
export function patchPointShadowSampling(chunks: ShaderChunks = THREE.ShaderChunk as unknown as ShaderChunks): boolean {
  const source = chunks.shadowmap_pars_fragment;
  if (typeof source !== "string") return false;
  if (source.includes(MARKER)) return true;
  const start = source.indexOf("float getPointShadow( samplerCubeShadow");
  if (start < 0) return false;
  const noise = "float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;";
  const loop = "for ( int i = 0; i < 5; i ++ ) {";
  const sample = "vogelDiskSample( i, 5, phi )";
  const average = "shadow *= 0.2;";
  const tail = source.slice(start);
  if (![noise, loop, sample, average].every((s) => tail.includes(s))) return false;
  chunks.shadowmap_pars_fragment =
    source.slice(0, start) +
    tail
      .replace(noise, `float phi = 0.0; // ${MARKER}`)
      .replace(loop, `for ( int i = 0; i < ${POINT_SHADOW_SAMPLES}; i ++ ) {`)
      .replace(sample, `vogelDiskSample( i, ${POINT_SHADOW_SAMPLES}, phi )`)
      .replace(average, `shadow *= ${(1 / POINT_SHADOW_SAMPLES).toFixed(8)};`);
  return true;
}

/** Distance (m) from a bulb up to which the shadow offsets work as tuned for person-sized scenes. */
export const SHADOW_BIAS_DISTANCE = 5;
const BIAS_MARKER = "ARTIKIN_POINT_SHADOW_BIAS";
/**
 * Material defines for surfaces that receive shadows but cast none (the floor): they can't shadow
 * themselves, so far from a bulb they need no offset against acne (`patchPointShadowBias`).
 */
export const SHADOW_RECEIVER_ONLY_DEFINES: Readonly<Record<string, string>> = { ARTIKIN_SHADOW_RECEIVER_ONLY: "" };

const glslFloat = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/**
 * Point-light shadow offsets for bulbs far from what they light (ARCHITECTURE §9.14). three moves each
 * lookup by a constant normal offset (meters) and by a constant bias in perspective depth, which is an
 * offset of bias · z² / near along the light ray. Both are tuned for bulbs a few meters from a
 * person-sized figure. A bulb lighting a 60 m figure from 80 m away would get a depth offset of 50 m
 * (no shadow at all) and a normal offset far below a shadow texel (acne). Beyond
 * `SHADOW_BIAS_DISTANCE` the lookup therefore also moves along the surface normal by the footprint of
 * a shadow texel plus the filter, which grows with the distance — enough to clear acne at any
 * incidence — and the depth offset stays what it is at that distance, so people standing next to a
 * giant keep shadows that touch their feet. Surfaces that cast no shadow (the floor,
 * `SHADOW_RECEIVER_ONLY_DEFINES`) can't shadow themselves: beyond the distance they get no normal
 * offset and a depth offset that fades out, so a person lit by a far bulb keeps a shadow at its feet.
 * Within the distance nothing changes.
 *
 * Both happen inside `getPointShadow`, per fragment along the interpolated world normal (like three's
 * sun-light shadows), so every caller gets them: three's lights, the shadow-only floor and imported
 * VRM materials (MToon runs its own light loop). Computed per vertex, the floor — one quad hundreds
 * of meters wide — would carry the offset of its far corners everywhere. Smaller scenes scale the
 * constant offsets through the light's uniforms (`light-bulb.tsx`). Idempotent; returns false
 * (leaving three untouched) if a chunk changed.
 */
export function patchPointShadowBias(chunks: ShaderChunks = THREE.ShaderChunk as unknown as ShaderChunks): boolean {
  const vertex = chunks.shadowmap_vertex;
  const parsVertex = chunks.shadowmap_pars_vertex;
  const fragment = chunks.shadowmap_pars_fragment;
  if ([vertex, parsVertex, fragment].some((chunk) => typeof chunk !== "string")) return false;
  if (vertex.includes(BIAS_MARKER)) return true;
  const coordLine = "vPointShadowCoord[ i ] = pointShadowMatrix[ i ] * shadowWorldPosition;";
  const pointShadow = "float getPointShadow( samplerCubeShadow";
  const position = "vec3 lightToPosition = shadowCoord.xyz;";
  const depthTerms = [
    "float depthA = - shadowCameraNear / depthRange - shadowBias;",
    "float depthA = shadowCameraFar / depthRange + shadowBias;",
  ];
  const start = fragment.indexOf(pointShadow);
  if (!vertex.includes(coordLine) || start < 0) return false;
  // Only the soft (cube-depth) lookup changes, the one the editor renders with; the basic one follows it.
  const next = fragment.indexOf("float getPointShadow(", start + pointShadow.length);
  const end = next < 0 ? fragment.length : next;
  const lookup = fragment.slice(start, end);
  const known = [position, ...depthTerms, "float lightDistance = length( lightToPosition );"];
  if (!known.every((line) => lookup.includes(line))) return false;
  const distance = glslFloat(SHADOW_BIAS_DISTANCE);
  const helpers = [
    "#if defined( USE_SHADOWMAP ) && NUM_POINT_LIGHT_SHADOWS > 0",
    `// ${BIAS_MARKER}: beyond ${distance} m from a bulb, the lookup moves along the normal by the`,
    "// footprint of a shadow texel plus the filter, and the depth offset (bias · z² / near) stays constant.",
    "varying vec3 vArtikinPointShadowNormal;",
    "vec3 artikinPointShadowPosition( const in vec3 lightToPosition, const in float shadowRadius, const in vec2 shadowMapSize ) {",
    "\t#ifdef ARTIKIN_SHADOW_RECEIVER_ONLY",
    "\treturn lightToPosition;",
    "\t#else",
    `\tfloat beyond = max( 0.0, length( lightToPosition ) - ${distance} );`,
    "\tfloat length2 = dot( vArtikinPointShadowNormal, vArtikinPointShadowNormal );",
    "\tvec3 normal = length2 > 0.0 ? vArtikinPointShadowNormal * inversesqrt( length2 ) : vec3( 0.0 );",
    "\treturn lightToPosition + normal * beyond * ( 2.0 + shadowRadius ) / shadowMapSize.x;",
    "\t#endif",
    "}",
    "float artikinShadowDepthScale( const in float lightDistance ) {",
    `\tfloat k = min( 1.0, ${distance} / max( lightDistance, 1e-4 ) );`,
    "\t#ifdef ARTIKIN_SHADOW_RECEIVER_ONLY",
    "\treturn k * k * k * k;",
    "\t#else",
    "\treturn k * k;",
    "\t#endif",
    "}",
    "#endif",
    "",
  ].join("\n");
  chunks.shadowmap_pars_vertex = `${parsVertex}\n#if defined( USE_SHADOWMAP ) && NUM_POINT_LIGHT_SHADOWS > 0\nvarying vec3 vArtikinPointShadowNormal;\n#endif\n`;
  chunks.shadowmap_vertex = vertex.replace(coordLine, `${coordLine}\n\t\t\tvArtikinPointShadowNormal = shadowWorldNormal; // ${BIAS_MARKER}`);
  let patched = lookup.replace(position, "vec3 lightToPosition = artikinPointShadowPosition( shadowCoord.xyz, shadowRadius, shadowMapSize );");
  for (const term of depthTerms) patched = patched.replace(term, term.replace("shadowBias;", "shadowBias * artikinShadowDepthScale( lightDistance );"));
  chunks.shadowmap_pars_fragment = `${helpers}${fragment.slice(0, start)}${patched}${fragment.slice(end)}`;
  return true;
}