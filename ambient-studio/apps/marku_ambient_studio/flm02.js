'use strict';

// FLM02 channel layout and timed routine from MIT-licensed Ambient Config.
// https://github.com/cauliflowermossgrape/idrive7-apps/blob/23e128fc4c92d7803ba6daf32ef7c543de31a1d7/apps/ambient_config/strobe.js
const targets = [0x43, 0x44];
const did = [0xD6, 0xDB];
const size = 15;
const length = 3 + size * 5;
const setting = 'studioFlm02';

function channels(reply) {
    if (!reply || reply[0] !== 0x62 || reply.length < length) return null;
    return Array.from({ length: size }, (_, i) => {
        const offset = 3 + i * 5;
        const pwm = reply[offset];
        const current = (reply[offset + 1] << 8) | reply[offset + 2];
        if (pwm <= 100 && current < 65535) return { pwm, current };
        return null;
    });
}

function learnedChannels(dark, first, second, released) {
    return dark.map((before, i) => {
        const a = first[i], b = second[i], after = released[i];
        if (!before || before.pwm || before.current || !after || after.pwm || after.current ||
            !a || !a.current || !a.pwm || !b || !b.current || !b.pwm) return null;
        return { channel: i + 1, pwm: Math.min(a.pwm, b.pwm) };
    }).filter(Boolean);
}

function valid(profile) {
    return Array.isArray(profile) && profile.length === targets.length &&
        profile.every((side) => Array.isArray(side) && side.length > 0 && side.length <= size &&
            side.every((entry) => entry && Number.isInteger(entry.channel) && entry.channel >= 1 &&
                entry.channel <= size && Number.isInteger(entry.pwm) && entry.pwm > 0 && entry.pwm <= 100) &&
            new Set(side.map((entry) => entry.channel)).size === side.length);
}

module.exports = { targets, did, length, setting, channels, learnedChannels, valid };
