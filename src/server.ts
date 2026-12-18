// src/server.ts
import prayers from "./services/prayer-request.service";
import voiceOvers from "./services/voice-over.service";
import notifications, { usePushSender } from "./services/notification.service";
import { pushSenderFromEnv } from "./services/push-sender.service";
import app from "./app";

import { PORT } from "./config";
import setup from "./setup";
import { connectToDatabase, disconnectFromDatabase } from "./utils/prisma";
import { startApplication } from "./utils/application-startup";
import { describeAudioStorageTarget, describeDatabaseTarget, validateEnvironment } from "./utils/environment";
import { shutdownServer } from "./utils/shutdown";

const start = async () => {
  const server = await startApplication({
    // process.env is read here and nowhere inside the check itself, which keeps it a pure
    // function of its argument and testable without touching this process's environment.
    validateEnvironment: () => validateEnvironment(process.env),
    connectToDatabase,
    disconnectFromDatabase,
    setup,
    startHttpServer: () =>
      app.listen(PORT, () => {
        // The database is named without its credentials, so a log cannot leak the password.
        console.log(`Server is running on http://localhost:${PORT}, using ${describeDatabaseTarget(process.env)}`);
        console.log(`Audio storage: ${describeAudioStorageTarget(process.env)}`);
      }),
    reportWarning: (message) => {
      console.warn(`Configuration warning: ${message}`);
    },
    reportFailure: (error) => {
      console.error("Failed to initialize the application:", error);
    },
    exit: (code) => process.exit(code),
  });

  if (!server) return;

  let cleaning = false;
  async function purgePrayerAudio() {
    if (cleaning) return;
    cleaning = true;
    try {
      await prayers.purgeExpiredAudio();
    } catch (error) {
      console.error("Prayer recording cleanup failed", error);
    } finally {
      cleaning = false;
    }
  }
  void purgePrayerAudio();
  const cleanupTimer = setInterval(purgePrayerAudio, 60_000);
  cleanupTimer.unref();

  // Offline copies of voice-overs whose copy failed when they were recorded (retried up to 5 times).
  let copying = false;
  async function retryOfflineCopies() {
    if (copying) return;
    copying = true;
    try {
      await voiceOvers.makeMissingOfflineCopies();
    } catch (error) {
      console.error("Offline voice copy retry failed", error);
    } finally {
      copying = false;
    }
  }
  const offlineCopyTimer = setInterval(retryOfflineCopies, 10 * 60_000);
  offlineCopyTimer.unref();

  // Push notifications: reading reminders and "someone prayed for your request", every minute.
  // Without a way to sign in to Firebase (a service account key, or the keyless settings) nothing
  // is sent, but settings and queued prayers still save.
  const push = pushSenderFromEnv(process.env);
  usePushSender(push.sender);
  if (push.problem) console.warn(`Push notifications are off: ${push.problem}.`);
  // One line on whether Firebase sign-in works (and, without a key, which AWS identity it signs
  // in as, which the Google Cloud setup grants). Deploy Dev prints it after the health check.
  push
    .checkSignIn?.()
    .then((line) => console.log(line))
    .catch(() => undefined);
  let notifying = false;
  async function sendDueNotifications() {
    if (notifying) return;
    notifying = true;
    try {
      await notifications.runDue();
    } catch (error) {
      console.error("Sending notifications failed", error);
    } finally {
      notifying = false;
    }
  }
  const notificationTimer = setInterval(sendDueNotifications, 60_000);
  notificationTimer.unref();
  const notificationCleanupTimer = setInterval(() => {
    notifications.cleanUp().catch((error) => console.error("Notification cleanup failed", error));
  }, 60 * 60_000);
  notificationCleanupTimer.unref();

  let isShuttingDown = false;

  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    clearInterval(cleanupTimer);
    clearInterval(offlineCopyTimer);
    clearInterval(notificationTimer);
    clearInterval(notificationCleanupTimer);

    console.log(`Received ${signal}; shutting down.`);
    try {
      await shutdownServer(server);
      process.exit(0);
    } catch (error) {
      console.error("Failed to shut down cleanly:", error);
      process.exit(1);
    }
  };

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
};

void start();
