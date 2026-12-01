// src/server.ts
import app from "./app";

import { PORT } from "./config";
import setup from "./setup";
import { connectToDatabase, disconnectFromDatabase } from "./utils/prisma";
import { startApplication } from "./utils/application-startup";
import { shutdownServer } from "./utils/shutdown";

const start = async () => {
  const server = await startApplication({
    connectToDatabase,
    disconnectFromDatabase,
    setup,
    startHttpServer: () =>
      app.listen(PORT, () => {
        console.log(`Server is running on http://localhost:${PORT}`);
      }),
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
