// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const scene = require('./atlas-camera-scene.js');
const railWidth = 268;
const colors = {
    bg: '#191613', panel: '#211c18', tile: '#392b22', line: '#584538',
    text: '#f4f6f5', dim: '#d3c2b2', ink: '#ffca93'
};
const sections = [
    ['trip', 'Главная'], ['geo', 'Камеры на карте'], ['cameraDetail', 'Камера'],
    ['main', 'Карты телефона'], ['regions', 'Базы и регионы'], ['diagnostics', 'Диагностика'],
    ['cameras', 'Настройки'], ['about', 'Справка']
];
const subSection = {
    logs: 'main', database: 'regions', diagnosticPhoto: 'diagnostics', alerts: 'cameras',
    types: 'cameras', calibration: 'cameras', position: 'cameras', overspeed: 'cameras', atlasMenu: 'trip'
};
function section(page) { return subSection[page] || page; }
function button(command, label, x, y, w, h) { return {command, label, x, y, w, h, enabled: true}; }
function railTargets(page) {
    const active = section(page);
    return sections.map(([destination, label], i) => Object.assign(
        button('atlasNav:' + destination, label, 16, 87 + i * 52, 238, 47),
        {kind: 'section', destination, selected: active === destination}
    ));
}

const cameraButton = button('tripCamera', 'Открыть камеру', railWidth + 680, 135, 588, 58);
const mapButton = button('tripMaps', 'Проверить вывод карты', railWidth + 680, 247, 588, 54);
const regionsButton = button('tripDatabase', 'Открыть базы', railWidth + 680, 359, 588, 54);
const editButton = button(scene.open, 'Настроить размер', railWidth + 44, 407, 484, 54);
const exitButton = button('atlasExit', 'Выход', 1412, 12, 145, 45);
const instruments=button('quickMap','Тест на приборах',railWidth+44,248,528,62);
const projection=button('quickHud','Тест на HUD',railWidth+44,322,528,62);
function menuTargets() {
    return [cameraButton,mapButton,regionsButton,editButton,exitButton].concat(railTargets('trip'));
}
function nativeMenuTargets(view) {
    // These controls belong to the BMW fallback list only. The graphical
    // menu has its original hero and opens calibration through Settings.
    const tests=[projection,instruments].map(test=>Object.assign({},test,{enabled:!view.active}));
    return [cameraButton].concat(tests,[mapButton,regionsButton,editButton,exitButton],railTargets('trip'));
}

function model(state, version, centralScale, phoneStatus, regionStatus, parking) {
    const ride = scene.model(state, version, centralScale);
    const s=state||{}, motion=s.gpsMotion||{}, test=(s.actions||{}).displayTest||{};
    const onRoad=ride.speed>1 || motion.state==='moving' || test.code==='MOVING' ||
        !!parking;
    return Object.assign(ride, {
        onRoad,
        check: onRoad ? ride.text.tripCameraStatus : require('./atlas-diagnostics.js').readiness(state,parking),
        phoneStatus: phoneStatus || 'Ожидание данных о подключении',
        regionStatus: regionStatus || ride.region || 'Ожидание данных базы'
    });
}
function entryModel() { return model(null); }

function label(c, value, x, y, size, color, bold, maxWidth) {
    scene.text(c, value, x, y, size, maxWidth || 600, color, bold);
}
function drawRail(c, page, focus) {
    const p = colors;
    c.fillRect(0, 0, railWidth, 520, p.panel);
    c.line(railWidth - 1, 0, railWidth - 1, 520, 2, p.line);
    c.arc(43, 46, 17, 20, 0, 360, p.ink);
    c.circle(43, 46, 5, p.ink);
    label(c, 'Маяк', 79, 55, 30, p.text, true);
    for (const b of railTargets(page)) {
        const focused = focus === b.command;
        if (b.selected || focused) c.roundRect(b.x, b.y, b.w, b.h, 7, focused ? p.ink : p.tile);
        if (b.selected) c.fillRect(b.x + 4, b.y + 8, 3, b.h - 16, focused ? p.bg : p.ink);
        label(c, b.label, b.x + 17, b.y + 34, 23, focused ? p.bg : p.text, b.selected || focused, b.w - 30);
    }
}
function drawButton(c, b, focus, primary) {
    const p = colors, selected = b.command === focus, fg = primary ? p.bg : p.text;
    c.roundRect(b.x, b.y, b.w, b.h, 12, primary ? p.ink : selected ? p.tile : p.panel);
    c.strokeRoundRect(b.x, b.y, b.w, b.h, 12, selected ? 3 : 1, selected || primary ? p.ink : p.line);
    if (primary && selected) c.strokeRoundRect(b.x + 5, b.y + 4, b.w - 10, b.h - 8, 8, 2, p.bg);
    const y = b.y + b.h / 2;
    label(c, b.label, b.x + 20, y + 8, 23, fg, primary || selected, b.w - 56);
    c.polyline([[b.x + b.w - 28, y - 7], [b.x + b.w - 21, y], [b.x + b.w - 28, y + 7]], 2, fg);
}
function drawHome(c, v, focus) {
    const p = colors, x = railWidth;
    c.fillRect(0, 0, 1600, 520, p.bg);
    c.line(x + 33, 68, 1565, 68, 1, p.line);
    label(c, 'Поездка', x + 44, 49, 37, p.text, true);
    if (v.active) scene.hero(c, v, x + 23, 91, 603, 296);
    else {
        c.hero(x, 69, 651, 451);
        label(c, 'Камеры', x + 44, 150, 46, p.text, true, 560);
        label(c, scene.phases[v.phase] || 'Поездка', x + 44, 258, 44, p.ink, true, 565);
    }
    drawButton(c, editButton, focus);

    const statuses = [
        ['Камеры', v.text.tripCameraStatus, cameraButton],
        ['Карта телефона', v.phoneStatus, mapButton],
        ['База камер', v.regionStatus, regionsButton]
    ];
    statuses.forEach(([title, status, action], i) => {
        const y = 74 + i * 112;
        label(c, title, x + 681, y + 34, 20, p.dim);
        label(c, status, x + 681, y + 58, 24, p.text, false, 585);
        drawButton(c, action, focus, i === 0);
        if (i < 2) c.line(x + 681, y + 122, x + 1268, y + 122, 1, p.line);
    });
    const output = v.outputs.split(' • ');
    label(c, output[1], x + 681, 467, 21, p.dim);
    label(c, output[0], x + 681, 498, 21, p.dim);
    drawRail(c, 'trip', focus);
    drawButton(c, exitButton, focus);
}

function drawSummary(c, v, title) {
    const p = colors;
    c.fillRect(0, 0, 1600, 240, p.panel);
    if (!v) return;
    label(c, title || scene.phases[v.phase] || 'Поездка', 28, 54, 40, p.text, true, 490);
    label(c, v.active ? v.typeLabel : v.street || v.region || 'Маяк', 28, 103, 26, p.dim, v.active, 490);
    if (v.active) scene.drawDirection(c, v, 28, 151, 482, 23);
    else label(c, v.check || v.text.tripCameraStatus, 28, 170, 27, p.text, false, 485);
    if (v.nextCamera) label(c, v.nextCamera, 28, 186, 20, scene.alertColors.dim, false, 485);
    const unknownLimit = v.limitScope === 'conflict' ? 'Расхождение' : 'Нет данных';
    const metrics = [
        ['До камеры', scene.distance(v.distance)],
        ['Лимит', v.limit === null ? v.active ? unknownLimit : '—' : v.limit + ' км/ч'],
        ['Скорость', v.speed === null ? '—' : v.speed + ' км/ч']
    ];
    metrics.forEach(([title, value], i) => {
        const x = [540, 897, 1265][i];
        c.line(x - 22, 25, x - 22, 187, 1, p.line);
        label(c, title, x, 58, 29, p.dim, false, 300);
        const size = i === 1 && v.limit === null && v.active ? 37 : 56 * v.centralScale / 100;
        label(c, value, x, 139, size, p.ink, true, 300);
    });
    if (v.active && v.limitNote) label(c, v.limitNote, 897, 177, 24, p.dim, false, 310);
    c.line(28, 198, 1570, 198, 1, p.line);
    label(c, v.outputs, 28, 228, 23, p.dim, false, 1530);
}
module.exports = {colors, railWidth, menuTargets, nativeMenuTargets, railTargets, section, drawRail, model, entryModel, drawHome, drawSummary, distance: scene.distance};
