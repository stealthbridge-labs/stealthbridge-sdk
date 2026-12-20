#!/usr/bin/env node
import { main } from "./index.js";
import { terminal } from "./terminal.js";

process.exit(await main(process.argv.slice(2), terminal()));
