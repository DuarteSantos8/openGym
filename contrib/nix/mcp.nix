{
  lib,
  buildNpmPackage,
  nodejs_26,
  makeWrapper,
  importNpmLock,
  version,
}:

buildNpmPackage rec {
  pname = "opengym-mcp";
  inherit version;

  src = ./../../mcp;

  # The MCP server reads shared domain helpers from the sibling frontend/src/lib; include them.
  frontendSrc = ./../../frontend;
  # ...and a few api modules: the settings schema (settings-tools.js), the connector origin
  # check (http.js) and api/domain (the streak rules, the plan generator).
  apiSrc = ./../../api;

  nodejs = nodejs_26;

  npmDeps = importNpmLock { npmRoot = src; };
  npmConfigHook = importNpmLock.npmConfigHook;

  dontNpmBuild = true;

  nativeBuildInputs = [ makeWrapper ];

  installPhase = ''
    runHook preInstall
    mkdir -p $out/lib/opengym-mcp
    cp -r node_modules $out/lib/opengym-mcp/
    cp -r src $out/lib/opengym-mcp/

    # The MCP server imports shared training/domain helpers from ../../frontend/src/lib
    # (history, exercises, muscles, onerm, progression, workout-model, format, …). They are
    # resolved relative to $out/lib/opengym-mcp/src, so they must sit at $out/lib/frontend/src/lib.
    mkdir -p $out/lib/frontend/src
    cp $frontendSrc/package.json $out/lib/frontend/package.json
    cp -r $frontendSrc/src/lib $out/lib/frontend/src/lib

    # The same for ../../api: each beside its package.json, so node reads them as ES modules.
    mkdir -p $out/lib/api
    cp $apiSrc/package.json $apiSrc/connector-origin.js $apiSrc/settings-schema.js $out/lib/api/
    cp -r $apiSrc/domain $out/lib/api/domain

    mkdir -p $out/bin
    makeWrapper ${nodejs_26}/bin/node $out/bin/opengym-mcp \
      --add-flags "$out/lib/opengym-mcp/src/index.js"
    runHook postInstall
  '';

  meta = with lib; {
    description = "openGym MCP server: stdio and HTTP bridge for LLM clients, reads and scoped writes through the api";
    homepage = "https://gitlab.com/DuarteSantos8/opengym";
    license = licenses.agpl3Plus;
    platforms = nodejs.meta.platforms;
  };
}
