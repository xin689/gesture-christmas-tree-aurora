/**
 * 场景层升级（2026-12-24）：
 * 极光光带 + 雪山剪影 + 地面微光 + 树下礼物堆（背景场景，不随树转）
 * 自由星系点云 + 中心亮核（挂 mainGroup，散开时亮起）
 * bokeh 大虚化光斑（前景/背景景深）
 * 全部程序化生成，零外部资源。
 */
import * as THREE from 'three';
import { CONFIG } from './config.js?v=20261224festive3';
import { scene, mainGroup, clock } from './scene.js?v=20261224festive3';
import { createSnowflakeTexture, createCaneTexture, damp } from './utils.js?v=20261224festive3';

let galaxyGroup = null;
let galaxyPoints = null;
let galaxyBands = [];
let coreSprite = null;
let coreHalo = null;
let auroraMats = [];
let bgMat = null;
let bokehGroup = null;
let giftGroup = null;
let groundGlow = null;
let envTime = 0;
let festiveMats = [];
let festiveGroup = null;

const _c = new THREE.Color();

function radialTexture(inner = 'rgba(255,240,200,1)', mid = 'rgba(255,190,90,0.45)') {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, inner);
    g.addColorStop(0.35, mid);
    g.addColorStop(1, 'rgba(255,180,80,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(c);
}

export function createEnvironment() {
    createFlowingBackground();
    // createAurora removed: arc bands looked like a ring on portrait phones
    createMountains();
    createGround();
    createGifts();
    createGalaxy();
    createBokeh();
    createFestiveExtras();
}

/* ---------------- 动态流动极光背景（整幅夜空） ---------------- */
function createFlowingBackground() {
    bgMat = new THREE.ShaderMaterial({
        uniforms:{uTime:{value:0},uBgA:{value:new THREE.Color(0x03101f)},uBgB:{value:new THREE.Color(0x0a2a4a)},uAurA:{value:new THREE.Color(0x2ee6a8)},uAurB:{value:new THREE.Color(0x37c8ff)}},
        vertexShader: `
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: `
            varying vec2 vUv;
            uniform float uTime; uniform vec3 uBgA; uniform vec3 uBgB; uniform vec3 uAurA; uniform vec3 uAurB;
            float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
            float noise(vec2 p) {
                vec2 i = floor(p), f = fract(p);
                f = f * f * (3.0 - 2.0 * f);
                return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
                           mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
            }
            void main() {
                vec2 p = vUv;
                float t = uTime * 0.045;
                // 深蓝夜空纵向渐变
                vec3 col = mix(uBgA, uBgB, p.y);
                col = mix(col, vec3(0.05, 0.03, 0.14), smoothstep(0.65, 1.0, p.y) * 0.7);
                // 流动的极光云絮：两层噪声互相推挤，缓慢漂移
                float n1 = noise(vec2(p.x * 3.2 + t * 2.2, p.y * 2.0 - t * 1.3));
                float n2 = noise(vec2(p.x * 5.5 - t * 1.6 + n1 * 2.4, p.y * 3.4 + t));
                float flow = smoothstep(0.42, 0.85, n1 * 0.6 + n2 * 0.55);
                float horizonFade = smoothstep(0.08, 0.45, p.y);
                vec3 auroraCol = mix(uAurA, uAurB, n2);
                auroraCol = mix(auroraCol, vec3(0.65, 0.3, 1.0), smoothstep(0.7, 1.0, p.y) * 0.55);
                col += auroraCol * flow * horizonFade * 0.20;
                // 极光竖纹光柱，随流动明暗
                float rays = 0.5 + 0.5 * sin(p.x * 90.0 + n1 * 14.0 + uTime * 0.35);
                col += auroraCol * pow(rays, 3.0) * flow * horizonFade * 0.07;
                // 粉紫星云微光，低处暖一点
                col += vec3(0.45, 0.16, 0.4) * smoothstep(0.55, 0.95, n2) * 0.10;
                col += vec3(0.5, 0.32, 0.1) * pow(1.0 - p.y, 3.0) * 0.16;
                gl_FragColor = vec4(col * 0.5, 1.0);
            }`,
        depthWrite: false,
        fog: false,
    });
    const bg = new THREE.Mesh(new THREE.PlaneGeometry(320, 190), bgMat);
    bg.position.set(0, 14, -78);
    bg.frustumCulled = false;
    bg.renderOrder = -10;
    scene.add(bg);
}

/* ---------------- 极光 ---------------- */
function createAurora() {
    const vert = `
        varying vec2 vUv;
        uniform float uTime;
        uniform float uPhase;
        void main() {
            vUv = uv;
            vec3 p = position;
            p.y += sin(uv.x * 9.0 + uTime * 0.35 + uPhase) * 1.6 * uv.y;
            p.z += cos(uv.x * 7.0 + uTime * 0.25 + uPhase) * 2.0;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`;
    const frag = `
        varying vec2 vUv;
        uniform float uTime;
        uniform float uPhase;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        void main() {
            float bands = 0.55 + 0.45 * sin(vUv.x * 46.0 + uTime * 0.7 + uPhase + sin(vUv.x * 13.0) * 2.2);
            float vertical = smoothstep(0.0, 0.25, vUv.y) * pow(1.0 - vUv.y, 1.6);
            float edge = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
            vec3 col = mix(uColorA, uColorB, vUv.y);
            float a = vertical * edge * (0.25 + 0.55 * bands);
            gl_FragColor = vec4(col, a * 0.42);
        }`;
    const defs = [
        { y: 19, z: -46, h: 13, phase: 0, a: 0x2ee6a8, b: 0x7a5cff },
        { y: 22, z: -52, h: 15, phase: 2.4, a: 0x37c8ff, b: 0x2ee6a8 },
        { y: 16, z: -40, h: 9, phase: 4.6, a: 0x8affd1, b: 0xff7ad9 },
    ];
    for (const d of defs) {
        const geo = new THREE.PlaneGeometry(150, d.h, 96, 1);
        // 把平面弯成弧形，包住画面上方
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            pos.setY(i, pos.getY(i) + Math.sin((x / 150 + 0.5) * Math.PI) * 4 - Math.abs(x) * 0.045);
            pos.setZ(i, -Math.pow(Math.abs(x) / 75, 2) * 14);
        }
        const mat = new THREE.ShaderMaterial({
            vertexShader: vert,
            fragmentShader: frag,
            uniforms: {
                uTime: { value: 0 },
                uPhase: { value: d.phase },
                uColorA: { value: new THREE.Color(d.a) },
                uColorB: { value: new THREE.Color(d.b) },
            },
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
            fog: false,
        });
        auroraMats.push(mat);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(0, d.y, d.z);
        mesh.rotation.z = (d.phase - 2.3) * 0.028;
        mesh.frustumCulled = false;
        scene.add(mesh);
    }
}

/* ---------------- 雪山剪影 ---------------- */
function createMountains() {
    const layers = [
        { z: -48, base: -16, amp: 13, color: 0x10263f, seed: 7 },
        { z: -38, base: -16.5, amp: 9, color: 0x0a1a2e, seed: 23 },
    ];
    for (const L of layers) {
        const shape = new THREE.Shape();
        const W = 190;
        shape.moveTo(-W / 2, L.base);
        let s = L.seed;
        const rand = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
        const peaks = [];
        for (let x = -W / 2; x <= W / 2; x += 6 + rand() * 9) {
            const y = L.base + 3 + Math.pow(rand(), 1.4) * L.amp + Math.max(0, 6 - Math.abs(x) * 0.12);
            peaks.push([x, y]);
            shape.lineTo(x, y);
        }
        shape.lineTo(W / 2, L.base);
        shape.closePath();
        const mesh = new THREE.Mesh(
            new THREE.ShapeGeometry(shape),
            new THREE.MeshBasicMaterial({ color: L.color, fog: false })
        );
        mesh.position.z = L.z;
        scene.add(mesh);
        // 山顶雪线：沿峰点画一条淡蓝白折线
        const pts = peaks.map(([x, y]) => new THREE.Vector3(x, y + 0.06, L.z + 0.1));
        const line = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(pts),
            new THREE.LineBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.35, fog: false })
        );
        scene.add(line);
    }
}

/* ---------------- 地面微光 ---------------- */
function createGround() {
    const tex = radialTexture('rgba(255,220,160,0.85)', 'rgba(120,180,255,0.28)');
    groundGlow = new THREE.Mesh(
        new THREE.CircleGeometry(21, 48),
        new THREE.MeshBasicMaterial({
            map: tex, transparent: true, opacity: 0.38,
            blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
        })
    );
    groundGlow.rotation.x = -Math.PI / 2;
    groundGlow.position.y = -12.45;
    scene.add(groundGlow);
    // 雪地暗面，托住礼物堆
    const snow = new THREE.Mesh(
        new THREE.CircleGeometry(65, 48),
        new THREE.MeshBasicMaterial({ color: 0x0a1c30, transparent: true, opacity: 0.92, fog: false })
    );
    snow.rotation.x = -Math.PI / 2;
    snow.position.y = -12.55;
    scene.add(snow);
}

/* ---------------- 树下礼物堆 ---------------- */
function createGifts() {
    giftGroup = new THREE.Group();
    const palette = [0xa31628, 0x0f6e52, 0xc78f1d, 0x2456b8, 0xb83a82, 0x5b3fd4, 0x0a8a7d];
    const N = 42;
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const boxMat = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.15 });
    const boxes = new THREE.InstancedMesh(boxGeo, boxMat, N);
    const ribbonMat = new THREE.MeshStandardMaterial({
        color: 0xffd966, roughness: 0.3, metalness: 0.7,
        emissive: 0x664400, emissiveIntensity: 0.5,
    });
    const ribbonsA = new THREE.InstancedMesh(boxGeo, ribbonMat, N);
    const ribbonsB = new THREE.InstancedMesh(boxGeo, ribbonMat, N);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < N; i++) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 3.2 + Math.pow(Math.random(), 0.7) * 7.5;
        const w = 0.75 + Math.random() * 1.35;
        const h = 0.7 + Math.random() * 1.2;
        const x = Math.cos(ang) * rad;
        const z = Math.sin(ang) * rad * 0.72 + 1.5;
        const stack = rad < 5 ? Math.random() * 1.1 : 0;
        dummy.position.set(x, -12.5 + h / 2 + stack, z);
        dummy.rotation.set(0, Math.random() * Math.PI, 0);
        dummy.scale.set(w, h, w * (0.75 + Math.random() * 0.4));
        dummy.updateMatrix();
        boxes.setMatrixAt(i, dummy.matrix);
        boxes.setColorAt(i, _c.setHex(palette[i % palette.length]));
        dummy.scale.set(w * 1.02, h * 1.02, 0.16);
        dummy.updateMatrix();
        ribbonsA.setMatrixAt(i, dummy.matrix);
        dummy.scale.set(0.16, h * 1.02, w * 0.85);
        dummy.updateMatrix();
        ribbonsB.setMatrixAt(i, dummy.matrix);
    }
    boxes.instanceColor.needsUpdate = true;
    giftGroup.add(boxes, ribbonsA, ribbonsB);
    scene.add(giftGroup);
}

/* ---------------- 自由星系：点云 + 中心亮核（无圆环光带） ---------------- */
export const GALAXY = { arms: 3, twist: 0.15, maxR: 34 };

export function galaxyPoint(out) {
    // 自由星系扩散：角度完全随机，不再束缚在旋臂/圆环上
    const r = 1.4 + Math.pow(Math.random(), 0.75) * GALAXY.maxR;
    const angle = Math.random() * Math.PI * 2;
    out.set(
        Math.cos(angle) * r,
        Math.sin(angle) * r * 0.92,
        (Math.random() + Math.random() - 1) * (3.5 + r * 0.3)
    );
    return { r, angle };
}

function createGalaxy() {
    galaxyGroup = new THREE.Group();
    mainGroup.add(galaxyGroup);

    // 点云：便宜的密度补充，GPU 点粒子
    const count = Math.round(CONFIG.particles.dustCount * 2.2);
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const palette = [0xffe9b0, 0xffd966, 0x7dffd4, 0x6fd3ff, 0xff9ad5, 0xffffff, 0xff8a7a]
        .map((h) => new THREE.Color(h));
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
        galaxyPoint(v);
        positions.set([v.x, v.y, v.z], i * 3);
        const col = palette[Math.floor(Math.random() * palette.length)];
        const bright = 0.55 + Math.random() * 0.75;
        colors.set([col.r * bright, col.g * bright, col.b * bright], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    galaxyPoints = new THREE.Points(geo, new THREE.PointsMaterial({
        size: 0.34,
        map: createSnowflakeTexture(),
        vertexColors: true,
        transparent: true,
        opacity: 0.12,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
    }));
    galaxyPoints.frustumCulled = false;
    galaxyGroup.add(galaxyPoints);

    // 中心亮核 + 外晕
    coreSprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: radialTexture('rgba(255,250,230,1)', 'rgba(255,200,100,0.55)'),
        transparent: true, opacity: 0.12,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    coreSprite.scale.setScalar(9);
    galaxyGroup.add(coreSprite);
    coreHalo = null; // large halo removed: read as a ring
}

/* ---------------- bokeh 虚化光斑 ---------------- */
function createBokeh() {
    bokehGroup = new THREE.Group();
    const tex = radialTexture('rgba(255,255,255,0.9)', 'rgba(255,255,255,0.28)');
    const palette = [0xffd966, 0x7dffd4, 0xff9ad5, 0x6fd3ff, 0xfff2cc, 0xff8a7a];
    const N = CONFIG.activeQuality === 'low' ? 36 : 72;
    for (let i = 0; i < N; i++) {
        const front = Math.random() < 0.35;
        const mat = new THREE.SpriteMaterial({
            map: tex,
            color: palette[i % palette.length],
            transparent: true,
            opacity: front ? 0.10 + Math.random() * 0.10 : 0.14 + Math.random() * 0.20,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false,
        });
        const sp = new THREE.Sprite(mat);
        const scale = front ? 3.5 + Math.random() * 5 : 1.4 + Math.random() * 3.2;
        sp.scale.setScalar(scale);
        sp.position.set(
            (Math.random() - 0.5) * 76,
            (Math.random() - 0.42) * 44,
            front ? 12 + Math.random() * 14 : -14 - Math.random() * 22
        );
        sp.userData = { baseY: sp.position.y, phase: Math.random() * Math.PI * 2, speed: 0.25 + Math.random() * 0.5 };
        bokehGroup.add(sp);
    }
    scene.add(bokehGroup);
}

/* ---------------- 每帧更新 ---------------- */
export function updateEnvironment(dt, mode) {
    envTime += dt; const t = envTime;
    if (bgMat) bgMat.uniforms.uTime.value = t;
    for (const m of auroraMats) m.uniforms.uTime.value = t;

    const scattered = mode === 'SCATTER' || mode === 'FOCUS';
    const k = damp(1.6, dt);
    if (galaxyPoints) {
        galaxyPoints.material.opacity += ((scattered ? 0.95 : 0.14) - galaxyPoints.material.opacity) * k;
    }
    for (const b of galaxyBands) {
        b.material.opacity += ((scattered ? 0.09 : 0.0) - b.material.opacity) * k;
    }
    if (coreSprite) {
        coreSprite.material.opacity += ((scattered ? 0.72 : 0.12) - coreSprite.material.opacity) * k;
        coreSprite.scale.setScalar(7 + Math.sin(t * 2.2) * 0.7);
    }
    if (coreHalo) {
        coreHalo.material.opacity += ((scattered ? 0.3 : 0.06) - coreHalo.material.opacity) * k;
        coreHalo.scale.setScalar(18 + Math.sin(t * 1.4) * 1.8);
    }
    if (galaxyGroup && scattered) galaxyGroup.rotation.z += dt * 0.012;
    if (groundGlow) groundGlow.material.opacity = 0.36 + Math.sin(t * 1.8) * 0.06;
    festiveMats.forEach((m,i)=>{ m.emissiveIntensity = 0.75 + 0.55*Math.sin(t*2.6 + i*1.7); });
    if (festiveGroup) festiveGroup.rotation.z = Math.sin(t*0.35)*0.004;
    if (bokehGroup) {
        for (const sp of bokehGroup.children) {
            sp.position.y = sp.userData.baseY + Math.sin(t * sp.userData.speed + sp.userData.phase) * 1.1;
        }
    }
}


/* ---------------- 圣诞元素：小松树 / 雪人 / 路灯花环 / 灯串 / 拐杖糖 / 雪丘 ---------------- */
function createFestiveExtras() {
    festiveGroup = new THREE.Group();
    scene.add(festiveGroup);
    const std = (color, opts={}) => new THREE.MeshStandardMaterial({color, roughness:.55, metalness:.08, ...opts});
    const pineMats=[std(0x0d5c36,{emissive:0x063d22,emissiveIntensity:.35}),std(0x12805a,{emissive:0x06402e,emissiveIntensity:.35}),std(0x0a4a3a,{emissive:0x043528,emissiveIntensity:.35})];
    const trunkMat=std(0x6b3f22), snowMat=std(0xf4fbff,{roughness:.85,emissive:0x22384d,emissiveIntensity:.25});
    const goldMat=std(0xffd966,{metalness:.9,roughness:.2,emissive:0x8a5a00,emissiveIntensity:.8});
    const bulbCols=[0xffd966,0xff5a6e,0x54e0c7,0x6fd3ff,0xff9ad5];
    const bulbMats=bulbCols.map(c=>{const m=std(c,{emissive:c,emissiveIntensity:1});festiveMats.push(m);return m;});
    const sphereGeo=new THREE.SphereGeometry(1,14,10), coneGeo=new THREE.ConeGeometry(1,1,18), cylGeo=new THREE.CylinderGeometry(1,1,1,12);
    const add=(parent,geo,mat,x,y,z,sx=1,sy=1,sz=1,rx=0,ry=0,rz=0)=>{const m=new THREE.Mesh(geo,mat);m.position.set(x,y,z);m.scale.set(sx,sy,sz);m.rotation.set(rx,ry,rz);parent.add(m);return m;};

    // 两侧小松树，错落景深
    const pines=[[-17,-5,1.15],[-13.5,1,.82],[14.5,-4,1.0],[18.5,2,.75],[-21,3,.65],[22,-7,.9],[-9.8,-3,.72],[10.1,-3,.68]];
    pines.forEach(([x,z,sc],idx)=>{
        const g=new THREE.Group(); g.position.set(x,-12.5,z); g.scale.setScalar(sc); festiveGroup.add(g);
        add(g,cylGeo,trunkMat,0,.7,0,.32,1.4,.32);
        [[2.5,3.4,2.2],[1.9,3.0,4.1],[1.3,2.6,5.8]].forEach(([r,h,y],i)=>add(g,coneGeo,pineMats[(idx+i)%3],0,y,0,r,h,r));
        add(g,coneGeo,snowMat,0,6.55,0,.55,1.0,.55);
        add(g,new THREE.OctahedronGeometry(.42),goldMat,0,7.35,0,1,1.5,1);
        for(let i=0;i<14;i++){const a=i*2.4+idx, yy=1.7+(i%6)*.78, rr=2.25-(yy-1.7)*.24;add(g,sphereGeo,bulbMats[i%5],Math.cos(a)*rr,yy,Math.sin(a)*rr,.17,.17,.17);}
    });

    // 雪人：围巾、胡萝卜鼻、纽扣、树枝手
    const makeSnowman=(x,z,sc,scarf)=>{
        const g=new THREE.Group();g.position.set(x,-12.5,z);g.scale.setScalar(sc);festiveGroup.add(g);
        add(g,sphereGeo,snowMat,0,1.05,0,1.25,1.05,1.1); add(g,sphereGeo,snowMat,0,2.65,0,.82,.78,.75);
        const scarfMat=std(scarf,{emissive:scarf,emissiveIntensity:.18});
        add(g,new THREE.TorusGeometry(.72,.2,10,24),scarfMat,0,2.08,0,1,1,1,Math.PI/2);
        add(g,new THREE.BoxGeometry(.42,1.0,.12),scarfMat,.55,1.45,.72,1,1,1,0,0,-.18);
        add(g,coneGeo,std(0xff7a1a,{emissive:0x7a2d00,emissiveIntensity:.4}),0,2.62,.95,.16,.75,.16,Math.PI/2);
        const black=std(0x111827);
        [-.28,.28].forEach(xx=>add(g,sphereGeo,black,xx,2.88,.72,.09,.09,.09));
        [.85,1.25,1.62].forEach(yy=>add(g,sphereGeo,black,0,yy,1.02-(yy-.85)*.18,.1,.1,.1));
        add(g,cylGeo,trunkMat,-1.35,1.75,0,.07,1.7,.07,0,0,1.05);
        add(g,cylGeo,trunkMat,1.35,1.9,0,.07,1.7,.07,0,0,-1.25);
        add(g,cylGeo,std(0xb81c30,{emissive:0x4d000d,emissiveIntensity:.35}),0,3.42,0,.58,.18,.58);
        add(g,cylGeo,std(0xb81c30,{emissive:0x4d000d,emissiveIntensity:.35}),0,3.82,0,.42,.65,.42);
    };
    makeSnowman(-8.3,4.8,.82,0xd61f36); makeSnowman(8.5,5,.7,0x0f766e);

    // 路灯 + 花环
    const makeLamp=(x,z)=>{
        const g=new THREE.Group();g.position.set(x,-12.5,z);festiveGroup.add(g);
        const iron=std(0x1f2937,{metalness:.65,roughness:.35});
        add(g,cylGeo,iron,0,3.4,0,.13,6.8,.13); add(g,coneGeo,iron,0,7.55,0,.85,.8,.85);
        const lampMat=std(0xffe6a3,{emissive:0xffb84d,emissiveIntensity:1.6}); festiveMats.push(lampMat);
        add(g,sphereGeo,lampMat,0,6.85,0,.52,.62,.52);
        const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:radialTexture('rgba(255,230,170,.95)','rgba(255,170,70,.35)'),transparent:true,opacity:.55,blending:THREE.AdditiveBlending,depthWrite:false}));
        glow.scale.setScalar(4.2);glow.position.set(0,6.85,.2);g.add(glow);
        add(g,new THREE.TorusGeometry(.62,.18,10,28),pineMats[1],0,4.9,.18);
        for(let i=0;i<10;i++){const a=i/10*Math.PI*2;add(g,sphereGeo,bulbMats[i%5],Math.cos(a)*.62,4.9+Math.sin(a)*.62,.38,.11,.11,.11);}
    };
    makeLamp(-13.2,-1); makeLamp(13.4,-2); makeLamp(-20,-4); makeLamp(20.5,-5);

    // 背景灯串：两段垂弧，只做氛围不束缚粒子
    const makeGarland=(x0,x1,y,z,sag)=>{
        const pts=[];for(let i=0;i<=40;i++){const t=i/40;pts.push(new THREE.Vector3(x0+(x1-x0)*t,y-Math.sin(t*Math.PI)*sag,z));}
        festiveGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),new THREE.LineBasicMaterial({color:0x2f7d5b,transparent:true,opacity:.75})));
        for(let i=1;i<20;i++){const p=pts[i*2];add(festiveGroup,sphereGeo,bulbMats[i%5],p.x,p.y-.22,p.z,.2,.26,.2);}
    };
    makeGarland(-30,-7,17.5,-20,3.2); makeGarland(7,30,17.5,-20,3.2); makeGarland(-24,24,20.5,-27,2.4);

    // 拐杖糖插在礼物堆两侧
    const caneMat=new THREE.MeshStandardMaterial({map:createCaneTexture(),roughness:.35,emissive:0x330008,emissiveIntensity:.25});
    [-7.1,7.3].forEach((x,i)=>{
        const curve=new THREE.CatmullRomCurve3([new THREE.Vector3(0,0,0),new THREE.Vector3(0,2.8,0),new THREE.Vector3(.25,3.55,0),new THREE.Vector3(.95,3.45,0),new THREE.Vector3(1.05,2.85,0)]);
        const cane=new THREE.Mesh(new THREE.TubeGeometry(curve,24,.17,10),caneMat);
        cane.position.set(x,-12.5,5.5);cane.rotation.z=i?-.12:.12;if(i)cane.scale.x=-1;festiveGroup.add(cane);
    });

    // 前景雪丘
    [[-15,8,7,1.5],[15,9,8,1.7],[-24,5,9,2],[24,6,9,2]].forEach(([x,z,r,h])=>add(festiveGroup,sphereGeo,snowMat,x,-12.7,z,r,h,r*.55));
}
