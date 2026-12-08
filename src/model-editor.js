import {
    ACESFilmicToneMapping, AnimationMixer, Box3, DirectionalLight, GridHelper, HemisphereLight,
    PerspectiveCamera, PMREMGenerator, Scene, Sphere, Vector3, WebGLRenderer
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadModel } from './model-loaders.js';
import { followTheme, t } from './ui.js';

const vscode = acquireVsCodeApi();
const get = id => document.getElementById(id);
const stage = get('model-stage');
const status = get('model-status');
const progress = get('model-progress');
const outline = get('model-outline');
const outlineToggle = get('model-outline-toggle');
const request = new AbortController();
let viewer;

function showError(message, detail = '') {
    progress.hidden = true;
    status.dataset.error = '';
    get('model-status-text').textContent = message;
    const description = get('model-status-detail');
    description.textContent = detail;
    description.hidden = !detail;
}

function modelDetails(model, bounds) {
    const stats = { meshes: 0, triangles: 0, points: 0 };
    const materials = new Set();
    const geometries = new Set();
    model.traverse(object => {
        const geometry = object.geometry;
        if (!geometry) return;
        geometries.add(geometry);
        for (const material of [].concat(object.material ?? [])) materials.add(material);
        if (object.isMesh) {
            stats.meshes += 1;
            stats.triangles += Math.floor((geometry.index?.count ?? geometry.attributes.position.count) / 3) *
                (object.isInstancedMesh ? object.count : 1);
        } else if (object.isPoints) stats.points += geometry.attributes.position.count;
    });
    const format = new Intl.NumberFormat(document.documentElement.lang);
    const dimensions = new Intl.NumberFormat(document.documentElement.lang, { maximumSignificantDigits: 4 });
    const items = Object.entries(stats).filter(([, value]) => value).map(([name, value]) =>
        format.format(value) + ' ' + t['model' + name[0].toUpperCase() + name.slice(1)]);
    items.push(bounds.getSize(new Vector3()).toArray().map(value => dimensions.format(value)).join(' × '));
    get('model-stats').textContent = items.join(' · ');
    return { materials, geometries };
}

function sceneOutline(model, focus) {
    function list(objects) {
        const root = document.createElement('ul');
        for (const object of objects) {
            if (!object.geometry && !object.children.length) continue;
            const row = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = object.name || t.modelObject;
            button.title = button.textContent;
            button.addEventListener('click', () => focus(object));
            row.append(button);
            if (object.children.length) row.append(list(object.children));
            root.append(row);
        }
        return root;
    }
    outline.replaceChildren(list(!model.geometry && !model.name ? model.children : [model]));
    outlineToggle.onclick = () => {
        outline.hidden = !outline.hidden;
        outlineToggle.setAttribute('aria-expanded', String(!outline.hidden));
    };
}

function showModel(model, animations) {
    const bounds = model && new Box3().setFromObject(model);
    if (!bounds || bounds.isEmpty() || !bounds.min.toArray().concat(bounds.max.toArray()).every(Number.isFinite)) {
        showError(t.modelNoGeometry);
        return;
    }
    const canvas = document.createElement('canvas');
    let renderer;
    try { renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true }); }
    catch { showError(t.modelNoWebGL); return; }
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', t.modelViewer);
    stage.prepend(canvas);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = .92;

    const scene = new Scene();
    const environment = new RoomEnvironment();
    const pmrem = new PMREMGenerator(renderer);
    const lighting = pmrem.fromScene(environment, .04);
    environment.dispose();
    pmrem.dispose();
    scene.environment = lighting.texture;
    scene.environmentIntensity = .48;
    const sky = new HemisphereLight(0xe4efff, 0x414653, .8);
    const key = new DirectionalLight(0xfff0df, 2.2);
    key.position.set(-2, 3, 1);
    const rim = new DirectionalLight(0xaccdff, .55);
    rim.position.set(-1, .6, -1.5);

    const sphere = bounds.getBoundingSphere(new Sphere());
    const modelRadius = Math.max(sphere.radius, 1e-8);
    const gridSize = 10 ** Math.floor(Math.log10(modelRadius)) * 10;
    const grid = new GridHelper(gridSize, 20, 0x57707e, 0x39464d);
    grid.position.set(sphere.center.x, bounds.min.y - modelRadius * .002, sphere.center.z);
    scene.add(sky, key, rim, grid, model);
    const { materials, geometries } = modelDetails(model, bounds);

    const camera = new PerspectiveCamera(38, 1, modelRadius / 1000, modelRadius * 100);
    const controls = new OrbitControls(camera, canvas);
    controls.minDistance = modelRadius / 100;
    controls.maxDistance = modelRadius * 50;
    controls.listenToKeyEvents(canvas);

    let frame = 0;
    let previous;
    let playing = false;
    const mixer = animations.length ? new AnimationMixer(model) : null;
    const queueRender = () => {
        if (!frame) frame = requestAnimationFrame(render);
    };
    function render(time) {
        frame = 0;
        if (playing) {
            mixer.update(previous === undefined ? 0 : Math.min(.1, (time - previous) / 1000));
            previous = time;
        }
        renderer.render(scene, camera);
        if (playing) queueRender();
    }
    function measure() {
        const width = Math.max(1, stage.clientWidth);
        const height = Math.max(1, stage.clientHeight);
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        queueRender();
    }
    function focus(target) {
        const box = target === model ? bounds : new Box3().setFromObject(target);
        if (box.isEmpty()) return;
        const area = box.getBoundingSphere(new Sphere());
        const vertical = camera.fov * Math.PI / 360;
        const limitingAngle = Math.min(vertical, Math.atan(Math.tan(vertical) * camera.aspect));
        const distance = Math.max(area.radius, modelRadius / 1000) * 1.12 / Math.sin(limitingAngle);
        const direction = new Vector3(1, .57, 1.25).normalize();
        controls.target.copy(area.center);
        controls.maxDistance = Math.max(modelRadius * 50, distance);
        camera.far = Math.max(modelRadius * 100, distance * 10);
        camera.updateProjectionMatrix();
        camera.position.copy(area.center).addScaledVector(direction, distance);
        controls.update();
        queueRender();
    }
    controls.addEventListener('change', queueRender);
    canvas.addEventListener('dblclick', () => focus(model));
    get('model-fit').onclick = () => focus(model);
    const gridButton = get('model-grid');
    gridButton.onclick = () => {
        grid.visible = !grid.visible;
        gridButton.setAttribute('aria-pressed', String(grid.visible));
        queueRender();
    };
    const wire = get('model-wire');
    const initialWireframe = new Map([...materials].filter(material => 'wireframe' in material)
        .map(material => [material, material.wireframe]));
    wire.disabled = !initialWireframe.size;
    wire.onclick = () => {
        const value = wire.getAttribute('aria-pressed') !== 'true';
        wire.setAttribute('aria-pressed', String(value));
        for (const [material, initial] of initialWireframe) material.wireframe = value || initial;
        queueRender();
    };

    if (mixer) {
        const select = get('animation-list');
        const play = get('animation-play');
        for (const [index, clip] of animations.entries()) select.add(new Option(clip.name || t.modelAnimation, index));
        let action = mixer.clipAction(animations[0]).play();
        select.onchange = () => {
            action.stop();
            action = mixer.clipAction(animations[Number(select.value)]).reset().play();
            mixer.update(0);
            queueRender();
        };
        play.onclick = () => {
            playing = !playing;
            previous = undefined;
            const label = playing ? t.modelPause : t.modelPlay;
            play.setAttribute('aria-pressed', String(playing));
            play.setAttribute('aria-label', label);
            play.title = label;
            play.firstElementChild.textContent = playing ? 'Ⅱ' : '▶';
            queueRender();
        };
        get('animation-tools').hidden = false;
    }

    sceneOutline(model, focus);
    measure();
    focus(model);
    const resize = new ResizeObserver(measure);
    resize.observe(stage);
    status.hidden = true;
    document.querySelector('.model-actions').hidden = false;
    get('model-footer').hidden = false;
    return {
        dispose() {
            cancelAnimationFrame(frame);
            resize.disconnect();
            controls.dispose();
            mixer?.stopAllAction();
            grid.dispose();
            lighting.dispose();
            const textures = new Set();
            for (const material of materials) {
                for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
                material.dispose();
            }
            for (const texture of textures) texture.dispose();
            for (const geometry of geometries) geometry.dispose();
            renderer.dispose();
        }
    };
}

window.addEventListener('message', async ({ data }) => {
    if (data.type !== 'initialize') return;
    try {
        const { model, animations } = await loadModel(data, {
            signal: request.signal,
            progress(event) {
                if (!event.lengthComputable) return;
                progress.hidden = false;
                progress.max = event.total;
                progress.value = event.loaded;
            },
            building() {
                get('model-status-text').textContent = t.modelBuilding;
                progress.hidden = true;
            },
            missing() {
                const warning = get('model-warning');
                warning.textContent = t.modelMissingAssets;
                warning.hidden = false;
            }
        });
        if (!request.signal.aborted) viewer = showModel(model, animations);
    } catch (error) {
        if (!request.signal.aborted) {
            showError(t.modelLoadFailed, error.message);
            console.error(error);
        }
    }
});

window.addEventListener('pagehide', () => {
    request.abort();
    viewer?.dispose();
});
followTheme();
vscode.postMessage({ type: 'ready' });
