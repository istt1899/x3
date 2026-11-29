// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const data = require('./atlas-geo-data.js');
const ink = {
    bg: '#191613', panel: '#211c18', tile: '#392b22', line: '#584538',
    text: '#f4f6f5', dim: '#d3c2b2', focus: '#ffca93', map: '#1d1b19', river: '#485e6e'
};
const levels = [1, 1.6, 2.6, 4.2, 6.8, 11, 18];
const box = {left: 24, top: 79, right: 1000, bottom: 425};
const shortBox = {left: 24, top: 54, right: 1010, bottom: 226};
const pageSize = 3;
const lastPage = Math.ceil(data.cameras.length / pageSize) - 1;
const east = 111320 * Math.cos(data.origin[0] * Math.PI / 180);
const roadWidths = [5, 1, 2, 3];
const roadColors = [ink.river, '#413830', ink.line, '#9d8776'];
const attribution = data.attribution + ' · ' + data.license + ' · ' + data.copyrightUrl;
const snapshot = 'Калуга · снимок камер ' + data.cameraDate.slice(0, 10).split('-').reverse().join('.');

function project(point) {
    return [(point.lon - data.origin[1]) * east, (point.lat - data.origin[0]) * 111320];
}
function validPosition(point) {
    return point && Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 &&
        Number.isFinite(point.lon) && Math.abs(point.lon) <= 180;
}
const records = data.cameras.map(point => Object.assign({}, point, {xy: project(point)}));
const bounds = records.reduce((span, record) => ({
    xmin: Math.min(span.xmin, record.xy[0]), xmax: Math.max(span.xmax, record.xy[0]),
    ymin: Math.min(span.ymin, record.xy[1]), ymax: Math.max(span.ymax, record.xy[1])
}), {xmin: Infinity, xmax: -Infinity, ymin: Infinity, ymax: -Infinity});
const overview = [(bounds.xmin + bounds.xmax) / 2, (bounds.ymin + bounds.ymax) / 2];

function viewport(state, area, compact) {
    const base = Math.min((area.right - area.left - 148) / Math.max(500, bounds.xmax - bounds.xmin),
        (area.bottom - area.top - (compact ? 28 : 100)) / Math.max(230, bounds.ymax - bounds.ymin));
    const scale = base * levels[state.zoom];
    const centerX = (area.left + area.right) / 2;
    const centerY = (area.top + area.bottom) / 2;
    const point = xy => [centerX + (xy[0] - state.center[0]) * scale,
        centerY - (xy[1] - state.center[1]) * scale];
    return {area, scale, point};
}

function inside(area, x, y, inset) {
    return x >= area.left + inset && x <= area.right - inset &&
        y >= area.top + inset && y <= area.bottom - inset;
}

// Clip each line to the map rectangle before passing it to either renderer.
function segment(area, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const edges = [[-dx, a[0] - area.left], [dx, area.right - a[0]],
        [-dy, a[1] - area.top], [dy, area.bottom - a[1]]];
    let enter = 0, leave = 1;
    for (const [p, q] of edges) {
        if (!p) {
            if (q < 0) return null;
        } else if (p < 0) {
            enter = Math.max(enter, q / p);
        } else {
            leave = Math.min(leave, q / p);
        }
        if (leave <= enter) return null;
    }
    return [a[0] + enter * dx, a[1] + enter * dy, a[0] + leave * dx, a[1] + leave * dy];
}
function roadLayers(viewport, zoom) {
    const layers = [[], [], [], []];
    for (const [band, points] of data.ways) {
        if (zoom === 0 && band === 1) continue;
        let previous;
        for (const [x, y] of points) {
            const next = viewport.point([x * east / 100000, y * 1.1132]);
            const clipped = previous && segment(viewport.area, previous, next);
            if (clipped) layers[band].push(clipped);
            previous = next;
        }
    }
    return layers;
}

function markerPositions(viewport) {
    const pins = [];
    const area = viewport.area;
    records.forEach((record, index) => {
        const [gx, gy] = viewport.point(record.xy);
        if (!inside(area, gx, gy, 0)) return;
        for (let slot = 0; slot <= 60; slot++) {
            const ring = Math.ceil(slot / 12), angle = (slot - 1) * Math.PI / 6;
            const x = gx + 49 * ring * Math.cos(angle), y = gy + 46 * ring * Math.sin(angle);
            if (x < area.left + 190 && y > area.bottom - 60) continue;
            if (x > area.right - 124 && y < area.top + 54) continue;
            if (!inside(area, x, y, 24)) continue;
            if (pins.some(pin => Math.abs(pin.x - x) < 49 && Math.abs(pin.y - y) < 46)) continue;
            pins.push({index, x, y, gx, gy});
            break;
        }
    });
    return pins;
}
function cameraNumber(index) {
    return String(index + 1).padStart(2, '0');
}
function cameraName(index) {
    return 'Камера ' + cameraNumber(index);
}
function limitText(record, placeholder) {
    return Number.isFinite(record.limit) && record.limit > 0 ? record.limit + ' км/ч' : placeholder;
}
function coordinates(record) {
    return record.lat.toFixed(5) + '°, ' + record.lon.toFixed(5) + '°';
}
function distanceText(distance) {
    return distance < 1000 ? Math.round(distance) + ' м' :
        String(Math.round(distance / 100) / 10).replace('.', ',') + ' км';
}
function text(canvas, value, x, y, size, color, bold, align, maxWidth) {
    const opts = {font: bold ? 'bold' : 'label', align: align || 'left', literal: true};
    const label = String(value);
    const width = maxWidth ? canvas.textWidth(label, size, opts) : 0;
    const fit = width > maxWidth ? Math.floor(size * maxWidth / width) : size;
    canvas.text(label, x, y, fit, color || ink.dim, opts);
}
function symbol(canvas, shape, x, y, radius, color) {
    if (shape === '+' || shape === '−') {
        canvas.line(x - radius, y, x + radius, y, 3, color);
        if (shape === '+') canvas.line(x, y - radius, x, y + radius, 3, color);
        return;
    }
    const [dx, dy] = {'←': [-1, 0], '↑': [0, -1], '↓': [0, 1], '→': [1, 0]}[shape];
    const tipX = x + dx * radius, tipY = y + dy * radius;
    canvas.line(x - dx * radius, y - dy * radius, tipX, tipY, 3, color);
    for (const side of [-1, 1]) {
        canvas.line(tipX, tipY, tipX - radius * .65 * (dx + dy * side),
            tipY - radius * .65 * (dy - dx * side), 3, color);
    }
}
function button(command, label, x, y, w, h, enabled) {
    return {command, label, x, y, w, h, enabled: enabled !== false};
}
function mapBackground(canvas, map, layers, fixXY, compact) {
    const area = map.area;
    canvas.fillRect(area.left, area.top, area.right - area.left, area.bottom - area.top, ink.map);
    for (const band of [0, 1, 2, 3]) {
        for (const line of layers[band]) {
            canvas.line(line[0], line[1], line[2], line[3], roadWidths[band], roadColors[band]);
        }
    }

    if (fixXY) {
        const [px, py] = map.point(fixXY);
        if (inside(area, px, py, 13)) {
            canvas.circle(px, py, 11, ink.bg);
            canvas.circle(px, py, 7, '#72bcff');
        }
    }
    const maxMetres = 100 / map.scale;
    const unit = 10 ** Math.floor(Math.log10(maxMetres));
    const factor = maxMetres / unit;
    const metres = (factor >= 5 ? 5 : factor >= 2 ? 2 : 1) * unit;
    const length = Math.round(metres * map.scale);
    const x = area.left + 18, y = area.bottom - 12;
    canvas.roundRect(x - 9, y - (compact ? 20 : 26), Math.max(106, length + 23), compact ? 30 : 34, 5, ink.bg);
    canvas.line(x, y, x + length, y, 2, ink.text);
    canvas.line(x, y - 4, x, y + 2, 2, ink.text);
    canvas.line(x + length, y - 4, x + length, y + 2, 2, ink.text);
    text(canvas, distanceText(metres), x, y - 9, compact ? 15 : 17, ink.text);

    canvas.roundRect(area.right - 107, area.top + 6, 100, 32, 6, ink.bg);
    text(canvas, 'Север', area.right - 42, area.top + 28, 18, ink.dim, false, 'right');
    symbol(canvas, '↑', area.right - 25, area.top + 22, 7, ink.dim);

}
function drawPins(canvas, pins, selected, focus) {
    for (const pin of pins) {
        if (Math.hypot(pin.x - pin.gx, pin.y - pin.gy) > 2) {
            canvas.line(pin.gx, pin.gy, pin.x, pin.y, 2, ink.dim);
            canvas.circle(pin.gx, pin.gy, 3, ink.focus);
        }
    }
    for (const pin of pins) {
        const current = pin.index === selected;
        if (pin.button.command === focus) {
            canvas.strokeRoundRect(pin.button.x, pin.button.y, pin.button.w, pin.button.h, 10, 3, ink.text);
        }
        canvas.circle(pin.x, pin.y, 19, ink.bg);
        canvas.circle(pin.x, pin.y, 16, current ? ink.focus : ink.tile);
        if (!current) canvas.arc(pin.x, pin.y, 16, 18, 0, 360, ink.focus);
        text(canvas, pin.index + 1, pin.x, pin.y + 7, 21, current ? ink.bg : ink.text, true, 'center');
    }
}
function drawControl(canvas, target, caption, focus) {
    const selected = target.command === focus && target.enabled;
    canvas.roundRect(target.x, target.y, target.w, target.h, 7, selected ? ink.focus : ink.panel);
    canvas.strokeRoundRect(target.x, target.y, target.w, target.h, 7, selected ? 3 : 1, selected ? ink.focus : ink.line);
    const color = selected ? ink.bg : target.enabled ? ink.text : '#8f7d6d';
    const cx = target.x + target.w / 2, cy = target.y + target.h / 2;
    if (caption.length === 1) symbol(canvas, caption, cx, cy, 10, color);
    else text(canvas, caption, cx, cy + 8, 24, color, true, 'center', target.w - 20);
}

function createMap() {
    const state = {zoom: 0, list: 0, selected: -1, center: overview.slice()};
    const cache = {};
    function layersFor(map, view, mode) {
        const key = [view.zoom, view.center[0], view.center[1]].join(':');
        if (!cache[mode] || cache[mode].key !== key) cache[mode] = {key, layers: roadLayers(map, view.zoom)};
        return cache[mode].layers;
    }
    function command(value) {
        if (typeof value !== 'string') return false;
        const match = /^geo:(pin|item):(0|[1-9][0-9]*)$/.exec(value);
        if (match) {
            const index = Number(match[2]);
            if (!records[index]) return false;
            state.selected = index;
            state.center = records[index].xy.slice();
            state.list = Math.floor(index / pageSize);
            return true;
        }
        if (!value.startsWith('geo:')) return false;
        const metres = 110 / viewport(state, box, false).scale;
        switch (value) {
        case 'geo:zoom-in': state.zoom = Math.min(levels.length - 1, state.zoom + 1); break;
        case 'geo:zoom-out': state.zoom = Math.max(0, state.zoom - 1); break;
        case 'geo:west': state.center[0] = Math.max(-3200, state.center[0] - metres); break;
        case 'geo:east': state.center[0] = Math.min(3200, state.center[0] + metres); break;
        case 'geo:north': state.center[1] = Math.min(2600, state.center[1] + metres); break;
        case 'geo:south': state.center[1] = Math.max(-2600, state.center[1] - metres); break;
        case 'geo:list-next': state.list = Math.min(lastPage, state.list + 1); break;
        case 'geo:list-prev': state.list = Math.max(0, state.list - 1); break;
        case 'geo:overview':
            state.center = overview.slice();
            state.zoom = 0;
            state.list = 0;
            state.selected = -1;
            break;
        default: return false;
        }
        return true;
    }
    function model(fix) {
        const view = Object.assign({}, state, {center: state.center.slice()});
        const selected = records[view.selected];
        const map = viewport(view, box, false);
        const shortMap = viewport(view, shortBox, true);
        const fixXY = validPosition(fix) ? project(fix).map(value => Math.round(value / 10) * 10) : null;
        const near = selected && fixXY ? distanceText(Math.hypot(selected.xy[0] - fixXY[0], selected.xy[1] - fixXY[1])) : '';
        const lead = selected ? [cameraName(view.selected), selected.typeLabel, limitText(selected, 'Лимит не указан'),
            coordinates(selected)].join(' · ') : snapshot + ' · ' + records.length + ' камер';

        const from = view.list * pageSize;
        const rows = records.slice(from, from + pageSize).map((record, offset) => {
            const index = from + offset;
            const target = button('geo:item:' + index, cameraName(index) + ' · ' + record.typeLabel,
                1032, 275 + offset * 50, 538, 46);
            target.value = limitText(record, '');
            return {index, record, target};
        });
        const controls = [
            [button('geo:list-prev', 'Предыдущая страница камер', 1032, 447, 92, 52, view.list > 0), '←'],
            [button('geo:list-next', 'Следующая страница камер', 1478, 447, 92, 52, view.list < lastPage), '→'],
            [button('geo:zoom-in', 'Приблизить карту', 24, 447, 75, 52, view.zoom < levels.length - 1), '+'],
            [button('geo:zoom-out', 'Отдалить карту', 106, 447, 75, 52, view.zoom > 0), '−'],
            [button('geo:overview', 'Показать все камеры', 518, 447, 320, 52), 'Показать все камеры'],
            [button('atlasBack', 'Назад', 1408, 13, 162, 48), 'Назад'],
            [button('geo:west', 'Сдвинуть карту на запад', 193, 447, 72, 52), '←'],
            [button('geo:north', 'Сдвинуть карту на север', 272, 447, 72, 52), '↑'],
            [button('geo:south', 'Сдвинуть карту на юг', 351, 447, 72, 52), '↓'],
            [button('geo:east', 'Сдвинуть карту на восток', 430, 447, 72, 52), '→']
        ];
        const pins = markerPositions(map);
        for (const pin of pins) {
            pin.button = button('geo:pin:' + pin.index, cameraName(pin.index) + ' на карте', pin.x - 23, pin.y - 22, 46, 44);
        }

        function draw(canvas, focus) {
            canvas.fillRect(0, 0, 1600, 520, ink.bg);
            text(canvas, 'Камеры на карте', 26, 47, 38, ink.text, true);
            text(canvas, snapshot, 465, 33, 24, ink.dim, false, 'left', 900);
            text(canvas, attribution, 465, 59, 21, ink.dim, false, 'left', 900);
            mapBackground(canvas, map, layersFor(map, view, 'full'), fixXY, false);
            drawPins(canvas, pins, view.selected, focus);
            canvas.line(1016, 79, 1016, 499, 2, ink.line);
            if (selected) {
                text(canvas, cameraName(view.selected), 1032, 114, 34, ink.text, true);
                text(canvas, selected.typeLabel + ' · ' + limitText(selected, 'Лимит не указан'),
                    1032, 153, 25, ink.focus, false, 'left', 538);
                text(canvas, coordinates(selected), 1032, 184, 22, ink.text);
                text(canvas, near ? 'По прямой от автомобиля · ' + near : 'Расстояние от автомобиля недоступно',
                    1032, 212, 21, ink.dim, false, 'left', 538);
            } else {
                text(canvas, 'Камеры в Калуге', 1032, 114, 34, ink.text, true);
                text(canvas, 'Выберите метку или строку списка', 1032, 155, 24, ink.dim, false, 'left', 538);
                text(canvas, 'Метки пронумерованы по списку.', 1032, 190, 22);
            }
            canvas.line(1032, 231, 1570, 231, 1, ink.line);
            text(canvas, 'Каталог камер', 1032, 260, 24, ink.text, true);
            text(canvas, records.length, 1566, 260, 23, ink.focus, true, 'right');
            for (const row of rows) {
                const b = row.target;
                const current = row.index === view.selected;
                canvas.roundRect(b.x, b.y, b.w, b.h, 6, current ? ink.tile : ink.panel);
                if (current) canvas.fillRect(b.x + 4, b.y + 7, 4, b.h - 14, ink.focus);
                if (focus === b.command) canvas.strokeRoundRect(b.x + 1, b.y + 1, b.w - 2, b.h - 2, 6, 3, ink.focus);
                text(canvas, cameraNumber(row.index), b.x + 18, b.y + 32, 22, ink.focus, true);
                text(canvas, coordinates(row.record), b.x + 67, b.y + 32, 23, ink.text, false, 'left', 320);
                text(canvas, limitText(row.record, '—'), b.x + b.w - 14, b.y + 31, 22, ink.dim, false, 'right');
            }
            text(canvas, (view.list + 1) + ' / ' + (lastPage + 1), 1300, 482, 24, ink.dim, false, 'center');
            for (const item of controls) drawControl(canvas, item[0], item[1], focus);
        }
        function drawSummary(canvas) {
            canvas.fillRect(0, 0, 1600, 240, ink.bg);
            text(canvas, 'Камеры на карте', 26, 40, 33, ink.text, true);
            text(canvas, snapshot + ' · ' + attribution, 1568, 38, 22, ink.dim, false, 'right', 1170);
            mapBackground(canvas, shortMap, layersFor(shortMap, view, 'short'), null, true);
            for (const [index, record] of records.entries()) {
                const [x, y] = shortMap.point(record.xy);
                if (inside(shortBox, x, y, 12)) canvas.circle(x, y, index === view.selected ? 9 : 5,
                    index === view.selected ? ink.text : ink.focus);
            }
            text(canvas, selected ? cameraName(view.selected) : 'Каталог камер', 1040, 88, 34, ink.text, true);
            text(canvas, selected ? selected.typeLabel + ' · ' + limitText(selected, 'Лимит не указан') :
                records.length + ' камер · страница ' + (view.list + 1) + ' из ' + (lastPage + 1),
                1040, 128, 24, ink.focus, false, 'left', 530);
            text(canvas, selected ? coordinates(selected) : 'Выберите камеру в списке',
                1040, 170, 25, ink.dim);
        }

        // The first nine controls also fit the native RHMI fallback slots.
        const buttons = rows.map(row => row.target).concat(controls.map(item => item[0]), pins.map(pin => pin.button));
        return Object.assign(view, {title: 'Камеры на карте', lead, buttons, draw, drawSummary,
            fix: fixXY});
    }

    return {model, command};
}

module.exports = {createMap};
