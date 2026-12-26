// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const scene = require('./atlas-camera-scene.js');
const railWidth = 268;
// SPDX-License-Identifier: GPL-3.0-or-later
// Main surface only. No inputs or state outside the existing Atlas contract.
const style = 1;
const colors = [
    {bg:'#061222',panel:'#0a1c30',tile:'#123855',line:'#24516e',ink:'#6adbff',dim:'#a4c1d9',text:'#f7fbff'},
    {bg:'#16100f',panel:'#241a19',tile:'#3a2a27',line:'#604338',ink:'#ffb473',dim:'#d9bfb0',text:'#fff7ed'},
    {bg:'#edf2f2',panel:'#ffffff',tile:'#d2e8e7',line:'#a8bebb',ink:'#006963',dim:'#405b61',text:'#102b36'}
][style];
const actions = [
    ['tripCamera','Камера'], ['tripMaps','Карты телефона'], ['tripDatabase','Базы и регионы'],
    [scene.open,'Размер карточки'], ['tripSettings','Настройки'], ['tripDiagnostics','Диагностика']
];
function actionsAt(i){
    if(style===0)return [26,75+60*i,520,57];
    if(style===1)return [26+i*259,302,252,131];
    const row=[0,1,2,0,1,2][i];
    return [i<3?606:1180,79+120*row,i<3?554:392,109];
}
function menuTargets(){
    const keys=actions.map((a,i)=>button(a[0],a[1],...actionsAt(i)));
    const tabs=railTargets('trip').map((b,i)=>Object.assign({},b,{x:16+i*196,y:451,w:194,h:63}));
    return keys.concat([exitButton],tabs);
}
function glyph(c,i,x,y,fg,bg){
    const stroke=(points,w)=>c.polyline(points.map(p=>[x+p[0],y+p[1]]),w||3,fg);
    if(i===0){
        c.strokeRoundRect(x-19,y-11,38,25,5,3,fg);
        c.arc(x,y+1,6,9,0,360,fg);
        stroke([[-11,-12],[-7,-17],[5,-17],[9,-12]]);
    }else if(i===1){
        c.strokeRoundRect(x-11,y-18,22,36,5,3,fg);
        c.line(x-4,y+12,x+4,y+12,2,fg);
    }else if(i===2){
        stroke([[-19,-8],[0,-17],[19,-8],[0,1],[-19,-8]]);
        for(const a of [1,9])stroke([[-19,a],[0,a+9],[19,a]]);
    }else if(i===3){
        c.strokeRoundRect(x-18,y-13,36,26,4,3,fg);
        stroke([[-11,0],[-11,6],[-4,6]]);
        stroke([[4,-6],[11,-6],[11,0]]);
    }else if(i===4){
        for(let k=0;k<3;k++){
            const cy=y-12+k*12,cx=x+[6,-8,3][k];
            c.line(x-18,cy,x+18,cy,3,fg); c.circle(cx,cy,6,fg); c.circle(cx,cy,3,bg);
        }
    }else stroke([[-20,1],[-12,1],[-6,-15],[3,15],[10,-5],[14,1],[21,1]]);
}
function drawRail(c,page,focus) {
    const p=colors;
    c.fillRect(0,0,railWidth,520,p.panel);
    c.line(267,0,267,520,2,p.line);
    c.arc(42,40,12,16,0,360,p.ink);
    c.circle(42,40,5,p.ink);
    label(c,'Маяк',74,50,31,p.text,true);
    railTargets(page).forEach(b=>{
        const on=b.command===focus, fg=on?p.bg:b.selected?p.ink:p.text;
        if(on||b.selected)c.roundRect(b.x,b.y,b.w,b.h,style===1?4:9,on?p.ink:p.tile);
        if(b.selected)c.fillRect(b.x+3,b.y+11,4,b.h-22,fg);
        label(c,b.label,b.x+16,b.y+33,23,fg,b.selected||on,b.w-24);
    });
}
function middle(c,s,x,y,n,w,color,bold){
    scene.text(c,s,x,y,n,w,color,bold,'center');
}
function beam(c,x,y,fg){
    c.circle(x,y,5,fg);
    for(const r of [10,17]){
        c.arc(x,y,r,r+3,-60,60,fg);
        c.arc(x,y,r,r+3,120,240,fg);
    }
}
function tabs(c,keys,focus){
    const p=colors;
    c.fillRect(0,445,1600,75,p.panel);
    c.line(0,445,1600,445,1,p.line);
    keys.slice(7).forEach(b=>{
        const on=b.command===focus, x=b.x+b.w/2;
        if(on)c.roundRect(b.x,b.y,b.w,b.h,11,p.ink);
        else if(b.selected)c.roundRect(x-47,446,94,4,2,p.ink);
        middle(c,b.label,x,b.y+39,20,b.w-11,on?p.bg:b.selected?p.ink:p.dim,on||b.selected);
    });
}

function wire(c,p){
    // Side elevation of a coupe, highlights and separate tread, rim and hub.
    const path=(a,color,w)=>c.polyline(a.map(v=>[v[0]+653,v[1]+166]),w||2,color);
    const edge='#53c7fb', low='#256487';
    for(let i=0;i<5;i++)c.line(663+i*25,337+i*3,1490-i*25,337+i*3,2,i===0?low:'#10334c');
    for(let i=0;i<36;i++){
        const d=(i-18)/18;
        c.line(682,269+i*1.7,1450,253+i*1.5,2,i<8?'#14547a':i<26?'#123e60':'#0b2b48');
    }
    path([[12,140],[8,109],[24,96],[26,68],[155,61],[277,11],[320,6],[460,9],[505,18],[613,73],[717,82],[790,99],[813,119],[821,150],[765,160]],edge,4);
    path([[18,135],[88,147],[194,151],[605,148],[733,148],[808,140]],low,4);
    path([[149,69],[288,19],[427,19],[482,25],[571,71],[149,69]],'#8be2ff',3);
    path([[333,17],[318,73],[304,133],[493,131],[527,80],[578,73],[617,74]],low,3);
    path([[186,76],[203,110],[217,149],[304,147],[304,135]],low,2);
    path([[36,87],[194,93],[397,87],[615,78],[785,100]],'#4285b1',3);
    path([[193,143],[467,115],[588,109]],'#4b8bac',2);
    path([[10,115],[35,113],[61,82],[27,82]],'#ff6859',5);
    path([[732,104],[771,107],[797,115],[757,116],[732,104]],'#e4faff',5);
    path([[750,131],[782,130],[793,140]],edge,3);
    for(const x of [784,1324]){
        const y=284;
        c.arc(x,y,52,54,170,369,edge);
        c.circle(x,y,48,p.bg);
        for(const r of [45,34,29,6])c.arc(x,y,r-2,r,0,360,r===34?edge:low);
        for(let i=0;i<10;i++){
            const t=i*Math.PI/5;
            c.line(x+10*Math.cos(t),y+10*Math.sin(t),x+29*Math.cos(t+.21),y+29*Math.sin(t+.21),3,'#6dacca');
        }
    }
}
function optics(c){
    const x=1273,y=179;
    for(let i=0;i<28;i++){
        const d=11+i*7;
        c.line(982,y+d*.46,1536,y-d*.46,1,'#482a1d');
        c.line(982,y-d*.46,1536,y+d*.46,1,'#482a1d');
    }
    [[109,'#6b3924'],[103,'#37221d'],[96,'#a35431'],[92,'#211613'],[74,'#4b2c21'],[55,'#8e4222'],[51,'#281513'],[35,'#171011']].forEach(t=>c.circle(x,y,t[0],t[1]));
    for(let i=0;i<72;i++){
        const t=i*Math.PI/36,d=i%3===0?80:86;
        c.line(x+d*Math.cos(t),y+d*Math.sin(t),x+91*Math.cos(t),y+91*Math.sin(t),2,'#ee9353');
    }
    for(let i=0;i<8;i++){
        const t=i*Math.PI/4;
        c.line(x+17*Math.cos(t),y+17*Math.sin(t),x+51*Math.cos(t+1.16),y+51*Math.sin(t+1.16),3,'#ee9353');
    }
    c.arc(x,y,97,102,188,295,'#ffd3a0');
    c.arc(x,y,58,65,20,110,'#ff9944');
    c.circle(x-19,y-22,7,'#fff6dd');
}
function drawHome(c,v,focus){
    const p=colors, keys=menuTargets(), next=v.active&&v.nextCamera;
    c.fillRect(0,0,1600,520,p.bg);
    c.fillRect(0,0,1600,66,p.panel);
    beam(c,53,33,p.ink);
    label(c,'Маяк',90,45,34,p.text,true,130);
    label(c,'Яндекс Стрелка',243,42,23,p.dim,false,290);
    scene.text(c,next||v.regionStatus,1364,42,22,789,p.dim,false,'right');
    const on=focus==='atlasExit';
    c.roundRect(1412,12,145,45,7,on?p.ink:p.tile);
    middle(c,'Выход',1484,43,23,131,on?p.bg:p.text,true);
    const active=v.active?Object.assign({},v,{nextCamera:null}):null;
    const title=v.phase==='idle'?'Нет предупреждений':scene.phases[v.phase]||'Ожидание данных';
    if(style===0){
        c.line(573,82,573,427,2,p.line);
        if(active)scene.hero(c,active,624,83,876,342);
        else{
            wire(c,p);
            label(c,title,654,132,39,p.text,true,825);
            label(c,'Телефон',654,397,24,p.dim,false,159);
            label(c,v.phoneStatus,811,397,24,p.ink,true,356);
            label(c,'Размер  '+v.centralScale+' %',1214,397,24,p.text,true,310);
        }
    }else if(style===1){
        if(active)scene.hero(c,active,42,69,990,224);
        else{
            label(c,'СОСТОЯНИЕ  /  КАМЕРЫ',50,117,20,p.ink,true,595);
            label(c,title,46,194,61,p.text,true,897);
            label(c,'Телефон · '+v.phoneStatus+'    /    Размер '+v.centralScale+' %',50,256,26,p.dim,false,898);
        }
        optics(c);
    }else if(active)scene.hero(c,active,16,85,571,335);
    else{
        label(c,'Обзор',42,144,54,p.text,true,504);
        label(c,title,43,197,30,p.ink,true,526);
        for(let i=0;i<35;i++){
            const x=47+i*15, h=9+Math.round(58*Math.exp(-Math.pow((i-14)/6,2))*Math.abs(Math.cos(i*.8)));
            c.roundRect(x,306-h,7,h,3,i<19?p.ink:p.line);
        }
        label(c,'Размер уведомления',43,384,24,p.dim,false,353);
        label(c,v.centralScale+' %',397,388,37,p.text,true,168);
    }
    actions.forEach((a,i)=>{
        const b=keys[i], hit=b.command===focus, x=b.x,y=b.y,w=b.w,h=b.h;
        const bg=hit?p.tile:style===0?p.bg:p.panel;
        c.roundRect(x,y,w,h,style===1?6:11,bg);
        if(hit)c.strokeRoundRect(x+2,y+2,w-4,h-4,9,4,p.ink);
        if(style===0){
            glyph(c,i,x+44,y+29,hit?p.ink:p.dim,bg);
            label(c,b.label,x+91,y+38,27,p.text,hit,w-155);
            c.polyline([[x+w-44,y+19],[x+w-34,y+29],[x+w-44,y+39]],3,p.ink);
        }else if(style===1){
            glyph(c,i,x+w/2,y+42,p.ink,bg);
            middle(c,b.label,x+w/2,y+99,24,w-18,p.text,true);
        }else{
            glyph(c,i,x+48,y+54,p.ink,bg);
            label(c,b.label,x+95,y+(i<3?49:65),28,p.text,true,w-108);
            if(i<3)label(c,[title,v.phoneStatus,v.regionStatus][i],x+95,y+84,22,p.dim,false,w-104);
        }
    });
    tabs(c,keys,focus);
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
