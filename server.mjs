import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.mjs';

const run = promisify(execFile);
export const tool = {
  name: 'cycle_airplane_mode',
  description: `Enable airplane mode over USB ADB for ${config.holdSeconds} seconds, then disable it and verify the final state. Other calls return switching while a cycle runs. After completion, new cycles are blocked for ${config.cooldownSeconds} seconds. Call only for an authorized mobile network reconnect.`,
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
};

const lockPath = '/data/local/tmp/android-airplane-mcp.lock';
const withLock = command => `{ flock -n 0 || exit 75; ${command}; } 0<>${lockPath}`;

// Keep the timer on Android, so the PC's internet connection is not involved.
const pulse = [
  'trap "cmd connectivity airplane-mode disable >/dev/null 2>&1; exit 1" HUP INT TERM',
  'cmd connectivity airplane-mode enable || exit 1',
  `sleep ${config.holdSeconds}`,
  'cmd connectivity airplane-mode disable || exit 1',
  'cmd connectivity airplane-mode',
].join('; ');

let busy = false;

async function runAdb(args, timeout = 5000) {
  try {
    const { stdout } = await run(config.adb, args, { timeout, windowsHide: true });
    return stdout.trim();
  } catch (error) {
    const detail = error.code === 'ENOENT' ? 'ADB executable not found.'
      : error.killed ? 'ADB timed out.'
      : /SecurityException|permission denial/i.test(error.stderr ?? '')
        ? 'Android denied the ADB shell command. Check whether your Android build allows flight mode control over ADB.'
        : 'ADB command failed. Check USB debugging, device authorization, and command support.';
    throw new Error(detail, { cause: error });
  }
}

async function getSerial() {
  const serial = config.deviceSerial || await runAdb(['-d', 'get-serialno']);
  if (!/^[a-zA-Z0-9_-]+$/.test(serial) || serial === 'unknown' || serial.startsWith('emulator-')) {
    throw new Error('Expected the serial number of a USB Android device.');
  }
  return serial;
}

export async function readStatus() {
  try {
    const serial = await getSerial();
    const state = await runAdb(['-s', serial, 'shell', 'cmd', 'connectivity', 'airplane-mode']);
    if (state !== 'enabled' && state !== 'disabled') throw new Error('Unexpected airplane mode response.');
    return { content: [{ type: 'text', text: state }] };
  } catch (error) {
    return result(error.message, true);
  }
}

function result(text, isError = false) {
  return { content: [{ type: 'text', text }], isError };
}

export async function cycle() {
  if (busy) return result('An airplane mode cycle is already in progress.', true);
  busy = true;
  try {
    const serial = await getSerial();
    const shell = (command, timeout) => runAdb(['-s', serial, 'shell', command], timeout);
    try {
      const output = await shell(withLock(pulse), config.holdSeconds * 1000 + 15000);
      if (output.split(/\r?\n/).at(-1) !== 'disabled') {
        throw new Error('ADB did not confirm that airplane mode was disabled.');
      }
      return result(`Airplane mode was enabled for ${config.holdSeconds} seconds and is now disabled.`);
    } catch (error) {
      if (error.cause?.code === 75) return result('An airplane mode cycle is already in progress.', true);
      let recovered = false;
      try {
        const status = await shell(withLock('cmd connectivity airplane-mode disable && cmd connectivity airplane-mode'));
        recovered = status.split(/\r?\n/).at(-1) === 'disabled';
      } catch {
        // A disconnected device cannot be verified over ADB.
      }
      return result(`${error.message} ${recovered ? 'Recovery confirmed airplane mode is disabled.' : 'Could not confirm the final state. Check airplane mode on the phone.'}`, true);
    }
  } catch (error) {
    return result(error.message, true);
  } finally {
    busy = false;
  }
}
