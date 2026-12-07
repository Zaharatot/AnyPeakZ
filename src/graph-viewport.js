import { t } from './ui.js';

export function graphViewport(stage, { draw, moveNode, openNode }) {
    let x = 0;
    let y = 0;
    let zoom = 1;
    let drag;
    let frame;

    const bounds = () => ({ x, y, zoom, width: stage.clientWidth, height: stage.clientHeight });
    const refresh = () => {
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = undefined;
            if (!stage.clientWidth || !stage.clientHeight) return;
            stage.style.backgroundPosition = `${x}px ${y}px`;
            draw(bounds());
        });
    };
    const resize = new ResizeObserver(refresh);
    resize.observe(stage);

    function setZoom(value, point) {
        const next = Math.max(.25, Math.min(4, Math.round(value * 100) / 100));
        if (next === zoom) return;
        const rect = stage.getBoundingClientRect();
        const cx = point ? point.clientX - rect.left : rect.width / 2;
        const cy = point ? point.clientY - rect.top : rect.height / 2;
        x = cx - (cx - x) * next / zoom;
        y = cy - (cy - y) * next / zoom;
        zoom = next;
        stage.dispatchEvent(new Event('graphzoom'));
        refresh();
    }

    function pan(dx, dy) {
        x += dx;
        y += dy;
        refresh();
        stage.dispatchEvent(new Event('graphpan'));
    }

    stage.addEventListener('wheel', event => {
        event.preventDefault();
        if (event.ctrlKey || event.metaKey) setZoom(zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15), event);
        else {
            const step = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
            const horizontal = event.shiftKey && !event.deltaX;
            pan(-(horizontal ? event.deltaY : event.deltaX) * step, (horizontal ? 0 : -event.deltaY) * step);
        }
    }, { passive: false });

    stage.addEventListener('pointerdown', event => {
        if (drag || (event.button !== 0 && event.button !== 1)) return;
        const node = event.button === 0 ? event.target.closest('[data-graph-node]') : null;
        const control = event.target.closest('button, input, select, textarea, a');
        if (event.button === 0 && control && control !== node) return;
        drag = { pointer: event.pointerId, node: node?.dataset.graphNode, x: event.clientX, y: event.clientY, moved: false };
        stage.setPointerCapture(event.pointerId);
        event.preventDefault();
    });
    stage.addEventListener('pointermove', event => {
        if (!drag || drag.pointer !== event.pointerId) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        drag.moved = true;
        drag.x = event.clientX;
        drag.y = event.clientY;
        stage.classList.add('graph-dragging');
        if (drag.node !== undefined) {
            moveNode(drag.node, dx / zoom, dy / zoom);
            refresh();
        } else pan(dx, dy);
    });
    function endDrag(event) {
        if (!drag || drag.pointer !== event.pointerId) return;
        const { node, moved } = drag;
        drag = undefined;
        stage.classList.remove('graph-dragging');
        if (event.type === 'pointerup' && node !== undefined && !moved) openNode?.(node);
    }
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(event, endDrag);

    return { bounds, refresh, setZoom, get zoom() { return zoom; },
        center(left, top) {
            x = stage.clientWidth / 2 - left * zoom;
            y = stage.clientHeight / 2 - top * zoom;
            refresh();
        },
        destroy() { resize.disconnect(); cancelAnimationFrame(frame); }
    };
}

export function graphCanvas(canvas, { x, y, zoom, width, height }) {
    const context = canvas.getContext('2d');
    if (!context) return null;
    const scale = Math.min(devicePixelRatio || 1, 2);
    const w = Math.ceil(width * scale);
    const h = Math.ceil(height * scale);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    context.resetTransform();
    context.clearRect(0, 0, w, h);
    context.setTransform(scale * zoom, 0, 0, scale * zoom, scale * x, scale * y);
    return context;
}

export function graphZoomControls(graph) {
    const group = document.createElement('div');
    group.className = 'tool-group graph-zoom';
    for (const [label, caption, factor] of [[t.zoomOut, '−', 1 / 1.2], [t.resetZoom, '100%', 0], [t.zoomIn, '+', 1.2]]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'toolbar-icon-button';
        button.title = label;
        button.setAttribute('aria-label', label);
        button.textContent = caption;
        button.addEventListener('click', () => graph()?.setZoom(factor ? graph().zoom * factor : 1));
        group.append(button);
    }
    const update = () => { group.children[1].textContent = Math.round((graph()?.zoom ?? 1) * 100) + '%'; };
    return { group, update };
}
