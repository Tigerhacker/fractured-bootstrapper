const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { shell, ipcRenderer } = require('electron')

const steam = require('./find-steam.js');
const { resolveGamePaths } = require('./game-folder.js');
const bootstrapperPaks = require('./bootstrapper-paks.js');

const patchManifest = require('./patch_manifest.js')
const dataMapping = patchManifest.dataMapping;

// Packaged: <install>/resources/data (electron-builder extraResources). Dev: <repo>/data
function dataDir() {
    const packaged = path.join(process.resourcesPath || '', 'data');
    if (process.resourcesPath && fs.existsSync(packaged)) return packaged;
    return path.join(__dirname, '..', '..', 'data');
}

function sha256File(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// Where each patched file goes in this install. Folders are never created: see resolveGamePath().
function resolveTargets(directory) {
    return resolveGamePaths(directory, dataMapping.map((v) => v.dest), { createDirs: patchManifest.createDirs });
}

function showMissingFolders(message, errors) {
    ipcRenderer.invoke("showMessageBox", {
        "title": " ",
        "type": "error",
        "message": message,
        "detail": `${errors.join("\n\n")}\n\nThe game install looks incomplete or damaged. Verify the game files in Steam (Properties > Installed Files), then try again.`
    });
}

// A shipped pak in BootstrapperPaks/ the user disabled (renamed to .pak.disabled) stays disabled.
function targetPath(v, paths) {
    const p = paths[v.dest];
    return p && bootstrapperPaks.isInFolder(v.dest) ? bootstrapperPaks.installPath(p) : p;
}

// Paks in BootstrapperPaks/ that the bootstrapper didn't install (mods, leftovers) can change
// gameplay or break online play; tell the user which ones are active and how to turn them off.
function warnExtraPaks(directory) {
    let extra = [];
    try { extra = bootstrapperPaks.extraEnabled(directory); } catch (e) { console.log(e); }
    if (!extra.length) return;
    ipcRenderer.invoke("showMessageBox", {
        "title": " ",
        "type": "warning",
        "message": `${extra.length} extra pak${extra.length === 1 ? '' : 's'} will be loaded`,
        "detail": `These files in ${bootstrapperPaks.FOLDER} were not installed by the bootstrapper:\n\n`
            + extra.map((p) => `${p.name}${p.modified ? ' (changed from the bootstrapper version)' : ''}`).join("\n")
            + `\n\nMods can change gameplay or stop the game from working online. Turn them off under "Extra paks", `
            + `or tick "Safe mode" there to start the game without any of them.`
    });
}

// Returns false (nothing copied) if a target folder is missing
function replaceFiles(directory) {
    const { paths, create, errors } = resolveTargets(directory);
    if (errors.length) {
        showMissingFolders("Patch not installed", errors);
        return false;
    }
    const src = dataDir();
    try {
        // Only the folders listed in patch_manifest.js createDirs, parents first
        create.forEach((d) => {
            if (!fs.existsSync(d)) fs.mkdirSync(d);
        });
        dataMapping.forEach((v) => {
            fs.copyFileSync(path.join(src, v.src), targetPath(v, paths));
        });
    }catch (e){
        alert("Patching failed: \n"+e)
        console.log(e);
    }
    return true;
}

function validateFiles(directory) {
    checkDirectXRedist()

    const { paths } = resolveTargets(directory);
    let errors = [];
    let valid = [];
    dataMapping.forEach((v) => {
        let hash = null;
        try {
            if (!paths[v.dest]) throw new Error(`No path for ${v.dest}`);
            hash = sha256File(targetPath(v, paths));
            if(hash != v.sha256){
                errors.push(v.dest);
            }else{
                valid.push(v.dest);
            }
        }catch (e){
            errors.push(v.dest);
            console.log(e);
        }
        console.log(v.dest, hash, v.sha256);
    });
    console.log(errors);
    console.log(valid);
    return [errors, valid];
}

function checkDirectXRedist(){
    // Only meaningful on Windows; Proton ships its own d3dx9
    if (process.platform !== 'win32') return;
    if (fs.existsSync('C:\\Windows\\system32\\D3DX9_43.dll')) {
        console.log("Detected DirectX End-User Runtimes (June 2010)")
    } else {
        // Handled in the main process: the page reloads right after an install, which
        // would otherwise discard the button click before it could open the link.
        ipcRenderer.invoke("promptDirectXRedist");
    }
}

function writeManifest(directory) {
    let manifestData = {
        version: patchManifest.patchLevel,
        status: "ok"
    };
    try {
        fs.writeFileSync(directory + '/bootlegger.json', JSON.stringify(manifestData));
    }catch (e){
        alert(`Error: Failed to write out ${path.join(directory, 'bootlegger.json')}`);
        return false;
    }

    return true;
}

function dirtyManifest(directory) {
    let manifestData = {
        version: patchManifest.patchLevel,
        status: "dirty"
    };
    fs.writeFileSync(directory + '/bootlegger.json', JSON.stringify(manifestData));
}

function readManifest(directory) {
    try {
        let manifestData = JSON.parse(fs.readFileSync(directory + '/bootlegger.json'));
        return manifestData.version;
    } catch (ex) {
        return "0";
    }
}

module.exports.install = function (callback) {
    steam((folder) => {
        let success = true;
        // alert("DEBUG ENABLED: FILES WILL NOT BE PATCHED")
        if (!replaceFiles(folder)) {
            callback(false);
            return;
        }
        const [errors, valid] = validateFiles(folder);
        if(errors.length > 0){
            ipcRenderer.invoke("showMessageBox", {
                "title": " ",
                "type": "error",
                "message": "Patch failed to install",
                "detail": `Failed to patch ${errors.length} of ${valid.length+errors.length} files\n\n${errors.join("\n")}\n\nMake sure the game is closed and try again`
            });
            success = false;
        }else{
            if (! writeManifest(folder)){
                success = false;
            }
        }
        if (success) warnExtraPaks(folder);
        callback(success);
    });
};

module.exports.validate = function (callback) {
    steam((folder) => {
        const folderErrors = resolveTargets(folder).errors;
        if (folderErrors.length) {
            showMissingFolders("Patch failed to validate", folderErrors);
            return;
        }
        const [errors, valid] = validateFiles(folder);
        if(errors.length > 0){
            ipcRenderer.invoke("showMessageBox", {
                "title": " ",
                "type": "error",
                "message": "Patch failed to validate",
                "detail": `${errors.length} mismatched files found (out of ${valid.length+errors.length} files\n\n${errors.join("\n")}\n\nYou should re-install the patch`
            });
        }else{
            ipcRenderer.invoke("showMessageBox", {
                "title": " ",
                "type": "info",
                "message": "Patch validated",
                "detail": `All ${valid.length} files match`
            });
        }
        warnExtraPaks(folder);
    });
};


module.exports.isInstalled = function (callback) {
    steam((folder) => {
        callback(patchManifest.patchLevel === readManifest(folder));
    });
};