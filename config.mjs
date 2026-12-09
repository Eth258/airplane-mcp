function readInteger(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;

  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

export const config = {
  adb: process.env.ADB_PATH || 'adb',
  deviceSerial: process.env.ANDROID_SERIAL || undefined,
  host: process.env.MCP_HOST || '127.0.0.1',
  port: readInteger('MCP_PORT', 8787, 1, 65535),
  holdSeconds: readInteger('AIRPLANE_HOLD_SECONDS', 5, 1, 300),
  cooldownSeconds: readInteger('MCP_COOLDOWN_SECONDS', 30, 0, 3600),
};
