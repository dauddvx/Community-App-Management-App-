type LogFields = Record<string, string | number | boolean | undefined>;
type LogLevel = "info" | "warn" | "error";

function writeLog(level: LogLevel, message: string, fields: LogFields = {}): void {
  const entry = JSON.stringify({
    level,
    timestamp: new Date().toISOString(),
    message,
    ...fields
  });

  if (level === "error") {
    console.error(entry);
  } else if (level === "warn") {
    console.warn(entry);
  } else {
    console.info(entry);
  }
}

export const logger = {
  info: (message: string, fields?: LogFields) => writeLog("info", message, fields),
  warn: (message: string, fields?: LogFields) => writeLog("warn", message, fields),
  error: (message: string, fields?: LogFields) => writeLog("error", message, fields)
};
