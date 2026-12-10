export class ToolOverlay {
    canvas;
    ctx;
    trail = [];
    pointerX = -999;
    pointerY = -999;
    visible = false;
    constructor(container) {
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'tool-overlay-canvas';
        container.appendChild(this.canvas);
        this.ctx = this.canvas.getContext('2d');
    }
    resize(width, height, dpr) {
        this.canvas.width = Math.round(width * dpr);
        this.canvas.height = Math.round(height * dpr);
        this.canvas.style.width = `${width}px`;
        this.canvas.style.height = `${height}px`;
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    setPointer(x, y, inside) {
        this.pointerX = x;
        this.pointerY = y;
        this.visible = inside;
    }
    pushBladePoint(x, y) {
        this.trail.push({ x, y, age: 0 });
        if (this.trail.length > 48) {
            this.trail.shift();
        }
    }
    render(dt, tool, brushRadius, active) {
        const ctx = this.ctx;
        const w = this.canvas.clientWidth;
        const h = this.canvas.clientHeight;
        ctx.clearRect(0, 0, w, h);
        // Decay and draw razor blade luminous trail
        for (let i = this.trail.length - 1; i >= 0; i--) {
            this.trail[i].age += dt * 3.6;
            if (this.trail[i].age >= 1.0) {
                this.trail.splice(i, 1);
            }
        }
        if (this.trail.length >= 2) {
            ctx.save();
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            for (let i = 1; i < this.trail.length; i++) {
                const p0 = this.trail[i - 1];
                const p1 = this.trail[i];
                const life = Math.max(0, 1 - p1.age);
                // Outer crimson-silver glow
                ctx.strokeStyle = `rgba(255, 118, 128, ${life * 0.45})`;
                ctx.lineWidth = 8 * life;
                ctx.beginPath();
                ctx.moveTo(p0.x, p0.y);
                ctx.lineTo(p1.x, p1.y);
                ctx.stroke();
                // Crisp razor core
                ctx.strokeStyle = `rgba(255, 245, 246, ${life * 0.95})`;
                ctx.lineWidth = 2.2 * life;
                ctx.beginPath();
                ctx.moveTo(p0.x, p0.y);
                ctx.lineTo(p1.x, p1.y);
                ctx.stroke();
            }
            ctx.restore();
        }
        if (!this.visible)
            return;
        // Draw subtle precision studio cursor reticle
        const pxRadius = Math.max(12, brushRadius * 175);
        const palette = {
            grab: 'rgba(220, 238, 246, 0.72)',
            cut: 'rgba(255, 126, 136, 0.9)',
            wind: 'rgba(130, 214, 245, 0.8)',
            wet: 'rgba(104, 186, 255, 0.85)',
            burn: 'rgba(255, 152, 72, 0.9)',
        };
        ctx.save();
        ctx.translate(this.pointerX, this.pointerY);
        if (tool === 'cut') {
            ctx.strokeStyle = palette.cut;
            ctx.lineWidth = 1.4;
            const r = active ? 9 : 7;
            ctx.beginPath();
            ctx.moveTo(-r, -r);
            ctx.lineTo(r, r);
            ctx.moveTo(r, -r);
            ctx.lineTo(-r, r);
            ctx.stroke();
        }
        else {
            ctx.strokeStyle = palette[tool];
            ctx.lineWidth = active ? 1.8 : 1.1;
            ctx.setLineDash(active ? [] : [4, 4]);
            ctx.beginPath();
            ctx.arc(0, 0, pxRadius * (active ? 0.94 : 1.0), 0, Math.PI * 2);
            ctx.stroke();
            ctx.fillStyle = palette[tool];
            ctx.beginPath();
            ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
    }
}
//# sourceMappingURL=overlay.js.map