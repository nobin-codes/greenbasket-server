
import "dotenv/config";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { admin } from "better-auth/plugins";
import { mongoClient, mongoDb } from "./database.js";

const secret = process.env.BETTER_AUTH_SECRET;

if (!secret || secret.length < 32) {
  throw new Error(
    "BETTER_AUTH_SECRET must contain at least 32 characters.",
  );
}

const googleConfigured =
  Boolean(process.env.GOOGLE_CLIENT_ID) &&
  Boolean(process.env.GOOGLE_CLIENT_SECRET);

export const auth = betterAuth({
  appName: "GreenBasket",

  database: mongodbAdapter(mongoDb, {
    client: mongoClient,
  }),

  secret,
  baseURL: process.env.BETTER_AUTH_URL || "http://localhost:5000",

  trustedOrigins: [
    process.env.CLIENT_URL || "http://localhost:3000",
  ],

  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
    autoSignIn: true,
  },

  socialProviders: googleConfigured
    ? {
        google: {
          clientId: process.env.GOOGLE_CLIENT_ID!,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
        },
      }
    : {},

  user: {
    additionalFields: {
      accountType: {
        type: "string",
        required: true,
        defaultValue: "customer",
        input: true,
      },
      managerApplicationStatus: {
        type: "string",
        required: true,
        defaultValue: "none",
        input: false,
      },
      storeId: {
        type: "string",
        required: false,
        input: false,
      },
    },
  },

  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          const requestedType = (
            user as typeof user & { accountType?: string }
          ).accountType;

          return {
            data: {
              ...user,

              // Never allow public registration to create an admin.
              accountType: "customer",

              // Manager applicants require admin approval.
              managerApplicationStatus:
                requestedType === "manager" ? "pending" : "none",

              storeId: null,
            },
          };
        },
      },
    },
  },

  plugins: [
    admin({
      defaultRole: "user",
      adminRoles: ["admin"],
    }),
  ],
});
