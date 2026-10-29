import { createStart, createMiddleware } from "@tanstack/react-start";
import { setResponseStatus } from "@tanstack/react-start/server";

import { renderErrorPage } from "./lib/error-page";
import { isClientDisconnect, reportError } from "./server/alerts";

const errorMiddleware = createMiddleware().server(async ({ next, request }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    // The visitor left mid-request: nobody reads the response, nothing broke.
    if (isClientDisconnect(error, request.signal)) {
      console.warn("[page] client disconnected mid-request");
      return new Response(null, { status: 499 });
    }
    // A scanner or a stale client calling a server function that does not
    // exist: a client error, and it must not use up the owner's alert budget.
    if (isUnknownServerFn(error)) {
      console.warn("[page] unknown server function requested");
      return new Response("Not found", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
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
  // By name, not instanceof: importing ZodError here put zod into the
  // browser's first load, since this file is shared with the client.
  return error instanceof Error && error.name === "ZodError" && "issues" in error;
}

/** TanStack Start's errors for a /_serverFn/ id that matches no function. */
export function isUnknownServerFn(error: unknown): boolean {
  return (
    error instanceof Error &&
    /^(Server function info not found for |Invalid server action param for serverFnId)/.test(
      error.message,
    )
  );
}

export const startInstance = createStart(() => ({
  requestMiddleware: [errorMiddleware],
  functionMiddleware: [validationErrorMiddleware],
}));
