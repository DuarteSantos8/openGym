import { REFERENCE_ATLAS_REVIEWED_ASSETS } from './reference-atlas-pins.mjs';

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

// Source-derived reference only. Left/right preserve the original catalogue.
// Functional joint centres, patient registration and muscle deformation are
// not supplied by these meshes and are intentionally not invented here.
// Keep source records separate from the independently reviewed asset pins.
// Each row carries the original digest, byte count and catalogue identity.
const assets = [
  ["bp3d-left-humerus", "93778ade2b3cefd8613f4c82aefaffd79bd6ec39c2c9c80e7475d597bab5c3a0", 74108, "FMA23131/BP9191/FJ3262"],
  ["bp3d-left-radius", "31b02926d64cb10cc19e515d64d870f0ec74a66960899e24448c6c627577aede", 13904, "FMA23465/BP9059/FJ3277"],
  ["bp3d-left-ulna", "5dde2ffec520badd06eec738721a6d994f0e76b8e98ed8b18c0026863dbde06a", 18124, "FMA23468/BP9070/FJ3286"],
  ["bp3d-left-biceps-short-head", "3fbb2bf6cce547d81d6e9e1e01b31f8349afa5f0891b843fcf85f3b5a84b8a57", 54304, "FMA37685/BP9153/FJ1512M"],
  ["bp3d-left-biceps-long-head", "688ced2f558b037479e10cea541a848941334bef0bee5f5f84ce90b902118428", 34824, "FMA37687/BP8816/FJ1478M"],
  ["bp3d-left-triceps-long-head", "c7283b712c50ef6d3f634204318ad070074f3bbf0e9851011679ed75ec8cc941", 37480, "FMA37700/BP8344/FJ1479M"],
  ["bp3d-left-triceps-medial-head", "5e91e31c8ad125a3644bd7b26e230588abf4f053a9f11c2fd2abd758c4823b5f", 21136, "FMA37696/BP8257/FJ1480M"],
  ["bp3d-left-triceps-lateral-head", "3055927fc208cb71d7b48d3b59865eb3edfc7ca34794a252f236833f70d1745d", 57204, "FMA37698/BP8525/FJ1477M"],
  ["bp3d-right-humerus", "49fd0111fd34835f96f402783e16b1a20ab864342ec107fb3eb6b2a7f188e1e2", 77592, "FMA23130/BP9206/FJ3368"],
  ["bp3d-right-radius", "1298a8fb15a5d3872540f1760ce3face29fbf767be3c373650822908ff095cc7", 14632, "FMA23464/BP8464/FJ3349"],
  ["bp3d-right-ulna", "f79521cc0a25a71e5f74765154c42150bd75261e94fbfda9c8ef0e15b6fccabe", 18284, "FMA23467/BP8233/FJ3391"],
  ["bp3d-right-biceps-short-head", "93af1aaae016e4201a58a26562d46a36d50f359c6fcb9c5fbe4e5b2ff81cc8d0", 54212, "FMA37684/BP5558/FJ1512"],
  ["bp3d-right-biceps-long-head", "4295e7a2d41ef018cf4fcaa43245be02bf3b8b29dba3b4ba4b0a3ea5706caa32", 35164, "FMA37686/BP5566/FJ1478"],
  ["bp3d-right-triceps-long-head", "918c7be042c159c16cee8a9ea3b96d4bc54267d60f7bcb94061ddf068173f03c", 37388, "FMA37699/BP5564/FJ1479"],
  ["bp3d-right-triceps-medial-head", "0cbb1f6f9b13fc0c0c066f022433e9131329ddbda976edaffbf45852bdfe9621", 21212, "FMA37695/BP5562/FJ1480"],
  ["bp3d-right-triceps-lateral-head", "2035c9a27b10bf849acaa4aa375da014171c067ca62ce438e3f47d0c18bb9d59", 57260, "FMA37697/BP5550/FJ1477"],
  ["bp3d-left-femur", "90ffe8415f973f8aa093385efe9dfb89339e185bf456379df23d025666099248", 59460, "FMA24475/BP9042/FJ3259"],
  ["bp3d-left-tibia", "164bc8b6b0981da6cb485fdbfc29f066d6719cd3898ce660eb2bcee84e4aaf74", 32560, "FMA24478/BP9202/FJ3282"],
  ["bp3d-left-fibula", "26e2657ae0ba10a7b147812aa20298c0ec4b76c59859f1777acd06aa96caf410", 21880, "FMA24481/BP8251/FJ3260"],
  ["bp3d-left-patella", "a0cab4f431deac883272aff7415adea84da46dbb148d9ee66e7931c9e3157b02", 7464, "FMA24487/BP8378/FJ3275"],
  ["bp3d-left-rectus-femoris", "0352168c8b21011a776c0c9f239386f0041f446bb737541530a6cc6946e661f0", 115268, "FMA38929/BP8094/FJ1433M"],
  ["bp3d-left-vastus-lateralis", "4f1fabf7e2a41c6c75d93593cfb9e8be32893107b1c3c6224f22d012c5a6c437", 136828, "FMA38931/BP8754/FJ1442M"],
  ["bp3d-left-semitendinosus", "80d135bfedb9d1878ea8c96ae9f3560e6a331da9e2b4da4a1c91ae767f366c6e", 60984, "FMA22359/BP9066/FJ1436M"],
  ["bp3d-left-biceps-femoris-long-head", "d1b5c5389536f96e80da9794a82a568a9586d797988619c5a2b519b3539b2462", 100100, "FMA45889/BP8331/FJ1395M"],
  ["bp3d-right-femur", "ed8cdc8ed94043143bece109d43eb88d7a1882042f100c4b451008a5397ffbeb", 57680, "FMA24474/BP8920/FJ3365"],
  ["bp3d-right-tibia", "37b53b927c919c19c8d927d157ccccd4c0388a9cb47721a41a2deea0693bbc36", 31844, "FMA24477/BP8031/FJ3387"],
  ["bp3d-right-fibula", "270a724e661f1213a75e9d486e28346c4e334d78cb8dc9ad5e6abb29eb7e6986", 22376, "FMA24480/BP8009/FJ3366"],
  ["bp3d-right-patella", "d7c0d4e2b3b3e4648ca5268d0730d850acf5261cf44cfab71947f52a1951db65", 7396, "FMA24486/BP8390/FJ3381"],
  ["bp3d-right-rectus-femoris", "4898f4db137cb5e6183e7d05f8900e60512a619a69af6187670846b31415282d", 115276, "FMA38928/BP5598/FJ1433"],
  ["bp3d-right-vastus-lateralis", "c34af8f51839a4313e23ec96b5168ee4039b1f6b254250ac87bb9ce1ba8bc0a1", 136860, "FMA38930/BP5602/FJ1442"],
  ["bp3d-right-semitendinosus", "2b997a315f1690450847f3e64b2e791dfc6fe170542a26d8749e9ff57048db05", 61084, "FMA22358/BP4991/FJ1436"],
  ["bp3d-right-biceps-femoris-long-head", "afbe9b7c876d5e1ccc780304e3c24ab4f4573b61fb1244503ed2ea74116dbb4d", 100128, "FMA45888/BP5575/FJ1395"],
].map(([id, sha256, bytes, assetId]) => ({
  id, path: `assets/anatomy/bodyparts3d-4-0/${id}.glb`, sha256, bytes,
  metersPerUnit: 1, side: id.split('-')[1], parent: null, lod: 0,
  source: {
    assetId,
    path: `isa_BP3D_4.0_obj_99/${assetId.split('/').at(-1)}.obj`,
    url: "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
    version: "4.0 (2013-06-19), ISA obj_99",
  },
  license: {
    "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
    "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
    "id": "CC-BY-4.0"
  },
}));

function region(jointId, side, bounds, rows) {
  const label = side[0].toUpperCase() + side.slice(1) + ' ' + jointId;
  const structures = rows.map(([id, kind, name]) => ({
    id, assetId: id, kind, label: name,
    description: kind === 'bone'
      ? `${name}. Use Show only selected to see this bone clearly, or turn on Muscles to explore nearby structures.`
      : `${name}. Use the Bones layer to see its position in the ${jointId} reference. This static view does not measure muscle activity.`,
    sourceUrl: "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README_e.html",
  }));
  return { id: side + '-' + jointId, jointId, label, side,
    assetIds: structures.map(item => item.id), bounds, structures };
}

const regions = [
  region("elbow", "left", {"max": [0.27914300560951233, 1.339419960975647, 0.127251997590065], "min": [0.1346909999847412, 0.8050159811973572, 0.018759600818157196]}, [
    ["bp3d-left-humerus", "bone", "Left humerus"],
    ["bp3d-left-radius", "bone", "Left radius"],
    ["bp3d-left-ulna", "bone", "Left ulna"],
    ["bp3d-left-biceps-short-head", "muscle", "Short head of left biceps brachii"],
    ["bp3d-left-biceps-long-head", "muscle", "Long head of left biceps brachii"],
    ["bp3d-left-triceps-long-head", "muscle", "Long head of left triceps brachii"],
    ["bp3d-left-triceps-medial-head", "muscle", "Medial head of left triceps brachii"],
    ["bp3d-left-triceps-lateral-head", "muscle", "Lateral head of left triceps brachii"],
  ]),
  region("elbow", "right", {"max": [-0.1346909999847412, 1.339419960975647, 0.12690800428390503], "min": [-0.2795349955558777, 0.8051729798316956, 0.018759500235319138]}, [
    ["bp3d-right-humerus", "bone", "Right humerus"],
    ["bp3d-right-radius", "bone", "Right radius"],
    ["bp3d-right-ulna", "bone", "Right ulna"],
    ["bp3d-right-biceps-short-head", "muscle", "Short head of right biceps brachii"],
    ["bp3d-right-biceps-long-head", "muscle", "Long head of right biceps brachii"],
    ["bp3d-right-triceps-long-head", "muscle", "Long head of right triceps brachii"],
    ["bp3d-right-triceps-medial-head", "muscle", "Medial head of right triceps brachii"],
    ["bp3d-right-triceps-lateral-head", "muscle", "Lateral head of right triceps brachii"],
  ]),
  region("knee", "left", {"max": [0.15963299572467804, 0.8711040019989014, 0.15246599912643433], "min": [0.026935700327157974, -0.025190599262714386, 0.018309500068426132]}, [
    ["bp3d-left-femur", "bone", "Left femur"],
    ["bp3d-left-tibia", "bone", "Left tibia"],
    ["bp3d-left-fibula", "bone", "Left fibula"],
    ["bp3d-left-patella", "bone", "Left patella"],
    ["bp3d-left-rectus-femoris", "muscle", "Left rectus femoris"],
    ["bp3d-left-vastus-lateralis", "muscle", "Left vastus lateralis"],
    ["bp3d-left-semitendinosus", "muscle", "Left semitendinosus"],
    ["bp3d-left-biceps-femoris-long-head", "muscle", "Long head of left biceps femoris"],
  ]),
  region("knee", "right", {"max": [-0.026935800909996033, 0.8711040019989014, 0.15246599912643433], "min": [-0.15963199734687805, -0.025279900059103966, 0.01830960065126419]}, [
    ["bp3d-right-femur", "bone", "Right femur"],
    ["bp3d-right-tibia", "bone", "Right tibia"],
    ["bp3d-right-fibula", "bone", "Right fibula"],
    ["bp3d-right-patella", "bone", "Right patella"],
    ["bp3d-right-rectus-femoris", "muscle", "Right rectus femoris"],
    ["bp3d-right-vastus-lateralis", "muscle", "Right vastus lateralis"],
    ["bp3d-right-semitendinosus", "muscle", "Right semitendinosus"],
    ["bp3d-right-biceps-femoris-long-head", "muscle", "Long head of right biceps femoris"],
  ]),
];

const candidate = {
  "id": "bodyparts3d-4-0-regions-v1",
  manifest: { version: 1, assets },
  regions,
  "source": {
    "title": "BodyParts3D 4.0 — original dataset and catalogue",
    "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README_e.html",
    "licenseUrl": "https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html",
    "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
    "notice": "Generic anatomical reference for elbow and knee structure. Camera tracking is paused in Study. This is not a scan of your body, a measurement of muscle activity, or a clinical assessment."
  },
  "qualification": {
    "engineering": "Source identity, licence evidence, geometry preservation and exact output bytes checked.",
    "anatomicalExpertReview": "pending",
    "clinicalValidation": "not performed",
    "liveRegistration": "held: no reviewed source joint frames"
  },
  "budgets": {
    "maxRegionAssets": 8,
    "maxRegionTriangles": 27000,
    "maxRegionTransferBytes": 550000,
    "maxRegionGeometryBytes": 550000,
    "maxDevicePixelRatio": 1.5
  }
};
export const REFERENCE_ATLAS_RELEASE = freeze({
  ...candidate, reviewedAssets: REFERENCE_ATLAS_REVIEWED_ASSETS,
});

// The optional live adapter can be qualified with authored joint frames later.
// Empty bindings keep this real pack out of the camera overlay by default.
export const REFERENCE_ATLAS_LIVE_BINDINGS = Object.freeze([]);
