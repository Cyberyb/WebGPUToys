import { mat4Invert, mat4LookAt, mat4Multiply, mat4Perspective, vec3Normalize, vec3Sub, } from './math.js';
export class OrbitCamera {
    yaw = 0.28;
    pitch = 0.07;
    distance = 4.65;
    target = [0, -0.05, 0];
    targetYaw = 0.28;
    targetPitch = 0.07;
    targetDistance = 4.65;
    targetLook = [0, -0.05, 0];
    fovY = (42 * Math.PI) / 180;
    near = 0.08;
    far = 60.0;
    eye = [0, 0, 4.15];
    forward = [0, 0, -1];
    view = new Float32Array(16);
    proj = new Float32Array(16);
    viewProj = new Float32Array(16);
    invViewProj = new Float32Array(16);
    orbit(dx, dy) {
        this.targetYaw -= dx * 0.0065;
        this.targetPitch = Math.max(-1.25, Math.min(1.25, this.targetPitch + dy * 0.0065));
    }
    pan(dx, dy) {
        const scale = this.distance * 0.0014;
        const rightX = Math.cos(this.yaw);
        const rightZ = -Math.sin(this.yaw);
        this.targetLook[0] -= rightX * dx * scale;
        this.targetLook[2] -= rightZ * dx * scale;
        this.targetLook[1] += dy * scale;
        this.targetLook[1] = Math.max(-1.4, Math.min(1.4, this.targetLook[1]));
    }
    zoom(delta) {
        this.targetDistance = Math.max(1.55, Math.min(9.5, this.targetDistance * Math.exp(delta * 0.0011)));
    }
    setViewPreset(preset) {
        if (preset === 'front') {
            this.targetYaw = 0.16;
            this.targetPitch = 0.06;
            this.targetDistance = 4.15;
            this.targetLook = [0, -0.04, 0];
        }
        else if (preset === 'side') {
            this.targetYaw = 1.18;
            this.targetPitch = 0.08;
            this.targetDistance = 4.1;
            this.targetLook = [0, -0.04, -0.05];
        }
        else {
            this.targetYaw = 0.35;
            this.targetPitch = 0.72;
            this.targetDistance = 4.25;
            this.targetLook = [0, -0.05, -0.05];
        }
    }
    update(dt, aspect) {
        const smooth = 1.0 - Math.exp(-Math.min(dt, 0.05) * 14.0);
        this.yaw += (this.targetYaw - this.yaw) * smooth;
        this.pitch += (this.targetPitch - this.pitch) * smooth;
        this.distance += (this.targetDistance - this.distance) * smooth;
        this.target[0] += (this.targetLook[0] - this.target[0]) * smooth;
        this.target[1] += (this.targetLook[1] - this.target[1]) * smooth;
        this.target[2] += (this.targetLook[2] - this.target[2]) * smooth;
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
        this.view = mat4LookAt(this.eye, this.target, [0, 1, 0]);
        this.proj = mat4Perspective(this.fovY, Math.max(aspect, 0.1), this.near, this.far);
        this.viewProj = mat4Multiply(this.proj, this.view);
        this.invViewProj = mat4Invert(this.viewProj);
    }
}
//# sourceMappingURL=camera.js.map