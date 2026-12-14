import React, { useEffect, useRef } from 'react';

const MAX_GLASS_RECTS = 12;

const VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2(
    float((gl_VertexID & 1) << 2) - 1.0,
    float((gl_VertexID & 2) << 1) - 1.0
  );
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform float uTime;
uniform float uScrollY;
uniform vec2 uPointer;
uniform float uPointerActive;
uniform float uDark;
uniform int uCount;
uniform vec4 uRects[${MAX_GLASS_RECTS}];
uniform float uRadii[${MAX_GLASS_RECTS}];

const float RIM_WIDTH = 38.0;
const float BEND = 1.4;
const float DISPERSION = 0.22;
const float ZOOM = 1.06;
const float HIGHLIGHT = 0.9;

float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

vec3 sampleCaustics(vec2 cssPos) {
  vec2 uv = cssPos / max(uResolution, vec2(1.0));
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 aspUv = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
  float scrollPhase = uScrollY / max(uResolution.y, 1.0);
  float t = uTime * 0.85;

  vec2 p = aspUv * 3.4 + vec2(0.0, scrollPhase * 1.1);
  float v = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i) + 1.0;
    vec2 q = p * (0.8 + fi * 0.35);
    q.x += sin(q.y * 1.4 + t * (0.35 + fi * 0.08) + fi) * 0.55;
    q.y += cos(q.x * 1.3 - t * (0.31 + fi * 0.06) + fi * 1.7) * 0.55;
    float ridge = abs(sin(q.x + q.y) + cos(q.x - q.y));
    v += exp(-ridge * 2.8) / fi;
  }
  float caustic = clamp(v * 0.78, 0.0, 1.0);

  float baseGrad = clamp(0.5 + aspUv.y * 0.4 + aspUv.x * 0.15 / max(aspect, 1.0), 0.0, 1.0);
  vec3 lightCol = mix(vec3(0.958, 0.976, 0.996), vec3(0.80, 0.865, 0.945), baseGrad * 0.72);
  lightCol = mix(lightCol, vec3(0.32, 0.43, 0.58), smoothstep(0.16, 0.68, caustic) * 0.62);
  lightCol = mix(lightCol, vec3(1.0), smoothstep(0.55, 0.95, caustic) * 0.90);

  vec3 darkCol = mix(vec3(0.024, 0.039, 0.075), vec3(0.055, 0.094, 0.165), baseGrad * 0.82);
  darkCol = mix(darkCol, vec3(0.165, 0.29, 0.463), smoothstep(0.18, 0.68, caustic) * 0.58);
  darkCol = mix(darkCol, vec3(0.83, 0.91, 1.0), smoothstep(0.60, 0.96, caustic) * 0.68);
  vec2 gridPos = vec2(cssPos.x, cssPos.y + uScrollY * 0.28);
  vec2 gridCell = mod(gridPos, 72.0);
  float gridLine = max(step(gridCell.x, 1.0), step(gridCell.y, 1.0));
  darkCol += vec3(0.85, 0.92, 1.0) * (gridLine * 0.035);
  return mix(lightCol, darkCol, uDark);
}

float smoothRectSdf(vec2 p, vec2 halfSize, float rad) {
  float smoothR = min(min(halfSize.x, halfSize.y), max(rad + RIM_WIDTH * 0.35, RIM_WIDTH * 0.6));
  return sdRoundedBox(p, halfSize, smoothR);
}

void main() {
  vec2 cssPos = vec2(vUv.x * uResolution.x, (1.0 - vUv.y) * uResolution.y);
  vec3 bg = sampleCaustics(cssPos);

  float minD = 1e6;
  int hitIdx = -1;

  for (int i = 0; i < ${MAX_GLASS_RECTS}; i++) {
    if (i >= uCount) break;
    vec4 rect = uRects[i];
    float rad = uRadii[i];

    // Contact shadow offset +10px downward
    float shadowD = sdRoundedBox(cssPos - (rect.xy + vec2(0.0, 10.0)), rect.zw, rad);
    float lightShadowAlpha = smoothstep(28.0, -3.0, shadowD) * 0.14;
    vec3 lightShadowedBg = mix(bg, bg * vec3(0.74, 0.78, 0.85), lightShadowAlpha);
    float darkShadowMask = smoothstep(28.0, -3.0, shadowD) * 0.34;
    vec3 darkShadowedBg = bg * (1.0 - darkShadowMask);
    bg = mix(lightShadowedBg, darkShadowedBg, uDark);

    float d = sdRoundedBox(cssPos - rect.xy, rect.zw, rad);
    if (d < minD) {
      minD = d;
      hitIdx = i;
    }
  }

  if (hitIdx < 0 || minD >= 1.5) {
    fragColor = vec4(bg, 1.0);
    return;
  }

  vec4 rect = uRects[hitIdx];
  float rad = uRadii[hitIdx];
  vec2 localPos = cssPos - rect.xy;

  float distInsideEdge = max(-minD, 0.0);
  float t = clamp(distInsideEdge / RIM_WIDTH, 0.0, 1.0);
  float omt = 1.0 - t;
  float m = 1.0 - sqrt(max(0.0, 1.0 - omt * omt));

  // Smoothed corner normal via finite differences
  float eps = 1.5;
  float gx = smoothRectSdf(localPos + vec2(eps, 0.0), rect.zw, rad) -
             smoothRectSdf(localPos - vec2(eps, 0.0), rect.zw, rad);
  float gy = smoothRectSdf(localPos + vec2(0.0, eps), rect.zw, rad) -
             smoothRectSdf(localPos - vec2(0.0, eps), rect.zw, rad);
  vec2 n = vec2(gx, gy);
  float nLen = length(n);
  n = nLen > 1e-4 ? n / nLen : vec2(0.0, -1.0);

  // Magnification + curved rim refraction + RGB chromatic dispersion (only on curved rim!)
  vec2 baseSample = rect.xy + localPos / ZOOM;
  vec3 glassCol;
  if (m > 0.002) {
    vec2 offset = -n * m * RIM_WIDTH * BEND;
    float r = sampleCaustics(baseSample + offset * (1.0 - DISPERSION)).r;
    float g = sampleCaustics(baseSample + offset).g;
    float b = sampleCaustics(baseSample + offset * (1.0 + DISPERSION)).b;
    glassCol = vec3(r, g, b);
  } else {
    glassCol = sampleCaustics(baseSample);
  }

  // Light-Studio Crystal Veil & Inner Bevel vs. Dark Smoked-Glass Legibility Taming
  float interior = 1.0 - m * 0.72;
  vec3 lightGlass = mix(glassCol, vec3(0.976, 0.984, 0.996), 0.36 * interior);
  float bevelMask = smoothstep(6.2, 1.4, distInsideEdge) * smoothstep(0.0, 1.8, distInsideEdge);
  float downwardWeight = 0.42 + 0.58 * max(dot(n, vec2(0.15, 1.0)), 0.0);
  lightGlass -= vec3(0.062, 0.056, 0.048) * bevelMask * downwardWeight;

  vec3 darkGlass = glassCol + vec3(0.025, 0.032, 0.048) * (0.45 + 0.55 * m);
  darkGlass -= max(darkGlass - 0.58, 0.0) * 0.7;

  // Pointer-tracked specular rim + opposite-edge bounce + studio/ambient reflection
  vec2 toPtr = uPointer - cssPos;
  float ptrLen = length(toPtr);
  vec2 ptrDir = ptrLen > 1.0 ? toPtr / ptrLen : normalize(vec2(-0.35, -0.94));
  vec2 lightDir = normalize(mix(normalize(vec2(-0.35, -0.94)), ptrDir, uPointerActive));

  float frontSpec = pow(max(dot(n, lightDir), 0.0), 5.0);
  float backSpec = pow(max(dot(-n, lightDir), 0.0), 5.0) * 0.42;
  float topKey = pow(max(dot(n, normalize(vec2(-0.35, -0.94))), 0.0), 3.0);

  float rimLine = smoothstep(3.4, 0.0, distInsideEdge);
  float rimGlow = pow(m, 2.2) * 0.36;

  float lightSpecWeight = (frontSpec + backSpec + topKey * 0.45) * (rimLine + rimGlow) * HIGHLIGHT * 0.78;
  lightGlass = mix(lightGlass, vec3(1.0), clamp(lightSpecWeight, 0.0, 1.0));

  float ambientRim = 0.14;
  float darkSpecStrength = (frontSpec + backSpec) * (rimLine * 1.15 + rimGlow) + ambientRim * rimLine;
  darkGlass += vec3(0.95, 0.98, 1.0) * darkSpecStrength * HIGHLIGHT * (0.55 + 0.45 * uPointerActive);

  glassCol = mix(lightGlass, darkGlass, uDark);

  float edgeAlpha = smoothstep(0.5, -0.5, minD);
  vec3 finalCol = mix(bg, clamp(glassCol, 0.0, 1.0), edgeAlpha);
  fragColor = vec4(finalCol, 1.0);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

interface LiquidGlassCanvasProps {
  paused?: boolean;
}

/**
 * Viewport-fixed WebGL2 Liquid Glass & Caustics renderer for mobile viewports.
 * Automatically tracks up to 12 visible [data-glass] elements and falls back to CSS backdrop-filter.
 */
export const LiquidGlassCanvas: React.FC<LiquidGlassCanvasProps> = ({ paused = false }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('zeroapply_glass_pause', { detail: paused }));
  }, [paused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rootEl = document.documentElement;
    const isMobileViewport = () => window.innerWidth < 768;

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });

    const program = gl ? createProgram(gl) : null;
    if (!gl || !program) {
      rootEl.setAttribute('data-liquid-glass-active', 'fallback');
      return () => {
        rootEl.removeAttribute('data-liquid-glass-active');
      };
    }

    rootEl.setAttribute('data-liquid-glass-active', 'webgl2');

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.useProgram(program);

    const uResolution = gl.getUniformLocation(program, 'uResolution');
    const uTime = gl.getUniformLocation(program, 'uTime');
    const uScrollY = gl.getUniformLocation(program, 'uScrollY');
    const uPointer = gl.getUniformLocation(program, 'uPointer');
    const uPointerActive = gl.getUniformLocation(program, 'uPointerActive');
    const uDark = gl.getUniformLocation(program, 'uDark');
    const uCount = gl.getUniformLocation(program, 'uCount');
    const uRects = gl.getUniformLocation(program, 'uRects[0]');
    const uRadii = gl.getUniformLocation(program, 'uRadii[0]');

    const rectsBuf = new Float32Array(MAX_GLASS_RECTS * 4);
    const radiiBuf = new Float32Array(MAX_GLASS_RECTS);

    let trackedElements: HTMLElement[] = [];
    const radiusCache = new WeakMap<HTMLElement, number>();
    let cachedStageEl: HTMLElement | null = null;
    let rectCount = 0;
    let dirty = true;
    let rectsDirty = true;
    let rafId = 0;
    let isHidden = document.hidden;
    let maxViewportHeight = window.innerHeight;
    let isKeyboardOpen = false;
    let lastDrawMs = 0;

    const reducedMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let prefersReduced = reducedMotionMq.matches || rootEl.classList.contains('reduce-motion');
    let darkTheme = rootEl.classList.contains('dark');

    let targetPtrX = window.innerWidth * 0.5;
    let targetPtrY = window.innerHeight * 0.25;
    let ptrX = targetPtrX;
    let ptrY = targetPtrY;
    let targetPtrActive = 0;
    let ptrActive = 0;

    let cachedCanvasRect = { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };

    const resizeCanvas = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      const rect = canvas.getBoundingClientRect();
      const cssW = rect.width > 1 ? rect.width : window.innerWidth;
      const cssH = rect.height > 1 ? rect.height : window.innerHeight;
      cachedCanvasRect = { left: rect.left, top: rect.top, width: cssW, height: cssH };
      const w = Math.max(1, Math.floor(cssW * dpr));
      const h = Math.max(1, Math.floor(cssH * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      dirty = true;
    };

    const collectTrackedElements = () => {
      trackedElements = Array.from(document.querySelectorAll<HTMLElement>('[data-glass]'));
      cachedStageEl = document.querySelector<HTMLElement>('.mobile-liquid-stage');
      for (const el of trackedElements) {
        if (!radiusCache.has(el)) {
          radiusCache.set(el, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 24);
        }
      }
      rectsDirty = true;
      dirty = true;
    };

    const syncRects = () => {
      let count = 0;
      const vw = cachedCanvasRect.width;
      const vh = cachedCanvasRect.height;
      const offX = cachedCanvasRect.left;
      const offY = cachedCanvasRect.top;
      for (const el of trackedElements) {
        if (count >= MAX_GLASS_RECTS) break;
        if (!el.isConnected || el.offsetParent === null) continue;
        const r = el.getBoundingClientRect();
        const relLeft = r.left - offX;
        const relTop = r.top - offY;
        const relRight = relLeft + r.width;
        const relBottom = relTop + r.height;
        if (r.width <= 1 || r.height <= 1 || relBottom < 0 || relTop > vh || relRight < 0 || relLeft > vw) {
          continue;
        }
        const rad = radiusCache.get(el) ?? 24;
        const idx = count * 4;
        rectsBuf[idx] = relLeft + r.width * 0.5;
        rectsBuf[idx + 1] = relTop + r.height * 0.5;
        rectsBuf[idx + 2] = r.width * 0.5;
        rectsBuf[idx + 3] = r.height * 0.5;
        radiiBuf[count] = Math.min(rad, r.width * 0.5, r.height * 0.5);
        count++;
      }
      rectCount = count;
      rectsDirty = false;
      return { vw, vh };
    };

    const getScrollOffset = (): number => {
      if (!cachedStageEl || !cachedStageEl.isConnected) {
        cachedStageEl = document.querySelector<HTMLElement>('.mobile-liquid-stage');
      }
      return cachedStageEl ? cachedStageEl.scrollTop : window.scrollY;
    };

    const resizeObserver = new ResizeObserver(() => {
      rectsDirty = true;
      dirty = true;
    });

    let mutationQueued = false;
    const mutationObserver = new MutationObserver(() => {
      if (mutationQueued) return;
      mutationQueued = true;
      requestAnimationFrame(() => {
        mutationQueued = false;
        collectTrackedElements();
        for (const el of trackedElements) {
          resizeObserver.observe(el);
        }
      });
    });

    collectTrackedElements();
    for (const el of trackedElements) {
      resizeObserver.observe(el);
    }
    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-glass', 'hidden'],
    });

    const onPointerMove = (e: PointerEvent) => {
      targetPtrX = e.clientX;
      targetPtrY = e.clientY;
      targetPtrActive = 1;
      dirty = true;

      const card = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-glass]');
      if (card) {
        const cr = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${e.clientX - cr.left}px`);
        card.style.setProperty('--my', `${e.clientY - cr.top}px`);
      }
    };

    const onPointerLeave = () => {
      targetPtrActive = 0;
      dirty = true;
    };

    const onScroll = () => {
      dirty = true;
      if (!isHidden && !pausedRef.current && isMobileViewport()) {
        renderFrame(performance.now());
      }
    };

    const onPauseToggle = () => {
      if (!pausedRef.current && !isHidden) {
        rectsDirty = true;
        dirty = true;
        scheduleFrame();
      }
    };

    const onVisibilityChange = () => {
      isHidden = document.hidden;
      if (!isHidden) {
        dirty = true;
        scheduleFrame();
      }
    };

    const onMotionChange = () => {
      prefersReduced = reducedMotionMq.matches || rootEl.classList.contains('reduce-motion');
      darkTheme = rootEl.classList.contains('dark');
      dirty = true;
      scheduleFrame();
    };

    const htmlObserver = new MutationObserver(() => {
      const nextDark = rootEl.classList.contains('dark');
      const nextReduced = reducedMotionMq.matches || rootEl.classList.contains('reduce-motion');
      if (nextDark !== darkTheme || nextReduced !== prefersReduced) {
        darkTheme = nextDark;
        prefersReduced = nextReduced;
        dirty = true;
        scheduleFrame();
      }
    });
    htmlObserver.observe(rootEl, { attributes: true, attributeFilter: ['class'] });

    const checkKeyboard = () => {
      const vvHeight = window.visualViewport?.height ?? window.innerHeight;
      if (window.innerHeight > maxViewportHeight) {
        maxViewportHeight = window.innerHeight;
      }
      isKeyboardOpen = vvHeight < maxViewportHeight * 0.78;
      resizeCanvas();
      scheduleFrame();
    };

    window.addEventListener('resize', resizeCanvas, { passive: true });
    window.addEventListener('resize', checkKeyboard, { passive: true });
    window.visualViewport?.addEventListener('resize', checkKeyboard, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('zeroapply_glass_pause', onPauseToggle);
    window.addEventListener('zeroapply_settings_updated', onMotionChange);
    reducedMotionMq.addEventListener('change', onMotionChange);

    resizeCanvas();

    let lastTime = performance.now();
    let elapsed = 0;

    const renderFrame = (now: number) => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (isHidden || pausedRef.current || !isMobileViewport()) return;

      const isHighResponse = dirty || targetPtrActive > 0.1 || Math.abs(targetPtrX - ptrX) > 0.5;
      if (!isHighResponse && now - lastDrawMs < 32) {
        scheduleFrame();
        return;
      }

      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      if (!prefersReduced && !isKeyboardOpen) {
        elapsed += dt;
      }

      const ptrBlend = 1 - Math.exp(-dt * 14);
      const actBlend = 1 - Math.exp(-dt * 7);
      ptrX += (targetPtrX - ptrX) * ptrBlend;
      ptrY += (targetPtrY - ptrY) * ptrBlend;
      ptrActive += (targetPtrActive - ptrActive) * actBlend;

      const stillAnimating =
        (!prefersReduced && !isKeyboardOpen) ||
        Math.abs(targetPtrX - ptrX) > 0.2 ||
        Math.abs(targetPtrY - ptrY) > 0.2 ||
        Math.abs(targetPtrActive - ptrActive) > 0.01;

      if (dirty || stillAnimating) {
        const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
        const { vw, vh } = syncRects();
        const targetW = Math.max(1, Math.floor(vw * dpr));
        const targetH = Math.max(1, Math.floor(vh * dpr));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
          gl.viewport(0, 0, targetW, targetH);
        }
        gl.uniform2f(uResolution, vw, vh);
        gl.uniform1f(uTime, elapsed);
        gl.uniform1f(uScrollY, getScrollOffset());
        gl.uniform2f(uPointer, ptrX, ptrY);
        gl.uniform1f(uPointerActive, ptrActive);
        gl.uniform1f(uDark, darkTheme ? 1.0 : 0.0);
        gl.uniform1i(uCount, rectCount);
        gl.uniform4fv(uRects, rectsBuf);
        gl.uniform1fv(uRadii, radiiBuf);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        dirty = false;
        lastDrawMs = now;
      }

      if ((!prefersReduced && !isKeyboardOpen) || Math.abs(targetPtrActive - ptrActive) > 0.01) {
        scheduleFrame();
      }
    };

    const scheduleFrame = () => {
      if (!rafId && !isHidden && !pausedRef.current) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    scheduleFrame();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resizeCanvas);
      window.removeEventListener('resize', checkKeyboard);
      window.visualViewport?.removeEventListener('resize', checkKeyboard);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('zeroapply_glass_pause', onPauseToggle);
      window.removeEventListener('zeroapply_settings_updated', onMotionChange);
      reducedMotionMq.removeEventListener('change', onMotionChange);
      htmlObserver.disconnect();
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      rootEl.removeAttribute('data-liquid-glass-active');
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="md:hidden fixed inset-0 w-full h-full -z-10 pointer-events-none"
    />
  );
};
