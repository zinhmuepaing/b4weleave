#!/usr/bin/env node
/**
 * Direct bridge to the blender-mcp addon socket (default localhost:9876).
 *
 * The ahujasid/blender-mcp MCP server is a thin stdio wrapper around this same
 * TCP protocol; talking to the socket directly lets scripts (and Claude Code
 * sessions started before the MCP server was registered) drive the live
 * Blender session. Blender must be open with the addon connected.
 *
 * Usage:
 *   node tools/blender-bridge.mjs get_scene_info
 *   node tools/blender-bridge.mjs execute_code --file script.py
 *   node tools/blender-bridge.mjs get_viewport_screenshot '{"max_size":1024,"filepath":"C:/tmp/shot.png"}'
 *   node tools/blender-bridge.mjs <type> '<params-json>' [--timeout ms]
 */
import net from 'node:net';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const type = args[0];
if (!type) {
  console.error('usage: blender-bridge.mjs <command-type> [params-json] [--file code.py] [--timeout ms]');
  process.exit(2);
}

let params = {};
let timeoutMs = 120000;
for (let i = 1; i < args.length; i++) {
  if (args[i] === '--file') {
    params.code = readFileSync(args[++i], 'utf8');
  } else if (args[i] === '--timeout') {
    timeoutMs = Number(args[++i]);
  } else if (args[i].startsWith('{')) {
    params = { ...params, ...JSON.parse(args[i]) };
  }
}

const socket = net.connect({ host: '127.0.0.1', port: 9876 });
let buffer = '';
const timer = setTimeout(() => {
  console.error(`timeout after ${timeoutMs}ms; partial: ${buffer.slice(0, 400)}`);
  socket.destroy();
  process.exit(1);
}, timeoutMs);

socket.on('connect', () => {
  socket.write(JSON.stringify({ type, params }));
});
socket.on('data', (chunk) => {
  buffer += chunk.toString('utf8');
  try {
    const response = JSON.parse(buffer);
    clearTimeout(timer);
    console.log(JSON.stringify(response, null, 2));
    socket.end();
    process.exit(response.status === 'success' ? 0 : 1);
  } catch {
    /* incomplete JSON — keep reading */
  }
});
socket.on('error', (error) => {
  clearTimeout(timer);
  console.error(`socket error: ${error.message} — is Blender open with the MCP addon connected on port 9876?`);
  process.exit(1);
});
