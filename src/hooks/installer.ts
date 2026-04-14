#!/usr/bin/env node
import { installHooks } from './hooks.js';
console.log(installHooks(process.argv[2]));
