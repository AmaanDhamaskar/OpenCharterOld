import process from "node:process";
import { debuglog } from "node:util";

const networkDebug = ["http", "https", "http2", "net", "tls"].map((section) =>
  debuglog(section),
);

const unsafeStartupFlags = new Set([
  "--tls-keylog",
  "--config-file",
  "--experimental-config-file",
  "--experimental-default-config-file",
  "--env-file",
  "--env-file-if-exists",
]);

function unsafeFlag(argument: string) {
  return unsafeStartupFlags.has(argument.split("=", 1)[0].replaceAll("_", "-"));
}

function unsafeNodeOptions(options: string | undefined) {
  if (!options) return false;

  // NODE_OPTIONS separates arguments on spaces outside double quotes and
  // permits backslash escapes inside double quotes.
  let quoted = false;
  let argument = "";
  for (let index = 0; index < options.length; index++) {
    const character = options[index];
    if (quoted && character === "\\") {
      if (++index === options.length) return true;
      argument += options[index];
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === " " && !quoted) {
      if (unsafeFlag(argument)) return true;
      argument = "";
    } else {
      argument += character;
    }
  }

  return quoted || unsafeFlag(argument);
}

function unsafeInitialEnvironment(readEnvironment: () => Buffer | undefined) {
  // Node can retain options that startup code removed from process.env.
  const bytes = readEnvironment();
  if (!bytes) return undefined;

  try {
    let offset = 0;
    while (offset < bytes.length) {
      const separator = bytes.indexOf(0, offset);
      const end = separator === -1 ? bytes.length : separator;
      const entry = bytes.subarray(offset, end);
      const equals = entry.indexOf("=");
      if (equals !== -1 && equals < entry.length - 1) {
        const name = entry.toString("ascii", 0, equals);
        if (
          name === "SSLKEYLOGFILE" ||
          name === "NODE_DEBUG_NATIVE" ||
          (name === "NODE_OPTIONS" &&
            unsafeNodeOptions(entry.toString("utf8", equals + 1)))
        ) {
          return true;
        }
      }
      offset = end + 1;
    }
    return false;
  } finally {
    bytes.fill(0);
  }
}

function createNetworkDiagnostics(
  readEnvironment: () => Buffer | undefined,
  requireStartupEnvironment: boolean,
) {
  const unsafeAtInitialization =
    process.execArgv.some(unsafeFlag) ||
    Boolean(process.env.SSLKEYLOGFILE || process.env.NODE_DEBUG_NATIVE) ||
    unsafeNodeOptions(process.env.NODE_OPTIONS) ||
    (unsafeInitialEnvironment(readEnvironment) ?? requireStartupEnvironment);

  return function hasUnsafeNetworkDiagnostics() {
    return (
      unsafeAtInitialization ||
      Boolean(
        process.env.NODE_DEBUG ||
        process.env.NODE_DEBUG_NATIVE ||
        process.env.SSLKEYLOGFILE,
      ) ||
      unsafeNodeOptions(process.env.NODE_OPTIONS) ||
      // Node initializes these categories at startup.
      networkDebug.some((logger) => logger.enabled)
    );
  };
}

export function createAgentNetworkDiagnostics(
  readEnvironment: () => Buffer | undefined,
) {
  return createNetworkDiagnostics(readEnvironment, true);
}

export function createStandaloneNetworkDiagnostics(
  readEnvironment: () => Buffer | undefined,
) {
  return createNetworkDiagnostics(readEnvironment, false);
}
