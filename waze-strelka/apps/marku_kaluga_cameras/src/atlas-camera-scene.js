// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const trip = require('./trip_view.js');
const diagnostics = require('./diagnostics_view.js');

const C = {bg:'#102622', panel:'#19332e', map:'#132e2b', line:'#36534c', road:'#506c63',
    text:'#f0f5ee', dim:'#b8ccc4', accent:'#86dfc0', amber:'#edb575', off:'#769085', sign:'#f5f0e2'};
const faces = {front:'В лоб',rear:'В спину',both:'В обе стороны',unknown:'Не подтверждено'};
const alertColors = {panel:'#0c1118', text:'#f4f7fa', dim:'#b8c2cc', accent:'#ffbe5e', orientation:'#80dcd1'};
const controls = {
    redlight:'Светофор', belt:'Ремень', stopline:'Стоп-линия', pedestrian:'Переход', phone:'Телефон',
    lane:'Полоса', average:'Ср. скорость', speed:'Скорость', signs_marking:'Разметка',
    road_position:'Положение ТС', camera:'Камера'
};
const traffic = {front:'Встречный',rear:'Попутный',both:'Оба потока'};
const bearingsLabel = {flow:'Поток',lens:'Объектив',approach:'Подход'};
const has = (obj,key) => obj != null && Object.prototype.hasOwnProperty.call(obj,key);
const bearing = value => Number.isFinite(value) && value >= 0 && value < 360;
const screens = {center:'Центральный экран',hud:'Проекция HUD',map:'Приборная панель'};
const phases = {waiting:'Ожидание сервиса',disabled:'Камеры выключены',gps:'Ожидание GPS',stop:'Остановка перед камерой',
    approach:'Камера впереди',nearby:'Камера рядом',passed:'Камера пройдена',idle:'Свободный путь'};
const open = 'atlasCameraOpen';
const openLabel = 'Настроить уведомление';
function confirmedDirection(alert) {
    const a=alert||{}, capture=a.capture;
    const valid=v=>v==='front'||v==='rear'||v==='both';
    if(a.captureDirectionVerified===true && valid(a.captureDirection))return a.captureDirection;
    if(!capture||capture.verified!==true||!a.captureClass||a.captureClass==='cross')return 'unknown';
    if(capture.source==='gibdd-text'||capture.source==='osm-direction'||capture.source==='osm-relation')return 'unknown';
    if(valid(capture.side))return capture.side;
    return Number.isFinite(capture.facingDeg)&&valid(a.captureClass)?a.captureClass:'unknown';
}
function point(lat,lon) {
    return Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180 ? [lat,lon] : null;
}
function orientationOf(a, presentation) {
    if (has(presentation,'orientation')) {
        const value = presentation.orientation;
        if (!value) return null;
        if (value.kind === 'traffic') return has(traffic,value.side) ? value : null;
        if (!has(bearingsLabel,value.kind) || !Array.isArray(value.bearingsDeg) ||
            a.gpsHeld === true && value.kind === 'approach') return null;
        const bearingsDeg = Array.from(new Set(value.bearingsDeg.filter(bearing))).slice(0,2);
        return bearingsDeg.length ? {kind:value.kind,bearingsDeg} : null;
    }
    const capture = a.capture || {}, facing = a.cameraFacing || {}, speedcam = a.speedcamApproach || {};
    if (capture.source === 'gibdd-text' && capture.verified === true && a.controlScope === 'enforcement-location' && has(traffic,capture.side)) {
        return {kind:'traffic',side:capture.side};
    }
    if (a.gpsHeld !== true && speedcam.source === 'SpeedCamOnLine' &&
        /^sco:[a-f0-9]{20}$/.test(speedcam.id) && bearing(speedcam.courseDeg)) {
        return {kind:'flow',bearingsDeg:[speedcam.courseDeg]};
    }
    if (capture.source === 'osm-relation' && bearing(capture.flowDeg)) {
        return {kind:'flow',bearingsDeg:[capture.flowDeg]};
    }
    if (facing.state === 'mapped' && facing.interpretation === 'camera-facing' && Array.isArray(facing.bearingsDeg)) {
        const bearingsDeg = Array.from(new Set(facing.bearingsDeg.filter(bearing))).slice(0,2);
        if (bearingsDeg.length) return {kind:'lens',bearingsDeg};
    }
    return a.gpsHeld !== true && a.roadConfirmed === true && bearing(a.approachCourseDeg) ?
        {kind:'approach',bearingsDeg:[a.approachCourseDeg]} : null;
}
function orientationLabel(orientation) {
    if (!orientation) return '';
    if (orientation.kind === 'traffic') return traffic[orientation.side];
    return bearingsLabel[orientation.kind] + ' ' + orientation.bearingsDeg.map(value => Math.round(value)%360+'°').join(' / ');
}
function directionLabel(v) {
    const labels = [v.side === 'unknown' ? '' : faces[v.side], orientationLabel(v.orientation)].filter(Boolean);
    return labels.join(' · ') || 'Сторона не подтверждена';
}
function cameraTypes(a, presentation) {
    const present = has(presentation,'controls');
    const order = Object.keys(controls);
    const requested = present ? presentation.controls : a.controls;
    const valid = Array.isArray(requested) ? (present ? Array.from(new Set(requested)).filter(key=>has(controls,key)) :
        order.filter(key=>requested.includes(key))) : [];
    const keys = valid.length ? valid : [!present && has(controls,a.type) ? a.type : 'camera'];
    const extra = has(presentation,'extraControls') && Number.isSafeInteger(presentation.extraControls) ?
        Math.max(0,Math.min(order.length-keys.length,presentation.extraControls)) : 0;
    const types = keys.slice(0,3).map(key=>controls[key]);
    const hidden = keys.length-types.length+extra;
    return types.join(' · ') + (hidden ? '  +' + hidden : '');
}
function nextCameraLabel(state, alert, presentation, distance) {
    const next = state.nextAlert;
    if (alert.roadConfirmed !== true || alert.gpsHeld === true || alert.test || alert.calibration ||
        (state.gpsHold && state.gpsHold.active) || (state.displayTest && state.displayTest.active) ||
        typeof alert.id !== 'string' || !alert.id.trim() || !next ||
        typeof next.id !== 'string' || !next.id.trim() || next.id === alert.id || next.id === alert.displayId ||
        !Number.isFinite(next.distanceM) || distance === null || next.distanceM <= distance) return null;
    const metres = Math.round(next.distanceM);
    if (!Number.isSafeInteger(metres) || metres <= distance) return null;
    const model = has(presentation,'nextCamera') ? presentation.nextCamera : next;
    if (!model || !Number.isFinite(model.distanceM) || Math.round(model.distanceM) !== metres) return null;
    const type = has(controls,model.type) && model.type !== 'camera' ? ' · ' + controls[model.type] : '';
    return 'Следующая камера · ' + metres + ' м' + type;
}
function limitEvidence(limit) {
    if (limit.scope === 'conflict') {
        const values = Array.isArray(limit.values) ? limit.values.filter(value => Number.isInteger(value) && value > 0 && value <= 300) : [];
        return values.length > 1 ? values.join(' / ')+' км/ч' : 'Источники расходятся';
    }
    const labels = {road:'Подтверждённый подход',posted:'Знак на подходе',map:'OpenStreetMap',
        speedcam:'SpeedCamOnLine',camera:'База камер'};
    return typeof limit.source === 'string' && limit.source.trim() ? limit.source.trim().slice(0,60) : labels[limit.scope] || '';
}
function model(state,version,centralScale) {
    const v=trip.model(state,version), s=state||{}, raw=s.atlasMap||{}, a=v.active?s.alert:{};
    const roads=Array.isArray(raw.roads)?raw.roads.slice(0,36).map(r=>{
        if(!r || !Array.isArray(r.points))return null;
        const points=r.points.slice(0,96).map(p=>Array.isArray(p)?point(p[0],p[1]):null);
        return points.length>=2 && points.every(Boolean)?{points,current:r.current===true,name:String(r.name||'').slice(0,40)}:null;
    }).filter(Boolean):[];
    const limit=trip.approachLimit(a), prefs=s.cardLayout||{}, fields=s.cardComposition||{}, outputs=s.outputs||{};
    const presentation=a.presentation;
    const side=has(presentation,'direction') ? (has(faces,presentation.direction) ? presentation.direction : 'unknown') : confirmedDirection(a);
    const orientation=orientationOf(a,presentation);
    const limitNote=limitEvidence(limit);
    const outputProfiles={};
    for(const target of ['hud','map']){
        const layout=prefs[target]||{}, composition=fields[target]||null;
        outputProfiles[target]={enabled:outputs[target==='map'?'cluster':'hud'],fields:composition,
            size:layout.scalePct,brightness:layout.brightnessPct,opacity:layout.opacityPct};
    }
    return Object.assign(v,{side,orientation,limitNote,origin:raw.origin&&point(raw.origin.lat,raw.origin.lon)||null,
        camera:raw.camera&&point(raw.camera.lat,raw.camera.lon)||null,roads,
        heading:s.gpsFix&&Number.isFinite(s.gpsFix.headingDeg)&&s.gpsFix.headingDeg>=0&&s.gpsFix.headingDeg<360?s.gpsFix.headingDeg:null,
        street:s.street&&s.street.state==='ready'&&typeof s.street.name==='string'?s.street.name.slice(0,80):'',
        region:typeof raw.region==='string'?raw.region.slice(0,40):'',outputs:v.text.tripOutputs,
        nextCamera:nextCameraLabel(s,a,presentation,v.distance),typeLabel:cameraTypes(a,presentation),outputProfiles,
        centralScale:Number.isInteger(centralScale)&&centralScale>=65&&centralScale<=125?centralScale:100});
}
function distance(v){return v===null?'—':v>=1000?(v/1000).toFixed(1).replace('.',',')+' км':v+' м';}
function text(c,value,x,y,size,width,color,bold,align) {
    let str=String(value==null?'—':value);
    const opts={literal:true,font:bold?'bold':'label',align:align||'left'};
    if(c.textWidth(str,size,opts)>width){
        while(str.length && c.textWidth(str+'…',size,opts)>width)str=str.slice(0,-1);
        str+='…';
    }
    c.text(str,x,y,size,color,opts);
}
function cameraIcon(c,x,y,size,fg,bg) {
    const k=size/32;
    c.roundRect(x,y+5*k,32*k,23*k,4*k,fg);c.roundRect(x+4*k,y+1*k,10*k,6*k,2*k,fg);
    c.circle(x+19*k,y+16*k,7*k,bg);c.circle(x+19*k,y+16*k,3*k,fg);
}
function clipped(c,a,b,box,width,color){
    const dx=b[0]-a[0],dy=b[1]-a[1];
    let t0=0,t1=1;
    const edges=[[-dx,a[0]-box.x],[dx,box.right-a[0]],[-dy,a[1]-box.top],[dy,box.bottom-a[1]]];
    for(const [d,p] of edges){
        if(!d){if(p<0)return;}
        else if(d<0)t0=Math.max(t0,p/d);
        else t1=Math.min(t1,p/d);
    }
    if(t0<t1)c.line(a[0]+t0*dx,a[1]+t0*dy,a[0]+t1*dx,a[1]+t1*dy,width,color);
}
function map(c,v,x,y,w,h){
    c.roundRect(x,y,w,h,12,C.map);
    const right=x+w,bottom=y+h, geo=!!(v.origin&&(v.roads.length||v.active&&v.camera));
    const title=geo?(v.street||v.region||'Окрестности'):v.active?'Схема расстояния':'Данные по маршруту';
    text(c,title,x+20,y+34,24,w-(v.speed===null?44:196),C.dim,true);
    if(v.speed!==null)text(c,v.speed+' км/ч',right-18,y+34,23,146,v.speedRed?'#ff5a58':C.text,true,'right');
    if(!geo){
        if(!v.active || v.distance===null){
            const status={waiting:'Связь с сервисом недоступна',gps:'Ожидание актуальных координат GPS',
                disabled:'Предупреждения выключены',idle:'Активных камер нет'};
            text(c,status[v.phase]||'Данные о расстоянии недоступны',x+w/2,y+h*.56,26,w-62,C.dim,false,'center');
            return;
        }
        const x0=x+40,x1=right-44,gy=y+h*.62, span=Math.max(250,Math.ceil(v.distance/250)*250);
        const at=x0+(x1-x0)*v.distance/span;
        c.line(x0,gy,x1,gy,3,C.road);
        for(let i=0;i<=8;i++){const t=x0+(x1-x0)*i/8;c.line(t,gy-6,t,gy+9,2,C.road);}
        c.line(x0,gy,at,gy,5,C.accent);c.circle(x0,gy,8,C.text);
        c.line(at,gy-25,at,gy,2,C.amber);cameraIcon(c,at-14,gy-51,28,C.amber,C.bg);
        text(c,'Автомобиль',x0,gy+35,18,w*.55,C.dim);
        text(c,distance(span),x1,gy+35,18,w*.29,C.dim,false,'right');
        return;
    }
    const box={x:x+8,right:right-8,top:y+44,bottom:bottom-48};
    const cx=(box.x+box.right)/2,cy=(box.top+box.bottom)/2, aspect=c.scaleX||1;
    const lat=v.origin[0],lon=v.origin[1], east=111195*Math.cos(lat*Math.PI/180);
    const metric=p=>[(((p[1]-lon+540)%360)-180)*east,(p[0]-lat)*111195];
    const camera=v.active&&v.camera?metric(v.camera):null;
    const radius=Math.max(300,Math.min(2100,(v.distance||380)*1.18));
    let scale=(box.bottom-box.top)*.46/radius;
    if(camera)scale=Math.min(scale,(box.right-box.x)*.42*aspect/Math.max(1,Math.abs(camera[0])),
        (box.bottom-box.top)*.4/Math.max(1,Math.abs(camera[1])));
    const project=p=>[cx+p[0]*scale/aspect,cy-p[1]*scale];
    for(const current of [false,true]){
        for(const road of v.roads){
            if(road.current!==current)continue;
            const pts=road.points.map(p=>project(metric(p)));
            for(let i=1;i<pts.length;i++)clipped(c,pts[i-1],pts[i],box,current?9:4,current?C.accent:C.road);
        }
    }
    if(camera){
        const [xx,yy]=project(camera);
        c.circle(xx,yy,17,C.amber);cameraIcon(c,xx-10,yy-10,20,C.bg,C.amber);
    }
    c.circle(cx,cy,10,C.bg);c.circle(cx,cy,6,C.text);
    if(Number.isFinite(v.heading)){
        const rad=v.heading*Math.PI/180,dx=Math.sin(rad),dy=-Math.cos(rad);
        c.line(cx,cy,cx+dx*23/aspect,cy+dy*23,4,C.text);
        for(const sign of [-1,1]){
            c.line(cx+dx*23/aspect,cy+dy*23,cx+(dx*12+sign*dy*6)/aspect,cy+dy*12-sign*dx*6,3,C.text);
        }
    }
    const rulerY=bottom-25;
    c.line(x+20,rulerY,x+20+100*scale/aspect,rulerY,3,C.dim);
    text(c,'100 м',x+20,rulerY-8,16,100,C.dim);
    text(c,'Север',right-20,rulerY,17,115,C.dim,false,'right');
}
function sign(c,value,x,y,r) {
    c.circle(x,y,r,alertColors.accent);
    c.circle(x,y,r*.84,alertColors.panel);
    text(c,value,x,y+r*.36,r*.94,r*1.6,alertColors.text,true,'center');
}
function bearingArrow(c,degrees,x,y,size,ink) {
    const angle=degrees*Math.PI/180,dx=Math.sin(angle),dy=-Math.cos(angle),sx=c.scaleX||1;
    const tipX=x+dx*size/sx,tipY=y+dy*size;
    c.line(x-dx*size/sx,y-dy*size,tipX,tipY,2.4,ink);
    for(const side of [-1,1]){
        c.line(tipX,tipY,tipX-(dx*.72+side*dy*.46)*size/sx,tipY-(dy*.72-side*dx*.46)*size,2.4,ink);
    }
}
function captureArrow(c,side,x,y,size,ink) {
    if(side!=='both')return bearingArrow(c,side==='front'?180:0,x,y,size,ink);
    bearingArrow(c,0,x-3,y,size,ink);
    bearingArrow(c,180,x+3,y,size,ink);
}
function drawDirection(c,v,x,y,w,size) {
    const p=alertColors, orientation=v.orientation;
    let at=x;
    if(v.side!=='unknown'){
        const label=faces[v.side];
        captureArrow(c,v.side,at+8,y-size*.34,size*.37,p.accent);
        at+=24;
        const sideWidth=c.textWidth(label,size,{literal:true,font:'bold'});
        text(c,label,at,y,size,x+w-at,p.text,true);
        at+=sideWidth+21;
    }
    if(!orientation){
        if(v.side==='unknown')text(c,directionLabel(v),at,y,size,w,p.dim);
        return;
    }
    if(orientation.kind==='traffic') {
        captureArrow(c,orientation.side,at+8,y-size*.34,size*.37,p.orientation);
        at+=24;
    } else {
        for(const degrees of orientation.bearingsDeg){
            bearingArrow(c,degrees,at+8,y-size*.34,size*.37,p.orientation);
            at+=24;
        }
    }
    text(c,orientationLabel(orientation),at,y,size,x+w-at,p.orientation,true);
}
function hero(c,v,x,y,w,h) {
    const p=alertColors, k=v.centralScale/100, left=x+23, inner=w-46;
    c.roundRect(x,y,w,h,12,p.panel);
    text(c,phases[v.phase],left,y+h*.16,24,inner-(v.active && v.speed!==null?156:0),p.dim,true);
    if(!v.active){
        text(c,v.phase==='idle'?'Активных камер нет':'Предупреждения',left,y+h*.36,34*k,inner,p.text,true);
        text(c,(v.speed===null?'—':v.speed)+' км/ч',left,y+h*.65,57*k,inner,p.text,true);
        text(c,v.text.tripCameraStatus,left,y+h*.86,21,inner,p.dim);
        return;
    }
    if(v.speed!==null)text(c,v.speed+' км/ч',x+w-23,y+h*.16,24,148,v.speedRed?'#ff5a58':p.text,true,'right');
    text(c,v.typeLabel,left,y+h*.32,26,inner,p.text,true);
    const limitX=x+w-238, limitW=x+w-22-limitX;
    text(c,distance(v.distance),left,y+h*.60,Math.min(66,h*.23)*k,limitX-left-16,p.accent,true);
    text(c,'Лимит',limitX,y+h*.42,18,limitW,p.dim);
    if(v.limit===null){
        text(c,v.limitScope==='conflict'?'Расхождение':'Нет данных',limitX,y+h*.60,27,limitW,p.text,true);
    }else{
        const r=Math.min(25,h*.10), cy=y+h*.565;
        sign(c,v.limit,limitX+r,cy,r);
        text(c,'км/ч',limitX+2*r+10,cy+6,21,limitW-2*r-10,p.text);
    }
    if(v.limitNote)text(c,v.limitNote,limitX,y+h*.735,17,limitW,p.dim);
    drawDirection(c,v,left,y+h*.835,inner,21);
    if(v.nextCamera)text(c,v.nextCamera,left,y+h*.961,21,inner,p.dim);
}
function profileText(v,target){
    const p=v.outputProfiles[target];
    if(p.enabled!==true)return p.enabled===false?'Вывод выключен':'Вывод не подтверждён';
    if(!v.active)return phases[v.phase];
    if(!p.fields)return 'Состав не подтверждён';
    const f=p.fields, parts=[];
    if(f.limit)parts.push('Лимит '+(v.limit===null?'—':v.limit));
    if(f.direction)parts.push(directionLabel(v));
    if(f.distance)parts.push(distance(v.distance));
    if(f.types)parts.push(v.typeLabel);
    if(f.speed)parts.push((v.speed===null?'—':v.speed)+' км/ч');
    if(f.status)parts.push(phases[v.phase]);
    return parts.join('  ·  ')||'Все поля скрыты';
}
function preview(c,v,target,x,y,w,h,scaleOverride) {
    const p=v.outputProfiles[target], profile=p.fields||{};
    const scale=(scaleOverride||p.size||100)/100, compact=h<110, left=x+18;
    c.roundRect(x,y,w,h,10,C.panel);
    text(c,screens[target],left,y+(compact?27:36),compact?21:24,w-40,C.dim);
    if(p.enabled!==true || !v.active || !p.fields || !Object.values(profile).some(Boolean)){
        text(c,profileText(v,target),left,y+h*.76,(compact?25:32)*scale,w-40,C.text,true);
        return;
    }
    // Only the contents of the preview follow the physical output's dimming.
    const brightness=Number.isFinite(p.brightness)?p.brightness/100:1, opacity=Number.isFinite(p.opacity)?p.opacity/100:1;
    const ink='#'+[0,1,2].map(i=>Math.min(255,Math.max(0,Math.round([25,51,46][i]*(1-opacity)+[234,244,235][i]*brightness*opacity))).toString(16).padStart(2,'0')).join('');
    const baseline=y+h*(compact ? .60 : .55),radius=(compact?16:23)*scale;
    let tx=left;
    if(profile.limit){
        const cx=tx+radius,cy=baseline-3;
        c.circle(cx,cy,radius,ink);c.circle(cx,cy,radius*.79,C.panel);
        text(c,v.limit===null?'—':v.limit,cx,cy+radius*.35,radius*.87,radius*2.3,ink,true,'center');
        tx+=2*radius+15;
    }
    const main=[];
    if(profile.distance)main.push(distance(v.distance));
    if(profile.direction)main.push(directionLabel(v));
    if(profile.speed)main.push((v.speed===null?'—':v.speed)+' км/ч');
    const aux=[];
    if(profile.types)aux.push(v.typeLabel);
    if(profile.status)aux.push(phases[v.phase]);
    const primary=main.length?main.join('  ·  '):aux.join(' · ');
    text(c,primary,tx,baseline+5,(compact?21:35)*scale,w-(tx-x)-18,ink,true);
    if(main.length && aux.length)text(c,aux.join(' · '),tx,y+h-9,(compact?16:22)*scale,w-(tx-x)-18,ink);
}
function editor(v,context){
    const state=context.state||{}, local=context.layoutEditor||{}, incoming=state.layoutPreview;
    const live=local.live||(incoming&&incoming.session===local.id?incoming:null);
    const guard=diagnostics.action(context.state,'displayTest');
    const editGuard=diagnostics.action(context.state,'cardLayout');
    const connected=!!(state.capabilities&&state.capabilities.layoutPreview===true);
    const samples=state.atlasSamples||{};
    const idle=Number.isInteger(state.centerCameraScalePct)?state.centerCameraScalePct:v.ride.centralScale;
    const pct=local.scale||live&&live.scalePct||Math.max(75,idle);
    const step=(pct-75)/5, max=10, parking=context.parkingReason||'',
        enabled=!parking&&!!live&&editGuard.allowed&&guard.allowed&&!local.saving;
    v.cameraOutput='all';v.title='Настроить уведомление';v.edit=null;v.sheet=0;v.sheets=1;
    const example=live&&live.alert||samples.alert||{controls:['speed','redlight'],distanceM:180,distance:180,
        roadConfirmed:true,limitKmh:60,speedKmh:48,captureDirectionVerified:true,captureDirection:'front'};
    v.sample=model(Object.assign({},state,{alert:example,nextAlert:null,enabled:true,gpsMotion:{state:'moving',speedKmh:48},
        vehicleMotion:{}}),context.version,pct);
    const output=context.target==='map'?'map':'hud';
    v.positionTarget=output;
    v.previewActive=!!live;v.previewStarting=!!local.starting;
    v.previewOverride=local.scale||null;v.previewCards=samples.cards||live&&live.cards||{};
    v.previewNeutral=!!samples.cards;v.previewProfiles=live&&live.profiles||state.cardLayout||{};
    v.previewDetails=state.rendererDetails||{};
    v.previewOutputs=state.layoutPreviewResult&&state.layoutPreviewResult.session===local.id&&live&&state.layoutPreviewResult.revision===live.revision?state.layoutPreviewResult.outputs:null;
    const profile=v.previewProfiles[output]||{}, targetName=output==='map'?'Приборы':'HUD';
    const axis=(key,label,x)=>{
        const value=profile[key], source='cameraCard'+key.toUpperCase();
        return {command:'atlasAxis'+key,label,source,kind:'slider',x,y:304,w:536,h:64,max:200,
            value:Number.isFinite(value)?value/10+' %':'—',step:Number.isFinite(value)?Math.round(value/5):0,
            track:{x:x+23,y:349,w:490,h:8,wide:true},enabled:enabled&&Number.isFinite(value)};
    };
    v.parkingReason=parking;
    const refusal=['map','hud'].find(k=>v.previewOutputs&&v.previewOutputs[k]&&v.previewOutputs[k].frame==='unavailable');
    const blocked=parking||(!connected?'Нет связи с сервисом предпросмотра':state.alert?'Дорожное предупреждение имеет приоритет':
        state.displayTest&&state.displayTest.active?'Сначала завершите отдельный тест':!guard.allowed?guard.reason:'');
    v.feedback=blocked||local.message||(refusal?(refusal==='map'?'Приборы':'HUD')+' · '+(v.previewOutputs[refusal].reason||'Вывод недоступен'):
        local.starting?'Подключаю экраны…':local.saving?'Сохраняю размер…':context.positionError||'');
    const btn=(command,label,x,y,w,extra)=>Object.assign({command,label,enabled:true,x,y,w,h:52},extra);
    v.buttons=[
        btn('atlasCameraSlider','Размер на трёх экранах',24,241,1540,{kind:'slider',source:'cameraCardScale',step,max,enabled,value:pct+' %',
            track:{x:575,y:263,w:794,h:8,wide:true}}),
        btn('atlasAxisTarget',targetName+' · сменить',24,310,430),
        axis('x','Влево / вправо',474),axis('y','Вверх / вниз',1028),
        btn('atlasPreviewHud','Параметры HUD',24,442,307),
        btn('atlasPreviewMap','Параметры приборов',342,442,370),
        btn('atlasTogglePreview',state.displayTest&&state.displayTest.active?'Завершить':local.id?'Скрыть тест':local.message?'Повторить':'Тест',725,442,257,{enabled:!local.saving}),
        btn('atlasPreviewSave','Сохранить размер',994,442,351,{enabled:enabled&&local.revision>0}),
        btn('atlasCameraClose','Назад',1356,442,208)
    ];
    const editing=v.buttons.find(b=>b.kind==='slider'&&b.enabled&&b.source===context.atlasPanel.cameraAdjust);
    if(editing)v.edit={name:editing.source,label:editing.label,value:editing.value,step:editing.step,max:editing.max};
    return v;
}
function button(c,b,focus) {
    const chosen=b.selected===true, active=b.enabled!==false&&focus===b.command, primary=b.command===open;
    const ink=active?C.bg:b.enabled===false?C.off:chosen||primary?C.accent:C.text;
    c.roundRect(b.x,b.y,b.w,b.h,9,active?C.accent:chosen?'#24493e':C.panel);
    const cy=b.y+b.h/2, left=b.x+20;
    let labelX=left;
    if(primary){
        cameraIcon(c,left-2,cy-12,26,ink,active?C.accent:C.panel);
        labelX+=34;
    }else if(chosen){
        c.line(left,cy,left+5,cy+5,2.5,ink);
        c.line(left+5,cy+5,left+14,cy-6,2.5,ink);
        labelX+=34;
    }
    text(c,b.label,labelX,cy+9,26,b.x+b.w-labelX-18,ink,true);
}
function physicalStatus(v,target){
    const name=v.ride.outputProfiles[target], d=v.previewDetails[target]||{};
    if(name.enabled!==true)return name.enabled===false?'Выключен':'Выход неизвестен';
    if(v.previewStarting)return 'Ожидание запуска';
    if(!v.previewActive)return v.feedback?'Тест не запущен':'Готов к тесту';
    const outcome=v.previewOutputs&&v.previewOutputs[target];
    if(outcome)return {disabled:'Выключен',connecting:'Подключение рендерера',unavailable:'Недоступен',
        unconfirmed:'Кадр не подтверждён',waiting:'Ожидание вывода'}[outcome.frame]||'Ожидание вывода';
    if(d.disabled||d.target==='unavailable'||d.state==='отказ'||d.reason==='CANVAS_TOO_SMALL')return 'Недоступен';
    if(d.state==='shown'&&(d.target==='shown'||d.target==='lingering'))return 'Кадр не подтверждён';
    return 'Ожидание вывода';
}
function sampleFrame(c,options,x,y,w,h){
    const {target,card,profile,canvas}=options;
    const known=canvas&&Number.isFinite(canvas.width)&&canvas.width>0&&Number.isFinite(canvas.height)&&canvas.height>0;
    const cw=known?canvas.width:1000,ch=known?canvas.height:360;
    const sy=Math.min(w*(c.scaleX||1)/cw,h/ch),sx=sy/(c.scaleX||1);
    const left=x+(w-cw*sx)/2,top=y+(h-ch*sy)/2;
    c.roundRect(left,top,cw*sx,ch*sy,3,C.bg);
    if(!profile||![profile.x,profile.y,profile.scalePct,profile.brightnessPct,profile.opacityPct].every(Number.isFinite))
        return 'Профиль экрана недоступен';
    if(!card||!c.raster)return 'Образец экрана недоступен';
    const margin=Math.max(8,Math.min(20,Math.round(Math.min(cw,ch)*.035)));
    const k=Math.min(profile.scalePct/100,(cw-2*margin)/320,(ch-2*margin)/96);
    if(k<.75)return 'Экран меньше минимального размера';
    const width=Math.floor(320*k),height=Math.floor(96*k);
    const px=margin+Math.round((cw-2*margin-width)*profile.x/1000);
    const py=margin+Math.round((ch-2*margin-height)*profile.y/1000);
    c.raster(target,card,320,96,left+px*sx,top+py*sy,width*sx,height*sy,options.neutral?profile:null);
    return known?'':'Размер экрана неизвестен';
}
function drawPhysical(c,v,target,x,y,w,h,pct){
    const d=v.previewDetails[target]||{}, profile=Object.assign({},v.previewProfiles[target]), card=v.previewCards[target];
    if(target===v.positionTarget && v.sliderPreview && /^cameraCard[XY]$/.test(v.sliderPreview.source))
        profile[v.sliderPreview.source.slice(-1).toLowerCase()]=v.sliderPreview.step*5;
    c.roundRect(x,y,w,h,12,C.panel);
    if(target===v.positionTarget)c.strokeRoundRect(x,y,w,h,12,3,C.accent);
    text(c,screens[target],x+16,y+27,24,w-28,C.text,true);
    const note=sampleFrame(c,{target,card,profile:pct&&profile?Object.assign({},profile,{scalePct:pct}):profile,
        canvas:d.layout&&d.layout.canvas,neutral:v.previewNeutral},x+12,y+35,w-24,h-61);
    const status=physicalStatus(v,target), outcome=v.previewOutputs&&v.previewOutputs[target];
    const reason=outcome&&outcome.frame==='unavailable'&&outcome.reason;
    text(c,[status,reason||note].filter(Boolean).join(' · '),x+16,y+h-10,18,w-28,C.dim);
}
function editorDraw(c,v,focus) {
    const slider=v.buttons.find(b=>b.kind==='slider');
    const draft=v.sliderPreview&&v.sliderPreview.source===slider.source?v.sliderPreview.step:null;
    const pct=draft===null?parseInt(slider.value,10):75+5*draft;
    text(c,v.title,28,55,39,1190,C.text,true);
    text(c,'Образцы · физический тест на стоянке',1556,55,22,590,C.dim,false,'right');
    const x=24,y=74,w=497,h=154;
    c.roundRect(x,y,w,h,12,C.panel);
    text(c,screens.center,x+16,y+27,24,w-28,C.text,true);
    if(v.sample&&c.subscene){
        const sampleW=626,sampleH=246,scale=Math.min((w-36)/sampleW,(h-45)/sampleH);
        const left=x+(w-sampleW*scale)/2;
        c.subscene(left,y+35,scale,cc=>hero(cc,Object.assign({},v.sample,{centralScale:pct}),0,0,sampleW,sampleH));
    }
    const mirrorScale=draft===null?v.previewOverride:pct;
    drawPhysical(c,v,'map',x+518,y,w,h,mirrorScale);
    drawPhysical(c,v,'hud',x+1036,y,w,h,mirrorScale);
    const message=v.feedback||(v.edit?'Поверните iDrive. Нажмите для выхода.':'Положение сохраняется отдельно для каждого экрана');
    text(c,message,27,413,23,1515,v.feedback?C.amber:C.dim);
    v.buttons.forEach(b=>{
        if(b.kind==='slider'){
            const current=v.sliderPreview&&v.sliderPreview.source===b.source?v.sliderPreview.step:b.step;
            const bar=b.track, travel=bar.w*current/b.max, axis=b.source!=='cameraCardScale';
            c.roundRect(b.x,b.y,b.w,b.h,8,b.enabled?C.panel:C.bg);
            if(focus===b.command)c.strokeRoundRect(b.x,b.y,b.w,b.h,8,3,C.accent);
            const baseline=b.y+(axis?27:34);
            text(c,b.label,b.x+20,baseline,24,axis?320:505,b.enabled?C.text:C.off,true);
            c.roundRect(bar.x,bar.y,bar.w,8,4,C.road);
            if(travel>0)c.roundRect(bar.x,bar.y,travel,8,Math.min(4,travel/2),C.accent);
            c.circle(bar.x+travel,bar.y+4,9,b.enabled?C.accent:C.off);
            const value=current===b.step?b.value:(axis?current/2:pct)+' %';
            text(c,value,b.x+b.w-20,baseline,25,143,C.text,true,'right');
        }else button(c,b,focus);
    });
}
module.exports={C,alertColors,open,openLabel,phases,faces,screens,confirmedDirection,model,directionLabel,drawDirection,distance,text,hero,map,profileText,preview,editor,editorDraw,button,cameraIcon,sampleFrame};
