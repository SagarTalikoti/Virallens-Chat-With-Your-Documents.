import pino from "pino";

export function createLogger(level: string = "info"): pino.Logger {
  return pino({
    level,
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "res.headers['set-cookie']",
        "*.password",
        "*.passwordHash",
        "*.token",
        "*.apiKey",
      ],
      censor: "[REDACTED]",
    },
  });
}
