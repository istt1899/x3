'use strict';

const { flashLengths, intervals, orderNames } = require('./headlight-preview');

// Gesture timing and the held-lever stop from MIT-licensed Ambient Config.
// https://github.com/cauliflowermossgrape/idrive7-apps/blob/f33d330/apps/ambient_config/lever.js
// The signal follows both the flasher and the headlights' own pulses.
const ARM_MS = 1000, PULSE_MS = 1500, GAP_MS = 1200, PULLS = 3, COOL_MS = 2000, HOLD_MS = 2000;

/* The signal's value: true on, false off, null not known (names or wire numbers). */
const beamOf = (v) => (v === 'EIN' || v === 1 ? true : v === 'AUS' || v === 0 ? false : null);

class Lever {
    constructor() { this.offAt = null; this.onAt = null; this.pull = false; this.count = 0; this.lastEnd = null; this.coolUntil = 0; }

    beam(on, t) {
        if (on === null) { this.offAt = null; this.onAt = null; this.count = 0; return false; }
        if (!on) {
            if (this.onAt !== null) {
                const counts = this.pull && t - this.onAt <= PULSE_MS && t >= this.coolUntil;
                this.count = counts ? this.count + 1 : 0;
                this.lastEnd = counts ? t : null;
                this.onAt = null;
            }
            if (this.offAt === null) this.offAt = t;
            if (this.count >= PULLS) { this.count = 0; return true; }
            return false;
        }
        if (this.onAt === null) {
            this.onAt = t;
            // the next pull of a set, or the first one after the beam was off long enough
            const next = this.count > 0 && this.lastEnd !== null && t - this.lastEnd <= GAP_MS;
            if (!next) this.count = 0;
            this.pull = next || (this.offAt !== null && t - this.offAt >= ARM_MS);
            this.offAt = null;
        }
        return false;
    }

    cool(t) { this.coolUntil = t + COOL_MS; this.count = 0; }

    flashing(on, t) {
        if (!this.run) this.run = { from: null, longest: 0, fired: false };
        const run = this.run;
        if (on !== true) {
            if (run.from !== null && !run.fired) run.longest = Math.max(run.longest, t - run.from);
            run.from = null;
            run.fired = false;
            return false;
        }
        if (run.from === null) run.from = t;
        if (run.fired || t - run.from < Math.max(HOLD_MS, 3 * run.longest)) return false;
        run.fired = true;
        return true;
    }
}

const freshMs = 550;
const key = 'studioLever';

// The native watch can resolve with an error when the provider is still
// starting. Retire a failed generation before retrying. Never replay a gesture.
function vehicleWatch(signals, iface, handlers, log, opts) {
    let generation = 0, current = null, pending = Promise.resolve(), retry;
    function restart() {
        clearTimeout(retry);
        const id = ++generation;
        opts.onAvailability(false);
        pending = pending.then(async () => {
            if (current && current.shutdown) await current.shutdown();
            current = null;
            for (let attempt = 0; attempt < 4 && id === generation; attempt++) {
                const gated = {};
                let active = true;
                const guard = (fn) => (...args) => { if (active && id === generation) fn(...args); };
                Object.keys(handlers).forEach((key) => { gated[key] = guard(handlers[key]); });
                try {
                    current = await signals.watch(iface, '1', gated, log,
                        { ...opts, onAvailability: guard(opts.onAvailability) });
                    if (!current || !current.error) return current;
                } catch (e) { log.warn('strobe signal: ' + e.message); }
                active = false;
                if (current && current.shutdown) await current.shutdown();
                current = null;
                if (id !== generation) return;
                opts.onAvailability(false);
                if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 1000 << attempt));
            }
            if (id === generation) {
                log.warn('strobe: retrying subscription for ' + iface);
                retry = setTimeout(() => {
                    if (id === generation) restart().catch(e => log.warn('strobe: ' + e.message));
                }, 30000);
            }
        });
        return pending;
    }
    return { restart };
}

function watchLever({ settings, signals, headlights, log, now = Date.now }) {
    let lever = new Lever(), sampledAt = -Infinity, beam = null;
    let subscribed = false, wasFlashing = false;
    const clear = () => {
        lever = new Lever();
        beam = null;
        sampledAt = -Infinity;
        subscribed = false;
        wasFlashing = false;
    };
    const enabled = () => settings.get(key) === true;
    const signal = () => now() >= sampledAt && (subscribed || now() - sampledAt <= freshMs) ? beam : null;
    const pollWhen = () => {
        const state = headlights.status();
        return enabled() || state.learning || (state.flashing && !state.restoring);
    };
    settings.onChange((changed) => {
        if (changed !== key) return;
        clear();
        if (!enabled()) headlights.stop('Запуск рычагом выключен');
    });
    const watching = vehicleWatch(signals, 'de.bmw.infotainment.vehicle.Vehicle2', {
        statusLightStatus: (value, at = now(), notifies = false) => {
            const time = now();
            if (at < sampledAt || at > time || time - at > freshMs) return;
            const stale = at - sampledAt > freshMs && !(subscribed && notifies);
            sampledAt = at;
            subscribed = notifies;
            beam = beamOf(value && value.statusMainBeam_headlightFlasher);
            if (stale) lever = new Lever();
            const state = headlights.status();
            if (state.flashing && !state.restoring) {
                wasFlashing = true;
                if (lever.flashing(beam, at)) {
                    log.info('strobe: остановка удержанием рычага');
                    headlights.stop('Рычаг дальнего света');
                }
                return;
            }
            if (wasFlashing) {
                wasFlashing = false;
                lever = new Lever();
                lever.cool(at);
            }
            if (!enabled() || state.blocked || state.busy || state.recovery) {
                // Discard any partial input, but keep the cooldown from our flashes.
                lever.beam(null, at);
                return;
            }
            if (!lever.beam(beam, at)) return;
            lever.cool(at);
            const options = strobeProgram(settings);
            if (options.mode === 3) { headlights.screenMode(); return; }
            log.info('strobe: три моргания распознаны');
            void headlights.start({ ...options, source: 'lever' });
        },
    }, log, { pollMs: 100, pollWhen, onAvailability: (online) => { if (!online) clear(); } }).restart();
    watching.catch((error) => log.warn('strobe lever: ' + error.message));
    return { signal, watching, clear };
}

const defaults = { mode: 0, flash: 1, rate: 1, burst: 2, order: 0, fog: false };
const setting = 'studioStrobe';
const inRange = (value, start, end) => Number.isInteger(value) && value >= start && value <= end;
function strobePrefs(settings) {
    const value = settings.get(setting) || {};
    return {
        mode: inRange(value.mode, 0, 3) ? value.mode : defaults.mode,
        flash: inRange(value.flash, 0, flashLengths.length - 1) ? value.flash : defaults.flash,
        rate: inRange(value.rate, 0, intervals.length - 1) ? value.rate : defaults.rate,
        burst: inRange(value.burst, 1, 3) ? value.burst : defaults.burst,
        order: inRange(value.order, 0, orderNames.length - 1) ? value.order : defaults.order,
        fog: value.fog === true,
    };
}

function strobeProgram(settings) {
    const { mode, flash, rate, burst, fog } = strobePrefs(settings);
    return { mode, flashMs: flashLengths[flash], every: intervals[rate], burst, fog };
}

module.exports = { vehicleWatch, watchLever, strobePrefs, strobeProgram, defaults, setting, key };
