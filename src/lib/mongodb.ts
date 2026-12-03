import mongoose from "mongoose";

const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
  throw new Error("MONGODB_URI ortam değişkeni tanımlı değil.");
}

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

declare global {
  var mongooseCache: MongooseCache | undefined;
}

const cached: MongooseCache = (globalThis as any).mongooseCache ?? {
  conn: null,
  promise: null,
};

(globalThis as any).mongooseCache = cached;

export async function connectDB() {
  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  if (cached.promise && (mongoose.connection.readyState === 1 || mongoose.connection.readyState === 2)) {
    try {
      cached.conn = await cached.promise;
      return cached.conn;
    } catch {
      cached.promise = null;
      cached.conn = null;
    }
  }

  cached.conn = null;
  const onRender = Boolean(process.env.RENDER);
  cached.promise = mongoose.connect(MONGODB_URI!, {
    bufferCommands: false,
    // Render 512 MB örneklerinde fazla boş TLS soketi bellek tüketmesin
    maxPoolSize: onRender ? 10 : 25,
    minPoolSize: onRender ? 1 : 3,
    maxIdleTimeMS: onRender ? 60_000 : 300_000,
    socketTimeoutMS: 30_000,
    connectTimeoutMS: 10_000,
    serverSelectionTimeoutMS: 8_000,
    retryWrites: true,
    retryReads: true,
  });

  try {
    cached.conn = await cached.promise;
    return cached.conn;
  } catch (error) {
    cached.promise = null;
    cached.conn = null;
    throw error;
  }
}
