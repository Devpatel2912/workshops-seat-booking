
import { auth } from "../auth/auth.js";
import { fromNodeHeaders } from "better-auth/node";
import { AccessDeniedError } from "../common/error/ApiError.js";

export const authenticate = async (req, res, next) => {
  try {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!session?.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    req.user = session.user;
    req.session = session.session;

    next();
  } catch (error) {
    next(error);
  }
};


export const allowRoles = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    console.log("Authenticated user:", {
      id: req.user.id,
      email: req.user.email,
      role: req.user.role,
      allowedRoles: roles,
    });

    if (!roles.includes(req.user.role)) {
      return next(
        new AccessDeniedError("You do not have permission!")
      );
    }

    next();
  };
};

