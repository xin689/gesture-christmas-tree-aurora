/**
 * 入口：按顺序搭好场景，先跑起渲染循环，再去后台加载手势模型。
 */
import { CONFIG, STATE, applyQuality } from './config.js?v=20261224festive3';
import { initScene, composer, controls, mainGroup, clock } from './scene.js?v=20261224festive3';
import { createTree, createDust, updateStar } from './tree.js?v=20261224festive3';
import { createSnow, updateSnow } from './snow.js?v=20261224festive3';
import { createEnvironment, updateEnvironment } from './environment.js?v=20261224festive3';
import { initPhotos, loadInitialPhotos } from './photos.js?v=20261224festive3';
import { updateParticles } from './particle.js?v=20261224festive3';
import { initGestures } from './gestures.js?v=20261224festive3';
import { initUI, hideLoader, setStatus } from './ui.js?v=20261224festive3';
import { initDemo, isDemoMode, updateDemo } from './demo.js?v=20261224festive3';
import { particleSystem } from './particle.js?v=20261224festive3';

function boot() {
    const tier = applyQuality();
    console.info(
        `[tree] 画质档位：${tier}（装饰物 ${CONFIG.particles.count} / 金尘 ${CONFIG.particles.dustCount} / 雪花 ${CONFIG.particles.snowCount}）` +
        ' · 可用 ?quality=high|medium|low 强制指定'
    );

    // 要在 initUI 之前确定，否则首次引导会盖在演示画面上
    initDemo(pickRandomPhoto);

    initScene();
    createEnvironment();
    createTree();
    createDust();
    createSnow();
    initPhotos();
    initUI();

    // 关键：先让画面动起来再做别的。
    // 旧版本要 await 完 MediaPipe 才调 animate()，模型下载失败就是一片永久黑屏。
    animate();
    hideLoader();

    loadInitialPhotos();

    if (isDemoMode()) return;

    setStatus('正在加载手势模型…');
    initGestures().then((ok) => {
        if (ok) return;
        console.info('[tree] 手势不可用，可用鼠标拖拽旋转、滚轮缩放，T / S 切换形态');
    });
}

/** 随机挑一张照片作为 FOCUS 目标。 */
function pickRandomPhoto() {
    const photos = particleSystem.filter((p) => p.type === 'PHOTO');
    return photos.length ? photos[Math.floor(Math.random() * photos.length)].mesh : null;
}

function animate() {
    requestAnimationFrame(animate);

    const dt = Math.min(clock.getDelta(), 0.1); // 切回标签页时 dt 会很大，钳一下防止粒子瞬移

    updateDemo(dt, pickRandomPhoto);
    updateRotation(dt);

    // 必须在 updateParticles 之前刷新：FOCUS 模式要把世界坐标换算回 mainGroup
    // 的局部坐标，而 matrixWorld 默认要等到 render() 才更新 —— 那样用的就是上一帧
    // 的朝向，被选中的照片在树旋转时会跟着飘而不是钉在镜头前。
    mainGroup.updateMatrixWorld(true);

    updateParticles(dt, STATE.mode, STATE.focusTarget);
    updateSnow(dt);
    updateEnvironment(dt, STATE.mode);
    updateStar();

    controls.update();
    composer.render();
}

/** 手势散开时由手的位置驱动旋转，否则缓慢自转。 */
function updateRotation(dt) {
    if (STATE.mode === 'SCATTER' && STATE.hand.detected) {
        const targetY = STATE.hand.x * Math.PI * 0.9;
        const targetX = STATE.hand.y * Math.PI * 0.25;
        STATE.rotation.y += (targetY - STATE.rotation.y) * 3.0 * dt;
        STATE.rotation.x += (targetX - STATE.rotation.x) * 3.0 * dt;
    } else if (!STATE.userControllingCamera) {
        // FOCUS 时停转：树转会让居中照片追赶移动目标、滞后偏出屏幕（竖屏尤甚）
        // SCATTER 星系盘面正对镜头，只做缓慢倾转，别转成侧面一条线
        const spin = STATE.mode === 'TREE' ? 0.3 : STATE.mode === 'FOCUS' ? 0 : 0.28;
        STATE.rotation.y += spin * dt;
        const targetX = STATE.mode === 'SCATTER' ? -0.38 : 0;
        STATE.rotation.x += (targetX - STATE.rotation.x) * 1.6 * dt;
        if (STATE.mode === 'SCATTER') {
            // 把朝向缓缓拉回正对镜头（取最短弧）
            const wrapped = Math.atan2(Math.sin(STATE.rotation.y), Math.cos(STATE.rotation.y));
            // 散开保持3D旋转展示，不拉回正面
        }
    }

    mainGroup.rotation.y = STATE.rotation.y;
    mainGroup.rotation.x = STATE.rotation.x;
}

boot();
