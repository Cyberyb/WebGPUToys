export function vec3Sub(a, b) {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function vec3Cross(a, b) {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
}
export function vec3Normalize(a) {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-8 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1];
}
export function intersectRayPlaneY(origin, dir, planeY) {
    if (Math.abs(dir[1]) < 1e-5)
        return null;
    const t = (planeY - origin[1]) / dir[1];
    if (t <= 0.05 || t > 60)
        return null;
    return [origin[0] + dir[0] * t, planeY, origin[2] + dir[2] * t];
}
//# sourceMappingURL=math.js.map