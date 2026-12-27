// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const scene = require('./atlas-camera-scene.js');
const railWidth = 268;
// SPDX-License-Identifier: GPL-3.0-or-later
// Main surface only. No inputs or state outside the existing Atlas contract.
// SPDX-License-Identifier: GPL-3.0-or-later
// ID7 Эфир. Commands, live state, fallback list and output controls stay native.
const colors={bg:'#08121d',panel:'#101f2d',tile:'#163842',line:'#284150',ink:'#94f0d7',dim:'#afc3d6',text:'#f4f8fc'};
const actions=[
    ['tripCamera','Камера',716,82,545,420],
    ['tripMaps','Карты телефона',1278,82,304,76],
    ['tripDatabase','Базы и регионы',1278,168,304,76],
    [scene.open,'Размер карточки',1278,254,304,76],
    ['tripSettings','Настройки',1278,340,304,76],
    ['tripDiagnostics','Диагностика',1278,426,304,76]
];
function menuTargets(){
    return actions.map(a=>button(...a)).concat([exitButton],railTargets('trip'));
}
function drawRail(c,page,focus){
    const p=colors;
    c.fillRect(0,0,railWidth,520,p.panel);
    c.line(267,0,267,520,2,p.line);
    c.arc(42,40,12,16,0,360,p.ink);
    c.circle(42,40,5,p.ink);
    label(c,'Маяк',74,50,31,p.text,true);
    railTargets(page).forEach(b=>{
        const on=b.command===focus, fg=on?p.bg:b.selected?p.ink:p.text;
        if(on||b.selected)c.roundRect(b.x,b.y,b.w,b.h,9,on?p.ink:p.tile);
        if(b.selected)c.fillRect(b.x+3,b.y+11,4,b.h-22,fg);
        label(c,b.label,b.x+16,b.y+33,23,fg,b.selected||on,b.w-24);
    });
}
function mid(c,str,x,y,n,w,color,bold){
    scene.text(c,str,x,y,n,w,color,bold,'center');
}
function dial(c,speed){
    const p=colors,x=493,y=288,known=Number.isFinite(speed)&&speed>=0;
    c.circle(x,y,153,'#102734');
    for(let i=0;i<43;i++){
        const a=(-128+256*i/42)*Math.PI/180;
        const sx=Math.sin(a),cy=-Math.cos(a),r=i%7===0?157:168;
        const on=known && i*160<=Math.min(160,speed)*42;
        c.line(x+r*sx,y+r*cy,x+178*sx,y+178*cy,i%7===0?4:3,on?p.ink:'#40566e');
    }
    mid(c,'СКОРОСТЬ',x,221,19,215,p.dim,true);
    mid(c,known?String(speed):'—',x,334,112,268,p.text,true);
    mid(c,'км/ч',x,382,24,198,p.dim);
}
function drawHome(c,v,focus){
    const p=colors, keys=menuTargets(), next=v.active&&v.nextCamera;
    c.fillRect(0,0,1600,520,p.bg);
    drawRail(c,'trip',focus);
    c.fillRect(268,0,1332,66,p.panel);
    label(c,'Яндекс Стрелка',292,44,26,p.text,true,240);
    scene.text(c,next||v.regionStatus,1378,42,22,814,p.dim,false,'right');
    const on=focus==='atlasExit';
    c.roundRect(1412,12,145,45,7,on?p.ink:p.tile);
    mid(c,'Выход',1484,43,23,131,on?p.bg:p.text,true);
    dial(c,v.speed);
    mid(c,'ЭФИР',493,486,21,250,p.ink,true);
    actions.forEach((a,i)=>{
        const b=keys[i],hit=b.command===focus;
        c.roundRect(b.x,b.y,b.w,b.h,12,hit?p.tile:p.panel);
        if(i===0){
            label(c,b.label,741,126,24,p.ink,true,178);
            scene.text(c,v.active?'Событие':v.text.tripCameraStatus,1233,126,20,302,p.dim,false,'right');
            scene.hero(c,Object.assign({},v,{nextCamera:null}),729,144,518,306);
            const ratio=v.active&&Number.isFinite(v.distance)&&v.rangeM>0?Math.min(1,Math.max(0,v.distance/v.rangeM)):null;
            if(ratio!==null){
                c.roundRect(754,470,469,7,3,p.line);
                if(ratio>0)c.fillRect(754,470,Math.max(1,Math.round(469*ratio)),7,p.ink);
            }else mid(c,'Открыть карточку',988,484,20,420,p.dim);
        }else{
            label(c,b.label,b.x+20,b.y+46,24,p.text,true,249);
            c.polyline([[b.x+272,b.y+30],[b.x+280,b.y+38],[b.x+272,b.y+46]],3,p.ink);
        }
        if(hit)c.strokeRoundRect(b.x+2,b.y+2,b.w-4,b.h-4,10,4,p.ink);
    });
}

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
        rangeM: require('./view_model.js').alertPreferences(s).warningDistanceM,
        check: onRoad ? ride.text.tripCameraStatus : require('./atlas-diagnostics.js').readiness(state,parking),
        phoneStatus: phoneStatus || 'Ожидание данных о подключении',
        regionStatus: regionStatus || ride.region || 'Ожидание данных базы'
    });
}
function entryModel() { return model(null); }

function label(c, value, x, y, size, color, bold, maxWidth) {
    scene.text(c, value, x, y, size, maxWidth || 600, color, bold);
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
