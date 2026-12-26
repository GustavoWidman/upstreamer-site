/**
 * The programs of the renderer, in the order they run: the shadow of a view, the lit view at a few
 * samples for each character, the trail of what moves fast, the character for each cell, and the
 * characters at the full resolution of the screen.
 */

/** Rows of the instance data of a piece, twelve numbers in three attributes. See `Batch`. */
export const PIECE = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in float along;
layout(location=3) in vec4 stand; // angle, z, distance from the shaft, scale
layout(location=4) in vec4 look; // accent, light, reach of the lit arc, where it starts
layout(location=5) in vec4 lean; // tilt about x and y, offset in x and y
uniform mat3 turn;
uniform mat4 toLight;
uniform vec2 centre, box;
uniform float scale, depth;
uniform bool shadow;
out vec3 vNormal, vView, vPlace, vPart;
out vec4 vLight;
out float vAlong;
flat out vec4 vLook;
void main() {
  float c = cos(stand.x), s = sin(stand.x);
  mat3 spin = mat3(c, s, 0., -s, c, 0., 0., 0., 1.);
  vec3 p = spin * (position * stand.w + vec3(stand.z, 0., 0.));
  vec3 n = spin * normal;
  if (lean.x != 0. || lean.y != 0.) {
    float cx = cos(lean.x), sx = sin(lean.x), cy = cos(lean.y), sy = sin(lean.y);
    mat3 tilt = mat3(1., 0., 0., 0., cx, sx, 0., -sx, cx) * mat3(cy, 0., -sy, 0., 1., 0., sy, 0., cy);
    p = tilt * p;
    n = tilt * n;
  }
  p += vec3(lean.zw, stand.y);
  vPart = position;
  vAlong = along;
  vLook = look;
  vPlace = p;
  if (shadow) {
    gl_Position = toLight * vec4(p, 1.);
    return;
  }
  vView = turn * p;
  vNormal = turn * n;
  vLight = toLight * vec4(p + n * .012, 1.);
  float w = 1. - vView.z * depth;
  vec2 px = centre + scale * vec2(vView.x, -vView.y) / w;
  gl_Position = vec4((px / box * 2. - 1.) * vec2(1., -1.) * w, -vView.z * .06, w);
}`;

export const SHADOW = `#version 300 es
precision mediump float;
void main() {}`;

/** Towards the lamp, in the space of the view. The renderer aims the shadow with the same one. */
export const LAMP: [number, number, number] = [-0.52, 0.62, 0.587];

export const LIT = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vNormal, vView, vPlace, vPart;
in vec4 vLight;
in float vAlong;
flat in vec4 vLook;
uniform sampler2DShadow shadows;
uniform float depth, shade, gain, hubward, grain;
uniform vec4 pulse; // where along the shaft, how wide, how strong
out vec4 colour;
const float TAU = 6.2831853;

float lit() {
  vec3 q = vLight.xyz / vLight.w * .5 + .5;
  if (shade < .01 || any(lessThan(q.xy, vec2(0.))) || any(greaterThan(q, vec3(1.)))) return 1.;
  float e = 1.3 / 1024.;
  q.z -= .002;
  return .25 * (texture(shadows, q + vec3(-e, -e, 0.)) + texture(shadows, q + vec3(e, -e, 0.))
    + texture(shadows, q + vec3(-e, e, 0.)) + texture(shadows, q + vec3(e, e, 0.)));
}

void main() {
  vec3 n = normalize(vNormal), v = normalize(vec3(-vView.xy * depth, 1.));
  if (dot(n, v) < 0.) n = -n;
  float facing = max(dot(n, vec3(${LAMP.join(",")})), 0.), sun = mix(1., lit(), shade);
  // A studio for metal: a big soft lamp, a strip on the right, a low bounce and a bright ceiling.
  vec3 r = reflect(-v, n);
  float key = smoothstep(.74, .93, dot(r, normalize(vec3(-.5, .62, .6))));
  float strip = smoothstep(.72, .95, dot(r, normalize(vec3(.9, .1, .3))));
  float low = smoothstep(.55, .95, dot(r, normalize(vec3(-.35, -.85, .25))));
  float ceiling = smoothstep(.15, .95, r.y);
  float edge = pow(1. - max(dot(n, v), 0.), 3.);
  float l = .03 + .42 * facing * facing * sun + .1 * facing * sun + .7 * key * mix(.25, 1., sun)
    + .34 * strip + .12 * low + .16 * ceiling * mix(.45, 1., sun) + .14 * edge * (.4 + .6 * sun);
  // Blades grow dark towards the hub and behind their leading edge, which keeps them apart.
  l *= mix(1., mix(.5, 1.2, smoothstep(.3, .8, vPart.x)) * mix(.38, 1.45, smoothstep(-.26, .22, vPart.z)), hubward);
  if (vAlong > 0. && grain > 0.) {
    // Marks of the lathe, always about as fine as a character whatever the size on the screen.
    float fine = log2(1. / (max(fwidth(vAlong), 1e-5) * 11.)), octave = exp2(floor(fine));
    l *= 1. + grain * mix(sin(vAlong * octave * TAU), sin(vAlong * octave * 2. * TAU), smoothstep(.35, .65, fract(fine)));
  }
  float accent = vLook.x;
  if (vLook.z >= 0.) {
    // A rim that measures: lit from the start as far as the arc reaches, dark after it, and one
    // bright mark which turns with the part.
    float past = mod(atan(vPlace.y, vPlace.x) - vLook.w, TAU);
    float mark = abs(mod(atan(vPart.y, vPart.x) + TAU * .5, TAU) - TAU * .5);
    float body = .55 + .45 * l;
    l = past < vLook.z ? .95 * body : .2 * l;
    l = mix(l, 2.6, 1. - smoothstep(.07, .11, mark));
  }
  if (pulse.z > 0.) {
    float d = (vPlace.z - pulse.x) / pulse.y, glow = exp(-d * d) * pulse.z;
    l += glow * (.25 + .75 * max(n.z * .3 + .5, 0.));
    accent = max(accent, min(glow * 1.6, 1.));
  }
  l = 1. - exp(-l * vLook.y * gain * 1.55);
  colour = vec4(l, l * accent, 0., 1.);
}`;

export const FULL = `#version 300 es
void main() {
  gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1., 0., 1.);
}`;

export const TRAIL = `#version 300 es
precision mediump float;
uniform sampler2D picture;
uniform float share;
out vec4 colour;
void main() {
  colour = vec4(texelFetch(picture, ivec2(gl_FragCoord.xy), 0).rgb, share);
}`;

/** The most places for words one picture leaves free. */
export const MOST_WORDS = 20;

/**
 * Looks at a cell in six places and takes the character whose ink lies most like the light does.
 * Writes the character, the brightness and the share of accent.
 */
export const CHOOSE = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D picture, shapes;
uniform int characters;
uniform vec2 grid, cell;
uniform vec4 words[${MOST_WORDS}];
// How much of the light each takes, and over how many pixels around it.
uniform vec2 clearing[${MOST_WORDS}];
uniform float contrast;
out vec4 colour;
void main() {
  vec2 at = floor(gl_FragCoord.xy);
  float v[6];
  float accent = 0., sum = 0., most = 0.;
  for (int i = 0; i < 6; i++) {
    vec2 t = texture(picture, (at + (vec2(i & 1, i >> 1) * 2. + 1.) / vec2(4., 6.)) / grid).rg;
    v[i] = t.r;
    sum += t.r;
    accent += t.g;
    most = max(most, t.r);
  }
  vec2 px = vec2(at.x + .5, grid.y - at.y - .5) * cell;
  float left = 1.;
  for (int i = 0; i < ${MOST_WORDS}; i++) {
    if (clearing[i].x <= 0.) continue;
    float away = length(max(vec2(0.), max(words[i].xy - px, px - words[i].zw)));
    left *= mix(1., smoothstep(0., clearing[i].y, away), clearing[i].x);
  }
  if (most * left < .02) {
    colour = vec4(0.);
    return;
  }
  for (int i = 0; i < 6; i++) v[i] = pow(v[i] / most, contrast) * most * left;
  vec3 below = vec3(v[0], v[1], v[2]), above = vec3(v[3], v[4], v[5]);
  float nearest = 1e9;
  int best = 0;
  for (int i = 0; i < characters; i++) {
    vec3 a = texelFetch(shapes, ivec2(i, 0), 0).rgb - below;
    vec3 b = texelFetch(shapes, ivec2(i, 1), 0).rgb - above;
    float off = dot(a, a) + dot(b, b);
    if (off < nearest) {
      nearest = off;
      best = i;
    }
  }
  colour = vec4(float(best) / 255., (sum / 6. * .45 + most * .55) * left, sum > 0. ? accent / sum : 0., 1.);
}`;

export const TYPE = `#version 300 es
precision highp float;
uniform sampler2D cells, sheet;
uniform vec2 size, cell;
uniform float rows, solid;
uniform vec3 ground, dark, bright, accentDark, accentBright;
out vec4 colour;
void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y), at = floor(p / cell), q = p - at * cell;
  vec4 t = texelFetch(cells, ivec2(at.x, rows - 1. - at.y), 0);
  float ink = texelFetch(sheet, ivec2(q.x + floor(t.r * 255. + .5) * cell.x, q.y), 0).r;
  vec3 plain = mix(dark, bright, smoothstep(.02, .86, t.g));
  vec3 accent = mix(accentDark, accentBright, smoothstep(.02, .92, t.g));
  // A little light behind the character holds the shape together.
  float cover = max(ink, .16 * t.g);
  vec3 hue = mix(plain, accent, smoothstep(.12, .6, t.b));
  colour = mix(vec4(hue * cover, cover), vec4(mix(ground, hue, cover), 1.), solid);
}`;
