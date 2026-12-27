import { DataTexture, DoubleSide, Material, MeshDepthMaterial, MeshStandardMaterial, RGBADepthPacking, ShaderChunk, Texture } from 'three';

// View space is scaled with the player's body, so fog distance must be converted back to world metres.
ShaderChunk.fog_vertex = `#ifdef USE_FOG
  vFogDepth = - mvPosition.z / length( viewMatrix[0].xyz );
#endif`;

const BODY_GLSL = `
  uniform highp sampler2D uBodies;
  vec4 bodyQ; vec3 bodyP;
  vec3 qrot(vec4 q, vec3 v){ return v + 2.0*cross(q.xyz, cross(q.xyz, v) + q.w*v); }
  void loadBody(float id){
    int i = int(id + 0.5) * 2;
    bodyP = texelFetch(uBodies, ivec2(i,0), 0).xyz;
    bodyQ = texelFetch(uBodies, ivec2(i+1,0), 0);
  }
`;

/**
 * One material for every city surface: intact facades, ground, roofs, fractured shards and debris.
 * aData = (layer, random, body slot, -). Bodies are looked up in a texture so all debris is one draw call.
 */
export function cityMaterial(tex: Texture, bodies: DataTexture | null): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ roughness: 0.92, metalness: 0, side: DoubleSide, envMapIntensity: 0.85 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uCity = { value: tex };
    if (bodies) s.uniforms.uBodies = { value: bodies };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aTint; attribute vec4 aData; attribute vec2 aUv;
        varying vec2 vCUv; varying vec4 vTint; varying vec3 vWN; varying vec3 vWP; flat varying vec2 vLR;
        ${bodies ? BODY_GLSL : ''}`)
      .replace('#include <beginnormal_vertex>', `
        vec3 objectNormal = normal;
        ${bodies ? 'loadBody(aData.z); objectNormal = qrot(bodyQ, objectNormal);' : ''}
        vWN = objectNormal;`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = position;
        ${bodies ? 'transformed = qrot(bodyQ, transformed) + bodyP;' : ''}
        vCUv = aUv; vTint = aTint; vLR = vec2(aData.x, aData.y); vWP = transformed;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform mediump sampler2DArray uCity;
        varying vec2 vCUv; varying vec4 vTint; varying vec3 vWN; varying vec3 vWP; flat varying vec2 vLR;
        float glassMask; vec3 roomLight;
        float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }`)
      .replace('#include <map_fragment>', `
        vec4 cityTexel = texture(uCity, vec3(vCUv, floor(vLR.x + 0.5)));
        glassMask = cityTexel.a * step(0.02, vTint.a);
        roomLight = vec3(0.0);
        diffuseColor.rgb = cityTexel.rgb * mix(vTint.rgb * 2.0, vec3(1.0), glassMask);
        if (glassMask > 0.01) {
          if (gl_FrontFacing) {
            // Interior mapping: a cheap box room behind every pane.
            vec3 n = normalize(vWN), v = normalize(vWP - cameraPosition);
            vec3 t = normalize(vec3(n.z, 0.0, -n.x) + 1e-5);
            vec3 d = vec3(dot(v,t)/4.0, v.y/3.6, -dot(v,n)/4.5) + 1e-5;
            vec2 cell = floor(vCUv);
            vec3 p = vec3(fract(vCUv), 0.0);
            vec3 k = (step(0.0, d) - p) / d;
            float tm = min(k.x, min(k.y, k.z));
            vec3 h = p + d*tm;
            float r = h21(cell + vLR.y*0.37);
            vec3 wall = mix(vec3(0.42,0.36,0.29), vec3(0.28,0.33,0.38), r);
            vec3 c = tm == k.z ? wall * (0.7 + 0.3*step(0.12, abs(h.x - r))) : tm == k.y ? (d.y > 0.0 ? vec3(0.75) * (0.5 + step(abs(h.x-0.5),0.12)*step(abs(h.z-0.5),0.3)*2.5) : wall*0.4) : wall*0.65;
            float lit = step(0.62, h21(cell*1.7 + vLR.y));
            roomLight = c * mix(0.055, 0.62, lit) * mix(vec3(0.8,0.9,1.0), vec3(1.0,0.82,0.55), lit) * (1.0 - 0.55*h.z);
          } else {
            roomLight = vec3(0.55, 0.62, 0.7);
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5,0.58,0.64), glassMask);
        }
        if (!gl_FrontFacing && glassMask < 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5,0.47,0.42), 0.75);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.06, glassMask);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = glassMask * 0.62;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += roomLight * glassMask;');
  };
  m.customProgramCacheKey = () => (bodies ? 'city-b' : 'city');
  return m;
}

export function bodyDepthMaterial(bodies: DataTexture): Material {
  const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
  m.onBeforeCompile = (s) => {
    s.uniforms.uBodies = { value: bodies };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n attribute vec4 aData; ${BODY_GLSL}`)
      .replace('#include <begin_vertex>', 'loadBody(aData.z); vec3 transformed = qrot(bodyQ, position) + bodyP;');
  };
  m.customProgramCacheKey = () => 'city-depth';
  return m;
}
