// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const linker = require('./upstream/oap_link');
const builtins = require('module').builtinModules;

// Keep this independent of mgu-app.json so a new SDK alias must be verified
// against ID7 before updating the fixture. The app itself is never executed.
const DONOR = `(function(){function r(){}return r})()({
    1:[function(){},{
        "oap-sdk/src/core/OnlineApp.js":2,
        "oap-sdk/src/logging/logging":3,
        "oap-sdk/src/someip/someipBuilders":4
    }],
    2:[function(){},{}],
    3:[function(){},{}],
    4:[function(){},{}]
},{},[1]);`;

function mkdirp(dir) {
    if (fs.existsSync(dir)) return;
    mkdirp(path.dirname(dir));
    fs.mkdirSync(dir);
}

// Node 8 has no fs.rmSync. The caller only removes its own mkdtemp tree.
function removeTree(file) {
    if (!fs.lstatSync(file).isDirectory()) {
        fs.unlinkSync(file);
        return;
    }
    fs.readdirSync(file).forEach(name => removeTree(path.join(file, name)));
    fs.rmdirSync(file);
}

function checkImportSyntax(source, modules) {
    modules.forEach(name => {
        const code = fs.readFileSync(path.join(source, name), 'utf8');
        // The unit linker binds only require('name'). Other spellings fall
        // through to Node, where builtins still resolve but OAP imports don't.
        const imports = /\brequire\s*\(\s*(['"`])([^'"`\r\n]+)\1\s*\)/g;
        let match;
        while ((match = imports.exec(code)) !== null) {
            const dependency = match[2];
            if (match[0] !== "require('" + dependency + "')" && builtins.indexOf(dependency) < 0) {
                throw new Error(name + ' must use require(\'' + dependency + '\') for OAP linking');
            }
        }
    });
}

function verifySourceArchive(bytes, oapLinker = linker) {
    const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'strelka-link-'));
    try {
        const source = path.join(scratch, 'source');
        const donor = path.join(scratch, 'fixture-donor.js');
        const output = path.join(scratch, 'linked.tgz');
        const seen = new Set();
        oapLinker.untar(bytes).forEach(member => {
            const name = member.name;
            if (/[\\:\x00-\x1f]/.test(name) ||
                name.split('/').some(part => part === '' || part === '.' || part === '..') || seen.has(name)) {
                throw new Error('invalid or duplicate source archive member: ' + JSON.stringify(name));
            }
            seen.add(name);
            const file = path.join(source, name);
            mkdirp(path.dirname(file));
            fs.writeFileSync(file, member.data);
        });
        checkImportSyntax(source, oapLinker.readManifest(source).modules);
        fs.writeFileSync(donor, DONOR);
        const result = oapLinker.build(source, output, { donors: [donor], epoch: 1700000000, workDir: scratch });
        if (!oapLinker.untar(fs.readFileSync(output)).some(member => /(?:^|\/)javascript\/app\.js$/.test(member.name))) {
            throw new Error('linked OAP archive has no application entry');
        }
        return result;
    } finally {
        removeTree(scratch);
    }
}

module.exports = verifySourceArchive;

if (require.main === module) {
    try {
        const args = process.argv.slice(2);
        if (args.length < 1 || args.length > 2) throw new Error('usage: verify-oap-source.js SOURCE.tgz [oap_link.js]');
        const result = verifySourceArchive(fs.readFileSync(args[0]), args[1] ? require(path.resolve(args[1])) : linker);
        console.log('PASS OAP source linking on Node ' + process.version + ': ' + result.id + '@' + result.version +
            ' (' + result.moduleCount + ' modules)');
    } catch (error) {
        console.error('OAP source linking: ' + error.message);
        process.exitCode = 1;
    }
}
