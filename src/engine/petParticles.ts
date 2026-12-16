import type { PetParticleKind } from './petInteractions';

interface ParticleItem {
  kind: PetParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  rot: number;
  rotSpeed: number;
  wobblePhase: number;
  wobbleAmp: number;
  color: string;
  stroke: string;
  label?: string;
}

const HEART_COLORS = ['#fb7185', '#f472b6', '#ec4899'];
const STAR_COLORS = ['#fbbf24', '#c084fc', '#fde047'];
const NOTE_COLORS = ['#60a5fa', '#a78bfa', '#f472b6'];

const MAX_PARTICLES = 42;

export class PetParticleSystem {
  private particles: ParticleItem[] = [];
  private hadParticlesLastFrame = false;

  public clear(): void {
    this.particles.length = 0;
  }

  public spawn(kind: PetParticleKind, x: number, y: number, count = 1): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= MAX_PARTICLES) {
        this.particles.shift();
      }

      if (kind === 'heart') {
        const angle = -Math.PI * 0.5 + (Math.random() - 0.5) * 1.45;
        const speed = 28 + Math.random() * 34;
        this.particles.push({
          kind,
          x: x + (Math.random() - 0.5) * 44,
          y: y + (Math.random() - 0.5) * 26,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 10,
          age: 0,
          life: 1.05 + Math.random() * 0.45,
          size: 8.5 + Math.random() * 4.5,
          rot: (Math.random() - 0.5) * 0.35,
          rotSpeed: (Math.random() - 0.5) * 0.7,
          wobblePhase: Math.random() * Math.PI * 2,
          wobbleAmp: 10 + Math.random() * 8,
          color: HEART_COLORS[Math.floor(Math.random() * HEART_COLORS.length)],
          stroke: 'rgba(255,255,255,0.92)',
        });
      } else if (kind === 'star') {
        const angle = -Math.PI * 0.5 + (Math.random() - 0.5) * 1.7;
        const speed = 32 + Math.random() * 38;
        this.particles.push({
          kind,
          x: x + (Math.random() - 0.5) * 52,
          y: y + (Math.random() - 0.5) * 32,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 8,
          age: 0,
          life: 0.95 + Math.random() * 0.45,
          size: 8 + Math.random() * 5,
          rot: Math.random() * Math.PI,
          rotSpeed: (Math.random() < 0.5 ? -1 : 1) * (1.2 + Math.random() * 1.5),
          wobblePhase: Math.random() * Math.PI * 2,
          wobbleAmp: 6 + Math.random() * 6,
          color: STAR_COLORS[Math.floor(Math.random() * STAR_COLORS.length)],
          stroke: 'rgba(255,255,255,0.95)',
        });
      } else if (kind === 'note') {
        const angle = -Math.PI * 0.5 + (Math.random() - 0.5) * 1.2;
        const speed = 26 + Math.random() * 28;
        this.particles.push({
          kind,
          x: x + (Math.random() - 0.5) * 46,
          y: y + (Math.random() - 0.5) * 24,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 12,
          age: 0,
          life: 1.15 + Math.random() * 0.45,
          size: 13 + Math.random() * 4,
          rot: (Math.random() - 0.5) * 0.25,
          rotSpeed: (Math.random() - 0.5) * 0.5,
          wobblePhase: Math.random() * Math.PI * 2,
          wobbleAmp: 12 + Math.random() * 8,
          color: NOTE_COLORS[Math.floor(Math.random() * NOTE_COLORS.length)],
          stroke: 'rgba(255,255,255,0.92)',
          label: Math.random() < 0.65 ? '♪' : '♫',
        });
      } else if (kind === 'zzz') {
        this.particles.push({
          kind,
          x: x + (Math.random() - 0.5) * 10,
          y: y + (Math.random() - 0.5) * 6,
          vx: 10 + Math.random() * 8,
          vy: -20 - Math.random() * 8,
          age: 0,
          life: 2.0 + Math.random() * 0.4,
          size: 11 + Math.random() * 4,
          rot: -0.1 + Math.random() * 0.2,
          rotSpeed: 0.08,
          wobblePhase: Math.random() * Math.PI * 2,
          wobbleAmp: 8,
          color: '#818cf8',
          stroke: 'rgba(255,255,255,0.95)',
          label: Math.random() < 0.45 ? 'Z' : 'z',
        });
      } else if (kind === 'sweat') {
        const side = Math.random() < 0.5 ? -1 : 1;
        this.particles.push({
          kind,
          x,
          y,
          vx: side * (22 + Math.random() * 24),
          vy: -26 - Math.random() * 18,
          age: 0,
          life: 0.65 + Math.random() * 0.22,
          size: 8.5 + Math.random() * 3,
          rot: side * 0.35,
          rotSpeed: side * 0.55,
          wobblePhase: 0,
          wobbleAmp: 0,
          color: '#38bdf8',
          stroke: 'rgba(255,255,255,0.95)',
        });
      } else {
        // 'excl' (!)
        this.particles.push({
          kind: 'excl',
          x,
          y,
          vx: (Math.random() - 0.5) * 16,
          vy: -26 - Math.random() * 14,
          age: 0,
          life: 0.68 + Math.random() * 0.2,
          size: 15 + Math.random() * 4,
          rot: (Math.random() - 0.5) * 0.22,
          rotSpeed: 0,
          wobblePhase: 0,
          wobbleAmp: 0,
          color: '#fb7185',
          stroke: 'rgba(255,255,255,0.96)',
          label: Math.random() < 0.72 ? '!' : '!?',
        });
      }
    }
  }

  public updateAndDraw(canvas: HTMLCanvasElement, dt: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    const targetW = Math.floor(width * dpr);
    const targetH = Math.floor(height * dpr);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    if (this.particles.length === 0) {
      if (this.hadParticlesLastFrame) {
        const ctx = canvas.getContext('2d');
        ctx?.clearRect(0, 0, targetW, targetH);
        this.hadParticlesLastFrame = false;
      }
      return;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.hadParticlesLastFrame = true;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.particles.splice(i, 1);
        continue;
      }

      if (p.kind === 'sweat') {
        // Gentle gravity arc for sweat drops
        p.vy += 120 * dt;
      } else {
        p.vx *= Math.exp(-1.2 * dt);
        p.vy *= Math.exp(-0.4 * dt);
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.rotSpeed * dt;

      const u = p.age / p.life;
      const popIn = u < 0.16 ? u / 0.16 : 1;
      const fadeOut = u > 0.62 ? 1 - (u - 0.62) / 0.38 : 1;
      const alpha = Math.max(0, Math.min(1, popIn * fadeOut));
      const scale =
        p.kind === 'zzz'
          ? 0.55 + u * 0.72
          : u < 0.16
            ? 0.35 + 0.78 * popIn
            : 1.0 - (u - 0.16) * 0.14;

      const drawX =
        p.x + (p.wobbleAmp > 0 ? Math.sin(p.age * 4.2 + p.wobblePhase) * p.wobbleAmp * u : 0);
      const drawY = p.y;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(drawX, drawY);
      ctx.rotate(p.rot);
      ctx.scale(scale, scale);

      if (p.kind === 'heart') {
        this.drawHeart(ctx, p.size, p.color, p.stroke);
      } else if (p.kind === 'star') {
        this.drawSparkleStar(ctx, p.size, p.color, p.stroke);
      } else if (p.kind === 'sweat') {
        this.drawSweatDrop(ctx, p.size, p.color, p.stroke);
      } else {
        this.drawOutlinedGlyph(ctx, p.label ?? '♪', p.size, p.color, p.stroke);
      }

      ctx.restore();
    }
  }

  private drawHeart(ctx: CanvasRenderingContext2D, r: number, fill: string, stroke: string): void {
    ctx.beginPath();
    ctx.moveTo(0, r * 0.45);
    ctx.bezierCurveTo(-r * 1.15, -r * 0.25, -r * 0.85, -r * 1.2, 0, -r * 0.45);
    ctx.bezierCurveTo(r * 0.85, -r * 1.2, r * 1.15, -r * 0.25, 0, r * 0.45);
    ctx.closePath();
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = stroke;
    ctx.stroke();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  private drawSparkleStar(
    ctx: CanvasRenderingContext2D,
    r: number,
    fill: string,
    stroke: string
  ): void {
    const inner = r * 0.32;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const rad = i % 2 === 0 ? r : inner;
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = stroke;
    ctx.stroke();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  private drawSweatDrop(
    ctx: CanvasRenderingContext2D,
    r: number,
    fill: string,
    stroke: string
  ): void {
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.05);
    ctx.bezierCurveTo(r * 0.72, -r * 0.1, r * 0.78, r * 0.85, 0, r * 0.92);
    ctx.bezierCurveTo(-r * 0.78, r * 0.85, -r * 0.72, -r * 0.1, 0, -r * 1.05);
    ctx.closePath();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = stroke;
    ctx.stroke();
    ctx.fillStyle = fill;
    ctx.fill();

    // Glossy droplet highlight
    ctx.beginPath();
    ctx.ellipse(-r * 0.2, r * 0.18, r * 0.16, r * 0.28, -0.25, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fill();
  }

  private drawOutlinedGlyph(
    ctx: CanvasRenderingContext2D,
    glyph: string,
    size: number,
    fill: string,
    stroke: string
  ): void {
    ctx.font = `800 ${Math.round(size)}px "Hiragino Maru Gothic ProN", "Rounded Mplus 1c", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = stroke;
    ctx.strokeText(glyph, 0, 0);
    ctx.fillStyle = fill;
    ctx.fillText(glyph, 0, 0);
  }
}
