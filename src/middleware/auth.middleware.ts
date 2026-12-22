
import type { RequestHandler } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "../config/auth.js";

export type AppRole = "admin" | "manager" | "customer";

export const requireAuth: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!session) {
      res.status(401).json({
        success: false,
        message: "Please sign in to continue.",
      });
      return;
    }

    res.locals.authSession = session;
    next();
  } catch (error) {
    next(error);
  }
};

export function requireRole(...allowedRoles: AppRole[]): RequestHandler {
  return (_req, res, next) => {
    const session = res.locals.authSession as
      | {
          user: {
            role?: string;
            accountType?: string;
          };
        }
      | undefined;

    if (!session) {
      res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
      return;
    }

    const user = session.user;

    const hasPermission = allowedRoles.some((role) => {
      if (role === "admin") {
        return user.role === "admin";
      }

      return user.accountType === role;
    });

    if (!hasPermission) {
      res.status(403).json({
        success: false,
        message: "You do not have permission to access this resource.",
      });
      return;
    }

    next();
  };
}
