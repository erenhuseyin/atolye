/**
 * Entry point used inside Atölye.app: serves the built page and the API from one port and hands
 * notifications to the Mac app over stdout, which shows them under its own name and icon.
 */
import { createNotifier, type NotificationPayload } from './notify.js';
import { createCollectorServer, listen } from './server.js';

export const NOTIFY_LINE_PREFIX = '@notify ';

const notifier = createNotifier({
  settingsPath: process.env.ATOLYE_SETTINGS,
  send: (n: NotificationPayload) => {
    process.stdout.write(`${NOTIFY_LINE_PREFIX}${JSON.stringify(n)}\n`);
  },
});
notifier.start();
listen(createCollectorServer({ notifier, webDir: process.env.ATOLYE_WEB_DIR }));

// The Mac app holds our stdin open; when it goes away (even by a crash) we must not stay behind.
process.stdin.on('end', () => process.exit(0));
process.stdin.on('error', () => process.exit(0));
process.stdin.resume();
