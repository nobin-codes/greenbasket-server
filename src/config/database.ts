
import "dotenv/config";
import mongoose from "mongoose";
import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI;

if (!uri) {
  throw new Error("MONGODB_URI is missing from environment variables.");
}

const mongoUri = uri;

export const mongoClient = new MongoClient(mongoUri);
export const mongoDb = mongoClient.db();

let mongoosePromise: Promise<typeof mongoose> | null = null;
let mongoPromise: Promise<MongoClient> | null = null;

export async function connectDatabase(): Promise<void> {
  const mongooseConnection =
    mongoose.connection.readyState === 1
      ? Promise.resolve(mongoose)
      : (mongoosePromise ??= mongoose
          .connect(mongoUri)
          .finally(() => {
            mongoosePromise = null;
          }));

  const mongoConnection =
    (mongoPromise ??= mongoClient.connect().finally(() => {
      mongoPromise = null;
    }));

  await Promise.all([mongooseConnection, mongoConnection]);

  console.log("MongoDB connected successfully.");
}
