// Engineering admission pins checked against exact local GLB bytes and the
// source-preservation evidence on 2026-12-13. These are independent literal
// records, not a runtime clone of a caller-provided manifest. This does not
// constitute anatomical expert approval or clinical qualification.
function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
export const REFERENCE_ATLAS_REVIEWED_ASSETS = freeze([
  {
    "id": "bp3d-left-humerus",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-humerus.glb",
    "sha256": "93778ade2b3cefd8613f4c82aefaffd79bd6ec39c2c9c80e7475d597bab5c3a0",
    "bytes": 74108,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA23131/BP9191/FJ3262",
      "path": "isa_BP3D_4.0_obj_99/FJ3262.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-radius",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-radius.glb",
    "sha256": "31b02926d64cb10cc19e515d64d870f0ec74a66960899e24448c6c627577aede",
    "bytes": 13904,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA23465/BP9059/FJ3277",
      "path": "isa_BP3D_4.0_obj_99/FJ3277.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-ulna",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-ulna.glb",
    "sha256": "5dde2ffec520badd06eec738721a6d994f0e76b8e98ed8b18c0026863dbde06a",
    "bytes": 18124,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA23468/BP9070/FJ3286",
      "path": "isa_BP3D_4.0_obj_99/FJ3286.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-biceps-short-head",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-biceps-short-head.glb",
    "sha256": "3fbb2bf6cce547d81d6e9e1e01b31f8349afa5f0891b843fcf85f3b5a84b8a57",
    "bytes": 54304,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA37685/BP9153/FJ1512M",
      "path": "isa_BP3D_4.0_obj_99/FJ1512M.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-biceps-long-head",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-biceps-long-head.glb",
    "sha256": "688ced2f558b037479e10cea541a848941334bef0bee5f5f84ce90b902118428",
    "bytes": 34824,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA37687/BP8816/FJ1478M",
      "path": "isa_BP3D_4.0_obj_99/FJ1478M.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-triceps-long-head",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-triceps-long-head.glb",
    "sha256": "c7283b712c50ef6d3f634204318ad070074f3bbf0e9851011679ed75ec8cc941",
    "bytes": 37480,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA37700/BP8344/FJ1479M",
      "path": "isa_BP3D_4.0_obj_99/FJ1479M.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-triceps-medial-head",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-triceps-medial-head.glb",
    "sha256": "5e91e31c8ad125a3644bd7b26e230588abf4f053a9f11c2fd2abd758c4823b5f",
    "bytes": 21136,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA37696/BP8257/FJ1480M",
      "path": "isa_BP3D_4.0_obj_99/FJ1480M.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-triceps-lateral-head",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-triceps-lateral-head.glb",
    "sha256": "3055927fc208cb71d7b48d3b59865eb3edfc7ca34794a252f236833f70d1745d",
    "bytes": 57204,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA37698/BP8525/FJ1477M",
      "path": "isa_BP3D_4.0_obj_99/FJ1477M.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-humerus",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-humerus.glb",
    "sha256": "49fd0111fd34835f96f402783e16b1a20ab864342ec107fb3eb6b2a7f188e1e2",
    "bytes": 77592,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA23130/BP9206/FJ3368",
      "path": "isa_BP3D_4.0_obj_99/FJ3368.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-radius",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-radius.glb",
    "sha256": "1298a8fb15a5d3872540f1760ce3face29fbf767be3c373650822908ff095cc7",
    "bytes": 14632,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA23464/BP8464/FJ3349",
      "path": "isa_BP3D_4.0_obj_99/FJ3349.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-ulna",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-ulna.glb",
    "sha256": "f79521cc0a25a71e5f74765154c42150bd75261e94fbfda9c8ef0e15b6fccabe",
    "bytes": 18284,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA23467/BP8233/FJ3391",
      "path": "isa_BP3D_4.0_obj_99/FJ3391.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-biceps-short-head",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-biceps-short-head.glb",
    "sha256": "93af1aaae016e4201a58a26562d46a36d50f359c6fcb9c5fbe4e5b2ff81cc8d0",
    "bytes": 54212,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA37684/BP5558/FJ1512",
      "path": "isa_BP3D_4.0_obj_99/FJ1512.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-biceps-long-head",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-biceps-long-head.glb",
    "sha256": "4295e7a2d41ef018cf4fcaa43245be02bf3b8b29dba3b4ba4b0a3ea5706caa32",
    "bytes": 35164,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA37686/BP5566/FJ1478",
      "path": "isa_BP3D_4.0_obj_99/FJ1478.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-triceps-long-head",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-triceps-long-head.glb",
    "sha256": "918c7be042c159c16cee8a9ea3b96d4bc54267d60f7bcb94061ddf068173f03c",
    "bytes": 37388,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA37699/BP5564/FJ1479",
      "path": "isa_BP3D_4.0_obj_99/FJ1479.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-triceps-medial-head",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-triceps-medial-head.glb",
    "sha256": "0cbb1f6f9b13fc0c0c066f022433e9131329ddbda976edaffbf45852bdfe9621",
    "bytes": 21212,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA37695/BP5562/FJ1480",
      "path": "isa_BP3D_4.0_obj_99/FJ1480.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-triceps-lateral-head",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-triceps-lateral-head.glb",
    "sha256": "2035c9a27b10bf849acaa4aa375da014171c067ca62ce438e3f47d0c18bb9d59",
    "bytes": 57260,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA37697/BP5550/FJ1477",
      "path": "isa_BP3D_4.0_obj_99/FJ1477.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-femur",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-femur.glb",
    "sha256": "90ffe8415f973f8aa093385efe9dfb89339e185bf456379df23d025666099248",
    "bytes": 59460,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA24475/BP9042/FJ3259",
      "path": "isa_BP3D_4.0_obj_99/FJ3259.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-tibia",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-tibia.glb",
    "sha256": "164bc8b6b0981da6cb485fdbfc29f066d6719cd3898ce660eb2bcee84e4aaf74",
    "bytes": 32560,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA24478/BP9202/FJ3282",
      "path": "isa_BP3D_4.0_obj_99/FJ3282.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-fibula",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-fibula.glb",
    "sha256": "26e2657ae0ba10a7b147812aa20298c0ec4b76c59859f1777acd06aa96caf410",
    "bytes": 21880,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA24481/BP8251/FJ3260",
      "path": "isa_BP3D_4.0_obj_99/FJ3260.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-patella",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-patella.glb",
    "sha256": "a0cab4f431deac883272aff7415adea84da46dbb148d9ee66e7931c9e3157b02",
    "bytes": 7464,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA24487/BP8378/FJ3275",
      "path": "isa_BP3D_4.0_obj_99/FJ3275.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-rectus-femoris",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-rectus-femoris.glb",
    "sha256": "0352168c8b21011a776c0c9f239386f0041f446bb737541530a6cc6946e661f0",
    "bytes": 115268,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA38929/BP8094/FJ1433M",
      "path": "isa_BP3D_4.0_obj_99/FJ1433M.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-vastus-lateralis",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-vastus-lateralis.glb",
    "sha256": "4f1fabf7e2a41c6c75d93593cfb9e8be32893107b1c3c6224f22d012c5a6c437",
    "bytes": 136828,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA38931/BP8754/FJ1442M",
      "path": "isa_BP3D_4.0_obj_99/FJ1442M.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-semitendinosus",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-semitendinosus.glb",
    "sha256": "80d135bfedb9d1878ea8c96ae9f3560e6a331da9e2b4da4a1c91ae767f366c6e",
    "bytes": 60984,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA22359/BP9066/FJ1436M",
      "path": "isa_BP3D_4.0_obj_99/FJ1436M.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-left-biceps-femoris-long-head",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-left-biceps-femoris-long-head.glb",
    "sha256": "d1b5c5389536f96e80da9794a82a568a9586d797988619c5a2b519b3539b2462",
    "bytes": 100100,
    "metersPerUnit": 1,
    "side": "left",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA45889/BP8331/FJ1395M",
      "path": "isa_BP3D_4.0_obj_99/FJ1395M.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-femur",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-femur.glb",
    "sha256": "ed8cdc8ed94043143bece109d43eb88d7a1882042f100c4b451008a5397ffbeb",
    "bytes": 57680,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA24474/BP8920/FJ3365",
      "path": "isa_BP3D_4.0_obj_99/FJ3365.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-tibia",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-tibia.glb",
    "sha256": "37b53b927c919c19c8d927d157ccccd4c0388a9cb47721a41a2deea0693bbc36",
    "bytes": 31844,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA24477/BP8031/FJ3387",
      "path": "isa_BP3D_4.0_obj_99/FJ3387.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-fibula",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-fibula.glb",
    "sha256": "270a724e661f1213a75e9d486e28346c4e334d78cb8dc9ad5e6abb29eb7e6986",
    "bytes": 22376,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA24480/BP8009/FJ3366",
      "path": "isa_BP3D_4.0_obj_99/FJ3366.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-patella",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-patella.glb",
    "sha256": "d7c0d4e2b3b3e4648ca5268d0730d850acf5261cf44cfab71947f52a1951db65",
    "bytes": 7396,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA24486/BP8390/FJ3381",
      "path": "isa_BP3D_4.0_obj_99/FJ3381.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-rectus-femoris",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-rectus-femoris.glb",
    "sha256": "4898f4db137cb5e6183e7d05f8900e60512a619a69af6187670846b31415282d",
    "bytes": 115276,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA38928/BP5598/FJ1433",
      "path": "isa_BP3D_4.0_obj_99/FJ1433.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-vastus-lateralis",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-vastus-lateralis.glb",
    "sha256": "c34af8f51839a4313e23ec96b5168ee4039b1f6b254250ac87bb9ce1ba8bc0a1",
    "bytes": 136860,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA38930/BP5602/FJ1442",
      "path": "isa_BP3D_4.0_obj_99/FJ1442.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-semitendinosus",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-semitendinosus.glb",
    "sha256": "2b997a315f1690450847f3e64b2e791dfc6fe170542a26d8749e9ff57048db05",
    "bytes": 61084,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA22358/BP4991/FJ1436",
      "path": "isa_BP3D_4.0_obj_99/FJ1436.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  },
  {
    "id": "bp3d-right-biceps-femoris-long-head",
    "path": "assets/anatomy/bodyparts3d-4-0/bp3d-right-biceps-femoris-long-head.glb",
    "sha256": "afbe9b7c876d5e1ccc780304e3c24ab4f4573b61fb1244503ed2ea74116dbb4d",
    "bytes": 100128,
    "metersPerUnit": 1,
    "side": "right",
    "parent": null,
    "lod": 0,
    "source": {
      "assetId": "FMA45888/BP5575/FJ1395",
      "path": "isa_BP3D_4.0_obj_99/FJ1395.obj",
      "url": "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/isa_BP3D_4.0_obj_99.zip",
      "version": "4.0 (2013-06-19), ISA obj_99"
    },
    "license": {
      "attribution": "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International",
      "changes": "Converted original OBJ triangles to self-contained GLB2; rotated to Y-up metres; generated normals and display materials. No added decimation or patient fitting.",
      "id": "CC-BY-4.0"
    }
  }
]);
