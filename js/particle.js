/**
 * 单个粒子的行为：在「树形」「散开」「聚焦」三种目标位置之间插值。
 */
import * as THREE from 'three';
import { CONFIG } from './config.js?v=20261224festive3';
import { camera, mainGroup, clock } from './scene.js?v=20261224festive3';
import { damp } from './utils.js?v=20261224festive3';
import { galaxyPoint } from './environment.js?v=20261224festive3';

/** 形态切换时刻，用于逐层延迟（散开自上而下、收拢自下而上）。 */
let lastMode = 'TREE';
let modeChangedAt = 0;

/**
 * 复用的临时对象。
 * 原来的实现每个粒子每帧都 `new THREE.Vector3(s,s,s)`，FOCUS 模式下还要再
 * `new THREE.Matrix4().invert()` —— 3500 个粒子 × 60fps 就是每秒二十多万个
 * 一次性对象，GC 压力全浪费在这上面了。
 */
const _tmpScale = new THREE.Vector3();
const _tmpTarget = new THREE.Vector3();
const _invMatrix = new THREE.Matrix4();
const _vel = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _X_AXIS = new THREE.Vector3(1, 0, 0);

/** FOCUS 模式下照片与相机的距离（沿相机视线方向，屏幕正中央）。 */
const FOCUS_DISTANCE = 15;
const _focusWorldPos = new THREE.Vector3();
const _cameraDir = new THREE.Vector3();

/** 相机正前方 FOCUS_DISTANCE 处的世界坐标，即屏幕正中央。 */
function focusWorldPos() {
    camera.getWorldDirection(_cameraDir);
    return _focusWorldPos.copy(camera.position).addScaledVector(_cameraDir, FOCUS_DISTANCE);
}

/**
 * FOCUS 照片缩放：按视口自适应。竖屏时可见宽度远小于高度，
 * 固定 4.5 倍会让金框（宽 1.4）超出屏幕左右边缘。
 * 保证照片宽 ≤ 可见宽 78%、高 ≤ 可见高 60%。
 */
function focusScale() {
    const visibleH = 2 * FOCUS_DISTANCE * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const visibleW = visibleH * camera.aspect;
    return Math.min(4.5, (visibleW * 0.78) / 1.4, (visibleH * 0.6) / 1.4);
}

export const particleSystem = [];

/** 所有 InstancedMesh，每帧统一置一次 needsUpdate。 */
export const instancedMeshes = [];

export function registerInstancedMesh(mesh) {
    instancedMeshes.push(mesh);
    return mesh;
}

export class Particle {
    /**
     * @param {THREE.Object3D} mesh
     *   照片是真正在场景图里的 Group；装饰物和金尘则是**游离的 Object3D**
     *   —— 它不进场景图，只当一个持久的变换容器（位置 / 旋转 / 缩放），
     *   每帧把合成好的矩阵写进对应 InstancedMesh 的第 index 个实例。
     *   这样 3500 个粒子从 3500 次 draw call 压缩到 6 次。
     * @param {{mesh: THREE.InstancedMesh, index: number} | null} instanced
     */
    constructor(mesh, type, isDust = false, instanced = null) {
        this.mesh = mesh;
        this.type = type;
        this.isDust = isDust;
        this.instanced = instanced;

        this.posTree = new THREE.Vector3();
        this.posScatter = new THREE.Vector3();
        this.baseScale = mesh.scale.x;
        this.layerT = Math.random();      // 在树上的高度占比 0 底 ~ 1 顶
        this.galaxyR = 10;
        this.galaxyAngle = 0;
        this.prevPos = new THREE.Vector3();

        const speedMult = type === 'PHOTO' ? 0.3 : 2.0;
        this.spinSpeed = new THREE.Vector3(
            (Math.random() - 0.5) * speedMult,
            (Math.random() - 0.5) * speedMult,
            (Math.random() - 0.5) * speedMult
        );

        this.calculatePositions();
    }

    calculatePositions() {
        // 散开 = 螺旋星系：三条旋臂 + 中心加密，不再是球壳随机
        const g = galaxyPoint(this.posScatter);
        this.galaxyR = g.r;
        this.galaxyAngle = g.angle;
        if (this.type === 'PHOTO') {
            // 照片落在星系外圈，散开时看得清
            const r = 16 + Math.random() * 14;
            this.galaxyR = r;
            this.posScatter.set(
                Math.cos(this.galaxyAngle) * r,
                Math.sin(this.galaxyAngle) * r * 0.92,
                2 + Math.random() * 4
            );
            // 照片的树形位置由 photos.js 的 updatePhotoLayout() 统一排布
            this.posTree.set(0, 0, 0);
            return;
        }

        const h = CONFIG.particles.treeHeight;
        let t = Math.pow(Math.random(), 0.8);
        this.layerT = t;
        const y = t * h - h / 2;

        const rMax = Math.max(CONFIG.particles.treeRadius * (1.0 - t), 0.5);
        const angle = t * 50 * Math.PI + Math.random() * Math.PI;
        // 一部分粒子填进树身内部，聚树时更饱满不透光
        const r = rMax * (Math.random() < 0.35 ? 0.25 + Math.random() * 0.5 : 0.78 + Math.random() * 0.42);

        this.posTree.set(Math.cos(angle) * r, y, Math.sin(angle) * r);
    }

    /** 星系目标点随时间缓慢差速旋转：内圈转得快、外圈慢，像真星系。 */
    scatterTarget() {
        // 自由漂移：极慢整体转动 + 每颗粒子独立浮动，不再跟着圆环转
        const t = clock.elapsedTime;
        const rot = t * (0.07 / (1 + this.galaxyR * 0.1));
        const a = this.galaxyAngle + rot;
        const ph = this.mesh.id * 1.37;
        _tmpTarget.set(
            Math.cos(a) * this.galaxyR + Math.sin(t * 0.35 + ph) * 0.9,
            Math.sin(a) * this.galaxyR * 0.92 + Math.cos(t * 0.28 + ph * 1.3) * 0.9,
            this.posScatter.z + Math.sin(t * 0.22 + ph * 0.7) * 1.2
        );
        return _tmpTarget;
    }

    update(dt, mode, focusTargetMesh) {
        const isFocused = mode === 'FOCUS' && this.mesh === focusTargetMesh;

        let target;
        if (isFocused) {
            // 把世界坐标换算回 mainGroup 的局部坐标，这样树怎么转照片都停在镜头前
            _invMatrix.copy(mainGroup.matrixWorld).invert();
            target = _tmpTarget.copy(focusWorldPos()).applyMatrix4(_invMatrix);
        } else if (mode === 'SCATTER' || mode === 'FOCUS') {
            target = this.scatterTarget();
        } else {
            target = this.posTree;
        }

        // 逐层编排：散开时树顶先飞、收拢时树底先落，像被风吹开又逐层拼回
        const sinceChange = clock.elapsedTime - modeChangedAt;
        const delay = isFocused ? 0
            : mode === 'TREE' ? this.layerT * 0.35
            : (1 - this.layerT) * 0.15;
        const speed = isFocused ? 8.0 : mode === 'TREE' ? 3.2 : 4.2;
        this.prevPos.copy(this.mesh.position);
        if (sinceChange >= delay) {
            this.mesh.position.lerp(target, damp(speed, dt));
        }

        if (mode === 'SCATTER') {
            this.mesh.rotation.x += this.spinSpeed.x * dt;
            this.mesh.rotation.y += this.spinSpeed.y * dt;
            this.mesh.rotation.z += this.spinSpeed.z * dt;
        } else if (mode === 'TREE') {
            if (this.type === 'PHOTO') {
                this.mesh.lookAt(0, this.mesh.position.y, 0);
                this.mesh.rotateY(Math.PI);
            } else {
                const k = damp(1.0, dt);
                this.mesh.rotation.x = THREE.MathUtils.lerp(this.mesh.rotation.x, 0, k);
                this.mesh.rotation.z = THREE.MathUtils.lerp(this.mesh.rotation.z, 0, k);
                this.mesh.rotation.y += 0.5 * dt;
            }
        }

        if (isFocused) this.mesh.lookAt(camera.position);

        // 拖尾：移动越快沿运动方向拉得越长，停下自动恢复（照片不拉伸）
        const s = this.targetScale(mode, isFocused);
        if (this.instanced && dt > 0) {
            _vel.subVectors(this.mesh.position, this.prevPos);
            const dist = _vel.length();
            const stretch = Math.min(1 + dist * 0.3, 1.5);
            if (stretch > 1.12) {
                _quat.setFromUnitVectors(_X_AXIS, _vel.normalize());
                this.mesh.quaternion.slerp(_quat, damp(10, dt));
            }
            _tmpScale.set(s * stretch, s / Math.pow(stretch, 0.25), s / Math.pow(stretch, 0.25));
        } else {
            _tmpScale.setScalar(s);
        }
        this.mesh.scale.lerp(_tmpScale, damp(6, dt));

        if (this.instanced) {
            this.mesh.updateMatrix();
            this.instanced.mesh.setMatrixAt(this.instanced.index, this.mesh.matrix);
        }
    }

    targetScale(mode, isFocused) {
        if (this.isDust) {
            // 金尘聚树时保留低亮度闪烁当灯串，散开时放大成星尘
            const twinkle = 0.75 + 0.45 * Math.sin(clock.elapsedTime * 4 + this.mesh.id * 1.7);
            if (mode === 'TREE') return this.baseScale * 0.62 * twinkle;
            return this.baseScale * 1.15 * twinkle;
        }
        if (mode === 'SCATTER' && this.type === 'PHOTO') return this.baseScale * 2.5;
        if (mode === 'FOCUS') return isFocused ? focusScale() : this.baseScale * 0.8;
        return this.baseScale;
    }
}

/** 每帧更新全部粒子，最后统一提交实例矩阵。 */
export function updateParticles(dt, mode, focusTarget) {
    if (mode !== lastMode) {
        lastMode = mode;
        modeChangedAt = clock.elapsedTime;
    }
    for (const p of particleSystem) p.update(dt, mode, focusTarget);
    for (const m of instancedMeshes) m.instanceMatrix.needsUpdate = true;
}
