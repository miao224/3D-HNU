/** A camera-centred sky. Project onto the far plane so every view distance sees it. */
export const skyVertex = /* glsl */`
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    #ifdef USE_REVERSED_DEPTH_BUFFER
      gl_Position = vec4(clip.xy, 0., clip.w);
    #else
      gl_Position = clip.xyww;
    #endif
  }
`

export const skyFragment = /* glsl */`
  uniform vec3 zenith;
  uniform vec3 horizon;
  uniform vec3 cloudLight;
  uniform vec3 cloudShade;
  uniform vec3 discColor;
  uniform vec3 sunDirection;
  uniform float stars;
  uniform float time;
  uniform float detail;
  varying vec3 vDirection;

  float hash(vec2 p) {
    vec3 h = fract(p.xyx * vec3(.1031, .11369, .13787));
    h += dot(h, h.yzx + 19.19);
    return fract((h.x + h.y) * h.z);
  }

  float noise(vec2 p) {
    vec2 cell = floor(p);
    vec2 f = fract(p);
    f = f*f*(3. - 2.*f);
    return mix(mix(hash(cell), hash(cell + vec2(1,0)), f.x),
               mix(hash(cell + vec2(0,1)), hash(cell + 1.), f.x), f.y);
  }

  // Break up a billow's edge without turning its bright planes into grain.
  float billows(vec2 p) {
    mat2 turn = mat2(1.64, 1.19, -1.19, 1.64);
    float n = noise(p) * .55;
    p = turn * p + 8.1;
    n += noise(p) * .265;
    p = turn * p + 5.7;
    n += noise(p) * .125;
    if (detail > 0.) {
      p = turn * p;
      n += (noise(p) - .5) * .07;
      if (detail > 1.) n += (noise(turn * p) - .5) * .042;
    }
    return n;
  }

  float starField(vec3 dir) {
    vec2 uv = dir.xz / (dir.y + 1.1) * 215.;
    vec2 cell = floor(uv);
    float seed = hash(cell);
    vec2 centre = vec2(hash(cell + 9.), hash(cell - 5.)) * .6 + .2;
    float r = length(fract(uv) - centre);
    float flicker = .82 + .18 * sin(2.1 * time + seed * 1034.);
    return step(.984, seed) * (1. - smoothstep(.016, .14, r)) * flicker;
  }

  // Cylindrical cloud banks. Wrap across the longitude seam before taking
  // derivatives, then soften and break up the sun-facing edges with noise.
  float bank(vec2 p, float period, float seed) {
    float cell = mod(floor(p.x), period);
    float n = hash(vec2(cell, seed));
    float m = hash(vec2(cell + 43., seed));
    vec2 local = vec2(fract(p.x) - .5, p.y - .23 * m);
    local.x *= 1.03 + .45 * n;
    local.x += (m - .5) * .085;
    local.y /= .76 + n * .75;
    vec2 q = local - vec2(.05 - .16 * m, .13);
    float d = length(q) - .159 - .076 * m;
    d = min(d, length(local - vec2(-.20, .108)) - .102 - .045 * n);
    d = min(d, length(local - vec2(.166, .12)) - .139 - .049 * n);
    d = min(d, length(local - vec2(.294, .068)) - .087);
    d = min(d, length(local - vec2(-.32, .04)) - .081);
    d = min(d, length(local * vec2(.32, 1.) - vec2(.0, .02)) - .14);
    return max(d, -local.y - .018 + .022 * local.x);
  }

  vec3 cumulus(vec3 background, vec2 p, float period, float seed,
               float edgeNoise, float glow, float opacity) {
    float d = bank(p, period, seed) + edgeNoise * .095;
    float cover = 1. - smoothstep(-.013, .009, d);
    if (cover < .001) return background;
    float rim = smoothstep(-.085, -.01, d - edgeNoise * .04);
    float light = smoothstep(.045, .39, p.y + edgeNoise * .18);
    if (detail > 0.) {
      float shade = bank(p + vec2(-.035, .073), period, seed);
      light = mix(light, smoothstep(-.09, .025, shade + .07 * edgeNoise), .45);
    }
    vec3 cloud = mix(cloudShade, cloudLight, light);
    cloud += cloudLight * (.075 + .52 * glow) * rim * (.33 + light);
    return mix(background, cloud, cover * opacity * (1. - .54 * stars));
  }

  void main() {
    vec3 dir = normalize(vDirection);
    float h = max(0., dir.y);
    float alignment = max(0., dot(dir, sunDirection));
    float solarDistance = length(dir - sunDirection);
    vec3 color = mix(horizon, zenith, 1. - exp(-4.35 * h));
    color += discColor * (.18 * pow(alignment, 8.) + .36 * pow(alignment, 70.));
    if (stars > .001 && dir.y > .03) {
      color += stars * starField(dir) * smoothstep(.03, .32, h) * vec3(.71,.86,1.);
    }

    // The same angular direction drives the light and the celestial disc.
    float radius = mix(.025, .032, stars);
    float disc = 1. - smoothstep(radius - .0015, radius + .0015, solarDistance);
    vec3 discLight = mix(discColor, vec3(.7,.84,1.), stars);
    float halo = exp(-solarDistance * 20.) * (1. - stars * .68);
    color += discLight * (halo * 1.2 + disc * 2.4);

    if (dir.y > .005) {
      vec2 uv = dir.xz / (.26 + dir.y);
      vec2 drift = time * vec2(.004, -.0018);
      float longitude = atan(dir.z, dir.x) / 6.2831853;
      float glow = pow(alignment, 7.);
      float ragged = billows(uv * 12. + drift * 6.) - .47;
      float horizonFade = smoothstep(.005, .075, h);
      // High wisps and fine streaks, well behind the rounded lower banks.
      float veil = billows(uv * vec2(1.35, 3.8) + drift);
      float wisps = smoothstep(.57, .76, veil + .11 * ragged);
      color = mix(color, cloudLight, .21 * wisps * horizonFade * (1. - .8 * stars));
      if (detail > 0.) {
        vec2 farBank = vec2(longitude * 15. + time * .003, h * 2.72 - .06);
        color = cumulus(color, farBank, 15., 3., ragged, glow, .77 * horizonFade);
      }
      vec2 nearBank = vec2(longitude * 8. + .32 + time * .004, h * 1.33 - .127);
      color = cumulus(color, nearBank, 8., 7., ragged, glow, horizonFade);
      if (detail > 1.) {
        float streak = smoothstep(.67, .79, noise(uv * vec2(4.8, 8.9) + drift * .39));
        color = mix(color, cloudLight, .039 * streak * smoothstep(.18, .54, h));
      }
    }
    gl_FragColor = vec4(color, 1.);
    #include <colorspace_fragment>
  }
`
