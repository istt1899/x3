// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const EventEmitter = require('events');
const fields = ['statusGearboxDrive', 'DataPowerTrain2'];
const vehicleInformation = 'de.bmw.infrastructure.VehicleInformation';
const vehicleInformationInstance = '1';
const PARK_ONLY = 'Настройка доступна только в режиме P. Переключите селектор в P.';
const PARK_UNKNOWN = 'Настройка доступна только в режиме P. Ожидаю подтверждения положения селектора.';

function decode(field, value) {
    if (!value) return null;
    const gearbox = field === fields[0];
    const raw = value[gearbox ? 'statusActualStageDrive' : 'statusGearSelectionDrive'];
    if (raw === 'P' || raw === (gearbox ? 1 : 3)) return true;
    if (gearbox) {
        return ['R', 'N', 'D', 2, 3, 4].includes(raw) ? false : null;
    }
    return ['R', 'N', 1, 2].includes(raw) || (typeof raw === 'string' && /^_[1-9]$/.test(raw)) ||
        (Number.isInteger(raw) && raw >= 5 && raw <= 13) ? false : null;
}

function nativeTick(fn) {
    return new Promise((resolve, reject) => {
        setImmediate(() => {
            try { resolve(fn()); }
            catch (err) { reject(err); }
        });
    });
}

class BmwParkingBridge extends EventEmitter {
    constructor(builders) {
        super();
        this.builders = builders;
        this.session = null;
        this.state = null;
        this.cleanup = Promise.resolve();
    }

    _setState(state) {
        if (this.state === state) return;
        this.state = state;
        this.emit('change');
    }

    reason() {
        return this.state === true ? '' : this.state === false ? PARK_ONLY : PARK_UNKNOWN;
    }

    start() {
        if (this.session) return;
        const session = { available: false, values: new Map() };
        this.session = session;
        const active = () => this.session === session;
        const available = value => {
            const reported = value === true || value === 1;
            if (!active() || session.available === reported) return;
            session.available = reported;
            session.values.clear();
            this._setState(null);
        };
        session.ready = this.cleanup.then(async () => {
            if (!active()) return;
            const proxy = await nativeTick(() => this.builders.buildTypedProxy(vehicleInformation, vehicleInformationInstance));
            session.proxy = proxy;
            if (!active()) return;
            await nativeTick(() => proxy.init());
            if (!active()) return;
            // Some SDK versions expose availability on the wrapped BMW proxy.
            const availability = typeof proxy.subscribeToAvailability === 'function' ? proxy : proxy._someIpProxy;
            if (!availability || typeof availability.subscribeToAvailability !== 'function') return;
            await nativeTick(() => availability.subscribeToAvailability(available));
            if (!active()) return;
            if (typeof availability.isAvailable === 'function' && availability.isAvailable()) available(true);
            for (const field of fields) {
                if (!active()) return;
                await nativeTick(() => proxy[field].subscribe(value => {
                    if (!active() || !session.available) return;
                    session.values.set(field, decode(field, value));
                    const evidence = Array.from(session.values.values());
                    this._setState(evidence.includes(false) ? false : evidence.every(v => v === true) ? true : null);
                })).catch(() => { /* An MGU can offer only one of the notifiers. */ });
            }
        }).catch(() => { available(false); });
    }

    stop() {
        const session = this.session;
        if (!session) return;
        this.session = null;
        this._setState(null);
        this.cleanup = session.ready.then(() => {
            const proxy = session.proxy;
            if (!proxy) return;
            const lifecycle = typeof proxy.shutdown === 'function' ? proxy : proxy._someIpProxy;
            if (lifecycle && typeof lifecycle.shutdown === 'function') return nativeTick(() => lifecycle.shutdown());
        }).catch(() => {});
    }
}

module.exports = { BmwParkingBridge, PARK_ONLY, PARK_UNKNOWN };
