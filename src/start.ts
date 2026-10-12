import { createStart, createMiddleware } from "@tanstack/react-start";
import { setResponseStatus } from "@tanstack/react-start/server";
import { ZodError } from "zod";

import { renderErrorPage } from "./lib/error-page";
import { reportError } from "./server/alerts";

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    reportError("page", error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

/**
 * Server functions answer a rejected input (validator ZodError, e.g. a
 * non-UUID id) with 400 instead of the default 500, so malformed requests are
 * reported as client errors and do not look like server faults.
 */
export const validationErrorMiddleware = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    try {
      return await next();
    } catch (error) {
      if (isValidationError(error)) setResponseStatus(400);
      throw error;
    }
  },
);

export function isValidationError(error: unknown): boolean {
  return (
    error instanceof ZodError ||
    (error instanceof Error && error.name === "ZodError" && "issues" in error)
  );
}

export const startInstance = createStart(() => ({
  requestMiddleware: [errorMiddleware],
  functionMiddleware: [validationErrorMiddleware],
}));
