import { useEffect, useRef } from 'react';

const EFFECT_CONFIG = {
  semen: {
    label: name => `${name} se vino en ti`,
  },
};

export const EFFECT_DURATION_MS = 3200;

// ── Tunables de la simulación (partículas + filtro gooey) ──────────────────
const GRAVITY        = 640;   // px/s², escalado por gravityMul según el peso de cada gota
const BURST_COUNT     = 150;
const BURST_SPEED     = [220, 780];  // rango de velocidad radial al chocar
const RADIUS_RANGE    = [3, 32];     // distribución sesgada hacia partículas chicas
const FRICTION_RANGE  = [6.5, 1.1];  // [gotas chicas, gotas grandes]: decae más rápido = se queda pegada
const GRAVITY_MUL     = [0.12, 1.0]; // [gotas chicas, gotas grandes]: cuánto sienten la gravedad
const FADE_START_MS   = EFFECT_DURATION_MS - 700;
const FADE_MS         = 700;

const rand = (a, b) => a + Math.random() * (b - a);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = v => Math.max(0, Math.min(1, v));

function pickRadius() {
  // sesga la distribución hacia radios chicos (splatter realista: muchas gotas
  // pequeñas, pocas grandes)
  const t = Math.pow(Math.random(), 2.2);
  return lerp(RADIUS_RANGE[0], RADIUS_RANGE[1], t);
}

function makeParticle(x, y) {
  const angle = rand(0, Math.PI * 2);
  const speed = rand(BURST_SPEED[0], BURST_SPEED[1]);
  const r = pickRadius();
  const sizeT = clamp01((r - RADIUS_RANGE[0]) / (RADIUS_RANGE[1] - RADIUS_RANGE[0]));
  return {
    x: x + rand(-6, 6),
    y: y + rand(-6, 6),
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    r,
    sizeT,
    friction: lerp(FRICTION_RANGE[0], FRICTION_RANGE[1], sizeT),
    gravityMul: lerp(GRAVITY_MUL[0], GRAVITY_MUL[1], sizeT),
    wobblePhase: rand(0, Math.PI * 2),
    wobbleFreq: rand(0.8, 1.6),
  };
}

function drawParticle(ctx, p) {
  const grad = ctx.createRadialGradient(
    p.x - p.r * 0.3, p.y - p.r * 0.35, p.r * 0.1,
    p.x, p.y, p.r * 1.05
  );
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.55, '#f1ede0');
  grad.addColorStop(1, '#d8d2ba');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
  ctx.fill();
}

function runEffect(gooCanvas, fxCanvas, onImpact) {
  const gooCtx = gooCanvas.getContext('2d');
  const fxCtx  = fxCanvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const resize = () => {
    for (const [canvas, ctx] of [[gooCanvas, gooCtx], [fxCanvas, fxCtx]]) {
      canvas.width  = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      canvas.style.width  = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  };
  resize();
  window.addEventListener('resize', resize);

  const W = window.innerWidth;
  const H = window.innerHeight;
  const floor = H - 4;

  const originX = rand(W * 0.4, W * 0.6);
  const originY = rand(H * 0.3, H * 0.5);

  let particles = Array.from({ length: BURST_COUNT }, () => makeParticle(originX, originY));
  let flashT = 0;
  let lastTs = null;
  let raf;
  const start = performance.now();

  onImpact();

  function frame(ts) {
    const elapsed = ts - start;
    const dt = Math.min(1 / 30, lastTs ? (ts - lastTs) / 1000 : 1 / 60);
    lastTs = ts;

    gooCtx.clearRect(0, 0, W, H);
    fxCtx.clearRect(0, 0, W, H);

    const alpha = elapsed <= FADE_START_MS ? 1 : Math.max(0, 1 - (elapsed - FADE_START_MS) / FADE_MS);
    gooCtx.globalAlpha = alpha;

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];

      // fricción exponencial independiente del framerate
      const decay = Math.exp(-p.friction * dt);
      p.vx *= decay;
      p.vy *= decay;

      // las gotas grandes sienten más gravedad y se deslizan/escurren;
      // las chicas casi no se mueven (se quedan "pegadas" por tensión superficial)
      p.vy += GRAVITY * p.gravityMul * dt;

      if (p.sizeT > 0.5) {
        p.vx += Math.sin(ts * 0.001 * p.wobbleFreq + p.wobblePhase) * 14 * dt;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;

      if (p.y - p.r > floor) {
        particles.splice(i, 1);
        continue;
      }
      drawParticle(gooCtx, p);
    }

    // flash de impacto, en el canvas SIN el filtro goo para que salga nítido
    flashT += dt;
    const flashA = Math.max(0, 1 - flashT / 0.28);
    if (flashA > 0) {
      fxCtx.fillStyle = `rgba(255,255,255,${flashA * 0.55})`;
      fxCtx.fillRect(0, 0, W, H);
    }

    if (elapsed < EFFECT_DURATION_MS) raf = requestAnimationFrame(frame);
  }

  raf = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', resize);
  };
}

export default function EffectOverlay({ effect, name }) {
  const gooCanvasRef = useRef(null);
  const fxCanvasRef  = useRef(null);
  const config = EFFECT_CONFIG[effect];

  useEffect(() => {
    if (!config || !gooCanvasRef.current || !fxCanvasRef.current) return;
    const onImpact = () => {
      document.body.classList.add('effect-shake');
      setTimeout(() => document.body.classList.remove('effect-shake'), 350);
    };
    return runEffect(gooCanvasRef.current, fxCanvasRef.current, onImpact);
  }, [config]);

  if (!config) return null;

  return (
    <div className="effect-overlay">
      <canvas ref={gooCanvasRef} className="effect-canvas effect-canvas-goo" />
      <canvas ref={fxCanvasRef} className="effect-canvas" />
      <div className="effect-banner">{config.label(name)}</div>
      <svg width="0" height="0" style={{ position: 'absolute' }}>
        <filter id="effect-goo">
          <feGaussianBlur in="SourceGraphic" stdDeviation="9" result="blur" />
          <feColorMatrix
            in="blur"
            mode="matrix"
            values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9"
            result="goo"
          />
          <feComposite in="SourceGraphic" in2="goo" operator="atop" />
        </filter>
      </svg>
    </div>
  );
}
