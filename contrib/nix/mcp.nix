# The MCP package: its layout is one declaration over the shared packaging module.
# The server reads shared training/domain helpers from ../../frontend/src/lib, so that
# tree is staged by the `at` path — spelled exactly like the import that needs it,
# relative to the entry, which keeps the depth invariant checkable by the module.
# The lib tree imports its data types from ../../frontend/src/types (the TypeScript
# migration moved them out of lib/), so that tree is staged beside it: without it the
# import walk fails on every `../types/*.ts` the lib files carry.
#
# (The unified staging copies a root-level vitest.config.js the old file left behind;
# it only loads under the vitest CLI, so the package gains a file and no behaviour.)
{
  lib,
  buildNpmPackage,
  nodejs_26,
  makeWrapper,
  importNpmLock,
  rsync,
  version,
}:

(import ./node-package.nix {
  inherit
    lib
    buildNpmPackage
    makeWrapper
    importNpmLock
    rsync
    ;
  nodejs = nodejs_26;
  pname = "opengym-mcp";
  description = "openGym MCP server — read-only stdio bridge for LLM clients";
  inherit version;
  src = ./../../mcp;
  entry = "src/index.js";
  extraTrees = [
    {
      from = lib.cleanSource ./../../frontend/src/lib;
      at = "../../frontend/src/lib";
    }
    {
      from = lib.cleanSource ./../../frontend/src/types;
      at = "../../frontend/src/types";
    }
    {
      from = lib.cleanSource ./../../api;
      at = "../../api";
    }
  ];
})
