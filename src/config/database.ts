
import "dotenv/config";
import mongoose from "mongoose";
import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI;

if (!uri) {
  throw new Error("MONGODB_URI is missing from environment variables.");
}

const mongoUri: string = uri;

export const mongoClient = new MongoClient(mongoUri);
export const mongoDb = mongoClient.db();

export async function connectDatabase(): Promise<void> {
  await Promise.all([
    mongoose.connect(mongoUri),
    mongoClient.connect(),
  ]);

  console.log("MongoDB connected successfully.");
}
