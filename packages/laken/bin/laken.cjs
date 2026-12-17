#!/usr/bin/env node
"use strict";
// Written for any Node, so an old one still reads this file and says which version Laken needs.
var major = Number(process.versions.node.split(".")[0]);
if (major < 26) {
  process.stderr.write("Laken needs Node.js 26 or later, and this is Node.js " + process.versions.node + ".\n");
  process.exit(1);
}
require("../dist/launcher.js");
