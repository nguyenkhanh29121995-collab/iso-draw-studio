/**
 * What lies under the drawing: the paper sheets (draw.io page view) and the procedural grid.
 */
import * as THREE from 'three';
import type { paperTiles } from '../../core/paper';
import { S } from '../shapes3d';

type Tiles = NonNullable<ReturnType<typeof paperTiles>>;

/** Adds one white sheet per printable tile `t` to `paperG` (already emptied), with a faint shadow
 *  under them and dashed page breaks between them. */
export function addPaperSheets(paperG: THREE.Group, t: Tiles, sheet: string, dark: boolean) {
  const x0 = t.i0 * t.tw * S, z0 = t.j0 * t.th * S, w = t.cols * t.tw * S, h = t.rows * t.th * S;
  const plane = (pw: number, ph: number, color: string, opacity: number, y: number, dx = 0, dz = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 }));
    m.rotation.x = -Math.PI / 2; m.position.set(x0 + pw / 2 + dx, y, z0 + ph / 2 + dz); m.renderOrder = -2;
    return m;
  };
  // soft lift: a faint shadow peeking out under the sheets, then the sheets themselves
  paperG.add(plane(w, h, '#000000', dark ? .35 : .07, -.04, 3 * S, 5 * S));
  paperG.add(plane(w, h, sheet, 1, -.035));
  const line = (pts: number[], color: string, dashed: boolean, opacity: number) => {
    const g = new THREE.BufferGeometry().setFromPoints(Array.from({ length: pts.length / 2 }, (_, i) => new THREE.Vector3(pts[i * 2], -.001, pts[i * 2 + 1])));
    const mat = dashed ? new THREE.LineDashedMaterial({ color, dashSize: 7 * S, gapSize: 5 * S, transparent: true, opacity })
      : new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    const l = new THREE.LineSegments(g, mat); if (dashed) l.computeLineDistances();
    return l;
  };
  const edge = dark ? '#4a463c' : '#cbc2ae', brk = dark ? '#6a6456' : '#a99f88';
  paperG.add(line([x0, z0, x0 + w, z0, x0 + w, z0, x0 + w, z0 + h, x0 + w, z0 + h, x0, z0 + h, x0, z0 + h, x0, z0], edge, false, 1));
  const breaks: number[] = [];
  for (let c = 1; c < t.cols; c++) breaks.push(x0 + c * t.tw * S, z0, x0 + c * t.tw * S, z0 + h);
  for (let r = 1; r < t.rows; r++) breaks.push(x0, z0 + r * t.th * S, x0 + w, z0 + r * t.th * S);
  if (breaks.length) paperG.add(line(breaks, brk, true, .9));
}

/** The grid plane (`spanPx` wide) centred near the camera target (`viewX`, `viewY` in px). */
export function createGridMesh(dark: boolean, spanPx: number, viewX: number, viewY: number): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  // One world-anchored procedural grid avoids finite helper edges, moving
  // origins, and different spacing for minor/major lines at low zoom.
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { minorColor: { value: new THREE.Color(dark ? '#2b2924' : '#e9e2d4') }, majorColor: { value: new THREE.Color(dark ? '#3c3930' : '#d6ccb9') }, center: { value: new THREE.Vector2() }, fadeR: { value: 1e6 } },
    vertexShader: `varying vec2 worldGrid; void main() { vec4 p = modelMatrix * vec4(position, 1.0); worldGrid = p.xz; gl_Position = projectionMatrix * viewMatrix * p; }`,
    fragmentShader: `varying vec2 worldGrid;
        uniform vec3 minorColor; uniform vec3 majorColor; uniform vec2 center; uniform float fadeR;
        float gridLine(float interval) {
          vec2 coord = worldGrid / interval;
          vec2 derivative = max(fwidth(coord), vec2(0.00001));
          vec2 distanceToLine = abs(fract(coord + 0.5) - 0.5) / derivative;
          return 1.0 - min(min(distanceToLine.x, distanceToLine.y), 1.0);
        }
        void main() {
          float minor = gridLine(${(10 * S).toFixed(8)});
          float major = gridLine(${(100 * S).toFixed(8)});
          float alpha = max(minor * 0.58, major * 0.78);
          // soften the grid towards the edges of the view so the paper, not the grid, frames the diagram
          alpha *= 1.0 - smoothstep(0.65, 1.0, length(worldGrid - center) / max(fadeR, 0.0001));
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(mix(minorColor, majorColor, major), alpha);
        }`
  });
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(spanPx * S, spanPx * S), material);
  grid.rotation.x = -Math.PI / 2;
  const gx = Math.round(viewX / 100) * 100 * S;
  const gz = Math.round(viewY / 100) * 100 * S;
  grid.position.set(gx, -.003, gz);
  // Draw the grid before every other see-through object. Transparent objects are otherwise sorted
  // by distance to the camera, and a lifted (hovered) container could end up drawn BEFORE the
  // grid — the grid lines then painted over its floor, as if the block had sunk into the canvas.
  grid.renderOrder = -10;
  return grid;
}
