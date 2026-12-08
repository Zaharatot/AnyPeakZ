import { FileLoader, LoadingManager, Mesh, MeshStandardMaterial, Points, PointsMaterial } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { USDLoader } from 'three/addons/loaders/USDLoader.js';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { t } from './ui.js';

const decoder = new TextDecoder();

function restrictResources(manager, file) {
    const roots = [file.folder, file.root, file.decoder].filter(Boolean).map(url => new URL(url));
    manager.setURLModifier(reference => {
        const url = new URL(reference, file.folder);
        if (url.protocol === 'data:' || url.protocol === 'blob:') return url.href;
        if (roots.some(root => root.origin === url.origin && url.pathname.startsWith(root.pathname))) return url.href;
        throw new Error(t.modelExternalAsset);
    });
}

function displayGeometry(geometry, points = false) {
    const vertexColors = geometry.hasAttribute('color');
    const color = vertexColors ? 0xffffff : 0x96aab9;
    if (points) return new Points(geometry, new PointsMaterial({ color, vertexColors, size: 2, sizeAttenuation: false }));
    if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
    return new Mesh(geometry, new MeshStandardMaterial({ color, vertexColors, roughness: .75 }));
}

async function loadObj(buffer, file, manager, missing) {
    const model = new OBJLoader(manager).parse(decoder.decode(buffer));
    const libraries = (await Promise.all(model.materialLibraries.map(async path => {
        try {
            return await new MTLLoader(manager).loadAsync(new URL(path, file.folder).href);
        } catch {
            missing();
            return null;
        }
    }))).filter(Boolean);
    if (!libraries.length) return model;
    const replaced = new Set();
    model.traverse(object => {
        if (!object.isMesh) return;
        const replace = material => {
            const library = libraries.find(item => Object.hasOwn(item.materialsInfo, material.name));
            if (!library) return material;
            let match;
            try { match = library.create(material.name); } catch { missing(); return material; }
            match.vertexColors = material.vertexColors;
            match.flatShading = material.flatShading;
            replaced.add(material);
            return match;
        };
        object.material = Array.isArray(object.material) ? object.material.map(replace) : replace(object.material);
    });
    for (const material of replaced) material.dispose();
    return model;
}

export async function loadModel(file, { signal, progress, building, missing }) {
    const manager = new LoadingManager(undefined, undefined, missing);
    restrictResources(manager, file);
    signal.addEventListener('abort', () => manager.abort(), { once: true });
    const buffer = await new FileLoader(manager).setResponseType('arraybuffer').loadAsync(file.url, progress);
    building();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    signal.throwIfAborted();
    const draco = new DRACOLoader(manager).setDecoderPath({
        js: file.decoder + 'draco_wasm_wrapper.js',
        wasm: file.decoder + 'draco_decoder.wasm'
    }).setWorkerLimit(2);
    try {
        let model;
        switch (file.format) {
            case 'glb':
            case 'gltf': {
                const asset = await new GLTFLoader(manager).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder)
                    .parseAsync(buffer, file.folder);
                return { model: asset.scene ?? asset.scenes[0], animations: asset.animations };
            }
            case 'drc': {
                const geometry = await new Promise((resolve, reject) => draco.parse(buffer, resolve, reject));
                model = displayGeometry(geometry, !geometry.index);
                break;
            }
            case 'obj':
                model = await loadObj(buffer, file, manager, missing);
                break;
            case 'stl':
                model = displayGeometry(new STLLoader(manager).parse(buffer));
                model.rotation.x = -Math.PI / 2;
                break;
            case 'ply': {
                const geometry = new PLYLoader(manager).parse(buffer);
                const header = decoder.decode(buffer.slice(0, 65536)).split('end_header', 1)[0];
                model = displayGeometry(geometry, /^element face\s+0\s*$/m.test(header) || !/^element face\s/m.test(header));
                break;
            }
            case 'fbx':
                model = new FBXLoader(manager).parse(buffer, file.folder);
                break;
            case '3mf':
                model = new ThreeMFLoader(manager).parse(buffer);
                model.rotation.x = -Math.PI / 2;
                break;
            case 'usd': case 'usda': case 'usdc': case 'usdz':
                model = new USDLoader(manager).parse(buffer, file.folder, undefined, missing);
                break;
            default:
                throw new Error(file.format);
        }
        return { model, animations: model.animations };
    } finally {
        draco.dispose();
    }
}
