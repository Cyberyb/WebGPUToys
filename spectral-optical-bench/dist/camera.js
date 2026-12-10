import { vec3Cross, vec3Normalize, vec3Sub } from './math.js';
export class BenchCamera {
    yaw = 0.36;
    pitch = 0.62;
    distance = 5.5;
    target = [0.15, 0.25, 0.05];
    targetYaw = 0.36;
    targetPitch = 0.62;
    targetDistance = 5.5;
    targetLook = [0.15, 0.25, 0.05];
    fovY = (42 * Math.PI) / 180;
    eye = [0, 3, 5];
    forward = [0, -0.5, -0.86];
    right = [1, 0, 0];
    up = [0, 1, 0];
    aspect = 1.0;
    orbit(dx, dy) {
        this.targetYaw -= dx * 0.0062;
        this.targetPitch = Math.max(0.14, Math.min(1.48, this.targetPitch + dy * 0.0062));
    }
    pan(dx, dy) {
        const scale = this.distance * 0.0014;
        this.targetLook[0] -= this.right[0] * dx * scale;
        this.targetLook[2] -= this.right[2] * dx * scale;
        const flatFwdX = -this.right[2];
        const flatFwdZ = this.right[0];
        this.targetLook[0] += flatFwdX * dy * scale;
        this.targetLook[2] += flatFwdZ * dy * scale;
        this.targetLook[0] = Math.max(-3.0, Math.min(3.0, this.targetLook[0]));
        this.targetLook[2] = Math.max(-3.0, Math.min(3.0, this.targetLook[2]));
    }
    zoom(delta) {
        this.targetDistance = Math.max(2.1, Math.min(10.5, this.targetDistance * Math.exp(delta * 0.001)));
    }
    setPose(yaw, pitch, dist, look = [0.1, 0.25, 0.05]) {
        this.targetYaw = yaw;
        this.targetPitch = pitch;
        this.targetDistance = dist;
        this.targetLook = [...look];
    }
    update(dt, aspect) {
        const aspectChanged = Math.abs(aspect - this.aspect) > 1e-4;
        this.aspect = Math.max(0.1, aspect);
        const smooth = 1.0 - Math.exp(-Math.min(dt, 0.05) * 14.0);
        const dyaw = this.targetYaw - this.yaw;
        const dpitch = this.targetPitch - this.pitch;
        const ddist = this.targetDistance - this.distance;
        const dx = this.targetLook[0] - this.target[0];
        const dy = this.targetLook[1] - this.target[1];
        const dz = this.targetLook[2] - this.target[2];
        const deltaMag = Math.abs(dyaw) + Math.abs(dpitch) + Math.abs(ddist) + Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
        const moved = deltaMag > 1e-4 || aspectChanged;
        if (deltaMag > 1e-4) {
            this.yaw += dyaw * smooth;
            this.pitch += dpitch * smooth;
            this.distance += ddist * smooth;
            this.target[0] += dx * smooth;
            this.target[1] += dy * smooth;
            this.target[2] += dz * smooth;
        }
        else {
            this.yaw = this.targetYaw;
            this.pitch = this.targetPitch;
            this.distance = this.targetDistance;
            this.target = [...this.targetLook];
        }
        const cp = Math.cos(this.pitch);
        const sp = Math.sin(this.pitch);
        const sy = Math.sin(this.yaw);
        const cy = Math.cos(this.yaw);
        this.eye = [
            this.target[0] + this.distance * cp * sy,
            this.target[1] + this.distance * sp,
            this.target[2] + this.distance * cp * cy,
        ];
        this.forward = vec3Normalize(vec3Sub(this.target, this.eye));
        this.right = vec3Normalize(vec3Cross(this.forward, [0, 1, 0]));
        this.up = vec3Cross(this.right, this.forward);
        return moved;
    }
    getBasis() {
        return {
            eye: this.eye,
            forward: this.forward,
            right: this.right,
            up: this.up,
            tanHalfFov: Math.tan(this.fovY * 0.5),
            aspect: this.aspect,
        };
    }
    getRay(ndcX, ndcY) {
        const t = Math.tan(this.fovY * 0.5);
        const dir = vec3Normalize([
            this.forward[0] + this.right[0] * ndcX * this.aspect * t + this.up[0] * ndcY * t,
            this.forward[1] + this.right[1] * ndcX * this.aspect * t + this.up[1] * ndcY * t,
            this.forward[2] + this.right[2] * ndcX * this.aspect * t + this.up[2] * ndcY * t,
        ]);
        return { origin: this.eye, dir };
    }
}
//# sourceMappingURL=camera.js.map