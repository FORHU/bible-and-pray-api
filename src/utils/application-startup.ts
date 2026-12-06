import { EnvironmentError, EnvironmentReport } from "./environment";

type StartupDependencies<TServer> = {
  /**
   * Checked before anything else, and injected rather than imported so the tests can describe an
   * environment without touching the real one. See src/utils/environment.ts.
   */
  validateEnvironment: () => EnvironmentReport;
  connectToDatabase: () => Promise<unknown>;
  disconnectFromDatabase: () => Promise<void>;
  setup: () => Promise<unknown>;
  startHttpServer: () => TServer;
  reportWarning: (message: string) => void;
  reportFailure: (error: unknown) => void;
  exit: (code: number) => void;
};

export const startApplication = async <TServer>({
  validateEnvironment,
  connectToDatabase,
  disconnectFromDatabase,
  setup,
  startHttpServer,
  reportWarning,
  reportFailure,
  exit,
}: StartupDependencies<TServer>): Promise<TServer | undefined> => {
  // First, before the database is reached and before a port is bound: a process that cannot sign a
  // token has nothing useful to serve, and the point of the check is to say so plainly instead of
  // accepting traffic and failing one request at a time.
  const { errors, warnings } = validateEnvironment();
  warnings.forEach(reportWarning);

  if (errors.length > 0) {
    reportFailure(new EnvironmentError(errors));
    // Nothing has been opened yet, so unlike the catch below there is nothing to disconnect.
    exit(1);
    return undefined;
  }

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
