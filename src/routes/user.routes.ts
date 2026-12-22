
import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";

const router = Router();

router.get("/me", requireAuth, (_req, res) => {
  const session = res.locals.authSession as {
    user: {
      id: string;
      name: string;
      email: string;
      image?: string | null;
      role?: string;
      accountType?: string;
      managerApplicationStatus?: string;
      storeId?: string | null;
      emailVerified: boolean;
      createdAt: Date;
    };
    session: {
      expiresAt: Date;
    };
  };

  const {
    id,
    name,
    email,
    image,
    role,
    accountType,
    managerApplicationStatus,
    storeId,
    emailVerified,
    createdAt,
  } = session.user;

  res.status(200).json({
    success: true,
    data: {
      user: {
        id,
        name,
        email,
        image,
        role,
        accountType,
        managerApplicationStatus,
        storeId,
        emailVerified,
        createdAt,
      },
      session: {
        expiresAt: session.session.expiresAt,
      },
    },
  });
});

export default router;
