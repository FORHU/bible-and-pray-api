// src/server.ts
import app from "./app";

import { PORT } from "./config";
import setup from "./setup";
import { connectToDatabase, disconnectFromDatabase } from "./utils/prisma";
import { startApplication } from "./utils/application-startup";
import { describeDatabaseTarget, validateEnvironment } from "./utils/environment";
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

  let isShuttingDown = false;

  const shutdown = async (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;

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
