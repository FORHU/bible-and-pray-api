type StartupDependencies<TServer> = {
  connectToDatabase: () => Promise<unknown>;
  disconnectFromDatabase: () => Promise<void>;
  setup: () => Promise<unknown>;
  startHttpServer: () => TServer;
  reportFailure: (error: unknown) => void;
  exit: (code: number) => void;
};

export const startApplication = async <TServer>({
  connectToDatabase,
  disconnectFromDatabase,
  setup,
  startHttpServer,
  reportFailure,
  exit,
}: StartupDependencies<TServer>): Promise<TServer | undefined> => {
  try {
    await connectToDatabase();
    await setup();
    return startHttpServer();
  } catch (error) {
    reportFailure(error);

    try {
      await disconnectFromDatabase();
    } catch (disconnectError) {
      reportFailure(disconnectError);
    }

    exit(1);
    return undefined;
  }
};
