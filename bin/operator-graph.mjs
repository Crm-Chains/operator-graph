#!/usr/bin/env node
// operator-graph CLI entry point. The engine lives in ../src/ (see src/cli.mjs).

import { main } from "../src/cli.mjs";

main(process.argv.slice(2)).then(
  (code) => {
    if (typeof code === "number") process.exitCode = code;
  },
  (err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exitCode = 1;
  },
);
