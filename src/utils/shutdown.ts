import { disconnectFromDatabase } from "./prisma";

type ClosableServer = {
  close(callback: (error?: Error) => void): unknown;
};

export const shutdownServer = async (server: ClosableServer, disconnect = disconnectFromDatabase) => {
  try {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  } finally {
    await disconnect();
  }
};
