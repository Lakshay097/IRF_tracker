import { MongoClient, Db } from 'mongodb';

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB_NAME;

if (!uri || !dbName) {
  console.warn('MONGODB_URI or MONGODB_DB_NAME not set — DB calls will fail');
}

let client: MongoClient | null = null;

export async function getDb(): Promise<Db> {
  if (!uri || !dbName) throw new Error('MongoDB env vars not configured');
  if (!client) {
    client = new MongoClient(uri);
    await client.connect();
  }
  return client.db(dbName);
}
