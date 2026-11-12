// @ton/core expects Node's Buffer; provide the browser polyfill before it is imported.
import { Buffer } from 'buffer';
(globalThis as any).Buffer ||= Buffer;
