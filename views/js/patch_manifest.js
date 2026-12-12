const patchLevel = 34;

const dataMapping = [
    {
        src: "Fractured Space.exe",
        dest: "spacegame/Binaries/Win64/Fractured Space.exe",
        md5: "0deaabef64475286f2903c49d1a499bf",
        sha256: "db2250c7a29f7427215ac510ee9eb32c9d2bb89437eba8d9ef475e64ea7d4b01",
    },
    {
        src: "ClientConfig.json",
        dest: "spacegame/ClientConfig.json",
        md5: "f64b830ffe1d9dc6c553ddcf246dfb99",
        sha256: "0087a651ad5fbb235fa438b8d3a3f47cf2f6b11b3f88c528f82c48ccdc8d4b91",
    },
    {
        src: "startgame-script.js",
        dest: "spacegame/Content/UIResources/frontend/views/startgame/startgame-script.js",
        md5: "26e8ba2459da250bc88626077d4fbc40",
        sha256: "bac58eaa7f06a1b2401e5300e0141739055736bfb66d285e28b0096b83bcc1bb",
    },
    {
        src: "startgame-style.css",
        dest: "spacegame/Content/UIResources/frontend/views/startgame/startgame-style.css",
        md5: "e509d86542e15604ef9dfce07ecf8db6",
        sha256: "49e856f3667e0c22db18a8c864c62ae66f1e1e2940d0efb783955ea6e0460301",
    },
    {
        src: "gamemodes-config.js",
        dest: "spacegame/Content/UIResources/frontend/views/gamemodes/gamemodes-config.js",
        md5: "a41e869f83b0f1a668934f6f5031650d",
        sha256: "780991ec9a9da6a8a747e13db68c6187e05a171fd2d0e67fd11f630f7bd54576",
    },
    {
        src: "gamemodes-styles.css",
        dest: "spacegame/Content/UIResources/frontend/views/gamemodes/gamemodes-styles.css",
        md5: "2c1d43e5f093c3352d9dd473c4bf06fa",
        sha256: "745ef4828c7c7165b161105767f1baf8a4952f20de2da1ef359d3ecdb3630b73",
    },
    {
        src: "nsloctext.js",
        dest: "spacegame/Content/UIResources/frontend/data/translations/nsloctext.js",
        md5: "724d2ebd184a275f2c5bd7f5e0a53975",
        sha256: "0af5b738f6b2188c9ed82298ddc57b43cce30ce67eada31d305a21cf2e650684",
    },
    {
        src: "BP.pak",
        dest: "spacegame/Content/Paks/BP.pak",
        md5: "7731f91796ff07940ae4f465e1f656af",
        sha256: "7247a7f93dd938f8e0b9113b8cd6d0384a45b5b4bf5909a6e4b491e79f3b9033",
    },
    {
        src: "results-script.js",
        dest: "spacegame/Content/UIResources/frontend/views/results/results-script.js",
        md5: "ae49d5328aff3203908db7609c94427f",
        sha256: "ace5e5197f6779efd46531c0f08c6b2b7d963f3ee23533bcbea3c6ab7c710766",
    },
    {
        src: "hangar-script.js",
        dest: "spacegame/Content/UIResources/frontend/views/hangar/hangar-script.js",
        md5: "4f3007a550352f7294fb9c47af3f74a6",
        sha256: "b3290327dfa2c94af87a58aa13b3021706f5685f249edbcd1a34bbb40ff8eede",
    },
    {
        src: "BaseEngine.ini",
        dest: "Engine/Config/BaseEngine.ini",
        md5: "280bf6a1ea48fa3c536a7a3b20cc150c",
        sha256: "047690ae6ce7ba5c0c7a5c8ab5b786050f02f985f3f8958f4d66f85ad1223dd4",
    },
    {
        src: "images/gamemodes/legacy/charon-event.png",
        dest: "spacegame/Content/UIResources/frontend/views/gamemodes/images/legacy/charon-event.png",
        md5: "87d989de8907dadabe053c25186217e2",
        sha256: "cb7d6efe2c0682342dde1b87170fdc3b8c397b6d5a132563e205884cca2de198",
    },
    {
        src: "images/gamemodes/legacy/xmas-event.png",
        dest: "spacegame/Content/UIResources/frontend/views/gamemodes/images/legacy/xmas-event.png",
        md5: "8ca8a934bc4555c76223cc623171aa55",
        sha256: "d030283c97c009d8f1e1bf0db45cfa83c4840681a840ea45779309cc8644dcbf",
    },
    {
        src: "images/gamemodes/legacy/fog-event.png",
        dest: "spacegame/Content/UIResources/frontend/views/gamemodes/images/legacy/fog-event.png",
        md5: "6666818daff4ff9d99000333c7dcfc77",
        sha256: "4e05dc1edc0cc3fff0837ecd0f9582989488045e63be0e71a218432e7b04ae05",
    },
    {
        src: "BootstrapperPaks/Event_Charon.pak",
        dest: "spacegame/Content/BootstrapperPaks/Event_Charon.pak",
        md5: "23d61faaa36ecc3d7957ac602ff822b2",
        sha256: "df58934b92ef8daa37e82e47e0b9563ba6546215d95d790ba809eef5462f5ee1",
    },
    {
        src: "BootstrapperPaks/Event_Christmas.pak",
        dest: "spacegame/Content/BootstrapperPaks/Event_Christmas.pak",
        md5: "d86148802b48c12f7546fda8d851b813",
        sha256: "7de663defe674082b45a782b3d0cc6df676cf6567d0a845ee756e4d9c2e5340a",
    },
    {
        src: "spserver.exe",
        dest: "spacegame/Binaries/Win64/spserver.exe",
        md5: "9735d2a554ed29fe0b167608b22a557b",
        sha256: "0867f0d175a0ced06a25024a12efdd06cc5f80f72b00357e135b8c6c9febde73",
    }
];

// Folders (relative to the game folder) the patch may create. The patcher never creates any
// other folder: a dest whose folder is missing from the install is an error, since it means
// the install is broken or not the one we expect. List every new folder on its own, including
// new parents (both "spacegame/Content/New" and "spacegame/Content/New/Sub").
const createDirs = [
    "spacegame/Content/BootstrapperPaks",
];

module.exports = {
    patchLevel,
    dataMapping,
    createDirs
}