/**
 * 树身：装饰物（方块 / 球 / 拐杖糖）、顶端的星星、悬浮金尘。
 *
 * 装饰物和金尘全部走 InstancedMesh：同一种「几何体 + 材质」的组合只提交一次
 * draw call。合起来 3500 个粒子从 3500 次 draw call 降到 6 次，
 * 这是中低端设备能跑满帧的关键。
 */
import * as THREE from 'three';
import { CONFIG } from './config.js?v=20261224festive3';
import { mainGroup, camera, clock } from './scene.js?v=20261224festive3';
import { Particle, particleSystem, registerInstancedMesh } from './particle.js?v=20261224festive3';
import { createCaneTexture } from './utils.js?v=20261224festive3';

let star = null;

export function createTree() {
    const caneCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -0.5, 0),
        new THREE.Vector3(0, 0.3, 0),
        new THREE.Vector3(0.1, 0.5, 0),
        new THREE.Vector3(0.3, 0.4, 0),
    ]);

    const geo = {
        sphere: new THREE.SphereGeometry(0.5, 20, 16),
        box: new THREE.BoxGeometry(0.55, 0.55, 0.55),
        gem: new THREE.OctahedronGeometry(0.42, 0),
        cane: new THREE.TubeGeometry(caneCurve, 16, 0.08, 8, false),
    };

    const mat = {
        gold: new THREE.MeshStandardMaterial({
            color: CONFIG.colors.champagneGold,
            metalness: 1.0, roughness: 0.1,
            envMapIntensity: 2.0,
            emissive: 0x443300, emissiveIntensity: 0.3,
        }),
        green: new THREE.MeshStandardMaterial({
            color: 0x0d4d26,
            metalness: 0.2, roughness: 0.7,
            emissive: 0x063d1a, emissiveIntensity: 0.4,
        }),
        red: new THREE.MeshPhysicalMaterial({
            color: 0xd61f36,
            metalness: 0.3, roughness: 0.2, clearcoat: 1.0,
            emissive: 0x66000f, emissiveIntensity: 0.55,
        }),
        teal: new THREE.MeshPhysicalMaterial({
            color: 0x12c2a8, metalness: 0.35, roughness: 0.18, clearcoat: 1.0,
            emissive: 0x04584a, emissiveIntensity: 0.55,
        }),
        pink: new THREE.MeshPhysicalMaterial({
            color: 0xff6fb5, metalness: 0.3, roughness: 0.2, clearcoat: 1.0,
            emissive: 0x66163c, emissiveIntensity: 0.55,
        }),
        silver: new THREE.MeshStandardMaterial({
            color: 0xf2f6ff, metalness: 1.0, roughness: 0.12,
            envMapIntensity: 2.2, emissive: 0x334155, emissiveIntensity: 0.5,
        }),
        purple: new THREE.MeshPhysicalMaterial({
            color: 0x8b5cff, metalness: 0.4, roughness: 0.15, clearcoat: 1.0,
            emissive: 0x2c0a66, emissiveIntensity: 0.55,
        }),
        giftRed: new THREE.MeshStandardMaterial({
            color: 0xb81c30, roughness: 0.45, metalness: 0.15,
            emissive: 0x3d0008, emissiveIntensity: 0.6,
        }),
        giftTeal: new THREE.MeshStandardMaterial({
            color: 0x0f766e, roughness: 0.45, metalness: 0.15,
            emissive: 0x04332f, emissiveIntensity: 0.6,
        }),
        cane: new THREE.MeshStandardMaterial({ map: createCaneTexture(), roughness: 0.4 }),
    };

    // 每种装饰物的出现权重，加起来是 1（绿方块从 0.40 降到 0.12，多彩灯球补上）
    const kinds = [
        { type: 'BOX',          geo: geo.box,    mat: mat.green,    weight: 0.12 },
        { type: 'GOLD_BOX',     geo: geo.box,    mat: mat.gold,     weight: 0.14 },
        { type: 'GIFT_RED',     geo: geo.box,    mat: mat.giftRed,  weight: 0.07 },
        { type: 'GIFT_TEAL',    geo: geo.box,    mat: mat.giftTeal, weight: 0.05 },
        { type: 'GOLD_SPHERE',  geo: geo.sphere, mat: mat.gold,     weight: 0.20 },
        { type: 'RED',          geo: geo.sphere, mat: mat.red,      weight: 0.13 },
        { type: 'TEAL',         geo: geo.sphere, mat: mat.teal,     weight: 0.11 },
        { type: 'PINK',         geo: geo.sphere, mat: mat.pink,     weight: 0.08 },
        { type: 'SILVER',       geo: geo.sphere, mat: mat.silver,   weight: 0.06 },
        { type: 'GEM',          geo: geo.gem,    mat: mat.purple,   weight: 0.02 },
        { type: 'CANE',         geo: geo.cane,   mat: mat.cane,     weight: 0.02 },
    ];

    // InstancedMesh 的容量必须提前确定，所以先掷骰子决定每种各有几个
    const assignments = rollKinds(kinds, CONFIG.particles.count);

    kinds.forEach((kind, k) => {
        const total = assignments[k];
        if (!total) return;

        const instanced = makeInstancedMesh(kind.geo, kind.mat, total);

        for (let i = 0; i < total; i++) {
            const holder = new THREE.Object3D();
            // 大小拉开差异：少数大灯球 + 多数小点，景深感更强
            holder.scale.setScalar(Math.random() < 0.12 ? 0.95 + Math.random() * 0.55 : 0.34 + Math.random() * 0.5);
            holder.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
            particleSystem.push(new Particle(holder, kind.type, false, { mesh: instanced, index: i }));
        }
    });

    star = createStar();
    mainGroup.add(star);
}

/** 按权重把 total 个名额分配给各种装饰物。 */
function rollKinds(kinds, total) {
    const counts = new Array(kinds.length).fill(0);

    for (let i = 0; i < total; i++) {
        let r = Math.random();
        let k = 0;
        while (k < kinds.length - 1 && (r -= kinds[k].weight) >= 0) k++;
        counts[k]++;
    }

    return counts;
}

function makeInstancedMesh(geometry, material, count) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // 粒子散开后会远超初始包围球，交给 GPU 画就好，不值得每帧重算
    mesh.frustumCulled = false;
    mainGroup.add(mesh);
    return registerInstancedMesh(mesh);
}

/**
 * 让星星始终正对镜头。
 *
 * 星星是一个沿 Z 轴挤出的扁平五角星，而整棵树是持续自转的 —— 每转过 90°
 * 就会看到它的侧面，变成一块没有形状的金片。做成 billboard 之后，
 * 无论树怎么转、用户怎么拖动视角，星星都保持完整的五角形。
 */
export function updateStar() {
    if (!star) return;

    star.lookAt(camera.position);

    // 轻微的明暗呼吸，让树顶不至于死板
    star.material.emissiveIntensity = 1.0 + 0.35 * Math.sin(clock.elapsedTime * 1.6);
}

function createStar() {
    const shape = new THREE.Shape();
    const points = 5;
    const outerRadius = 1.5;
    const innerRadius = 0.7;

    for (let i = 0; i < points * 2; i++) {
        const angle = (i * Math.PI) / points + Math.PI / 2;
        const r = i % 2 === 0 ? outerRadius : innerRadius;
        const x = Math.cos(angle) * r;
        const y = Math.sin(angle) * r;
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
    }
    shape.closePath();

    const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: 0.4,
        bevelEnabled: true,
        bevelThickness: 0.1,
        bevelSize: 0.1,
        bevelSegments: 2,
    });
    geometry.center();

    const material = new THREE.MeshStandardMaterial({
        color: 0xffdd88,
        emissive: 0xffaa00, emissiveIntensity: 1.0,
        metalness: 1.0, roughness: 0,
    });

    const star = new THREE.Mesh(geometry, material);
    star.position.set(0, CONFIG.particles.treeHeight / 2 + 1.2, 0);
    return star;
}

/** 多彩星尘：聚树时是灯串闪烁，散开时是星系尘埃。 */
export function createDust() {
    const count = CONFIG.particles.dustCount;
    if (!count) return;

    const geometry = new THREE.TetrahedronGeometry(0.09, 0);
    const material = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9 });
    const instanced = makeInstancedMesh(geometry, material, count);
    const palette = [0xffeebb, 0xffd966, 0x7dffd4, 0xff9ad5, 0xffffff, 0xffb59a]
        .map((h) => new THREE.Color(h));

    for (let i = 0; i < count; i++) {
        const holder = new THREE.Object3D();
        holder.scale.setScalar(0.5 + Math.random() * 1.1);
        instanced.setColorAt(i, palette[Math.floor(Math.random() * palette.length)]);
        particleSystem.push(new Particle(holder, 'DUST', true, { mesh: instanced, index: i }));
    }
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
}
