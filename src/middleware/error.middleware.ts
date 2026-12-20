
import type { ErrorRequestHandler } from "express";

const errorMiddleware: ErrorRequestHandler = (
  error,
  _req,
  res,
  _next,
) => {
  console.error(error);

  res.status(500).json({
    success: false,
    message:
      process.env.NODE_ENV === "development"
        ? error.message
        : "Something went wrong. Please try again.",
  });
};

export default errorMiddleware;
